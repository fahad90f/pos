import { TABLES, normKey, type BalanceRec, type ProductRec, type Rec, type ReceivableRec, type TableName, type VariantRec } from '@pos/contracts';
import { stamp } from './time.ts';
import { WordIndex, hasWord, spreadWords } from './words.ts';

/** `b` is the record as it was before. Only a PC that is linked to a shop keeps it, to work out later what it changed. */
export interface Change { t: TableName; id: string; r: unknown; b?: unknown }
export type Tables = { [K in TableName]: Map<string, Rec<K>> };
/** Anything records can be read from: the committed state, or a transaction overlay on top of it. */
export interface View {
  readonly state: State;
  get<T extends TableName>(t: T, id: string): Rec<T> | undefined;
}
export interface ProductStats {
  variants: number; active: number; minPrice: number | null; maxPrice: number | null; stock: number; low: number; soldOut: number;
  /** Items at or below their reorder level, and items with none left, whether on sale or not. */
  lowIds: string[]; outIds: string[];
}
const push = <K, V>(m: Map<K, V[]>, k: K, v: V) => { const a = m.get(k); if (a) a.push(v); else m.set(k, [v]); };
const timeOf = (r: unknown): string => { const x = r as { at?: string; createdAt?: string } | undefined; return x?.at ?? x?.createdAt ?? ''; };
export const balanceId = (variantId: string, locationId: string) => `${variantId}@${locationId}`;

/**
 * The committed read model. It is only ever changed by `apply`, one whole committed
 * transaction at a time and synchronously, so readers always see a coherent sequence.
 * Everything except `tables` is an index that can be rebuilt by replaying the journal.
 */
export class State implements View {
  readonly state = this;
  seq = 0;
  tables = Object.fromEntries(Object.keys(TABLES).map((k) => [k, new Map()])) as unknown as Tables;
  freeze = false;

  productByCode = new Map<string, string>();
  skuIndex = new Map<string, string>();
  barcodeIndex = new Map<string, string>();
  /** Normalised SKU and barcode namespace, used to keep a scan token from naming two items. */
  tokenIndex = new Map<string, string>();
  variantsByProduct = new Map<string, string[]>();
  comboIndex = new Map<string, string>();
  attributeByKey = new Map<string, string>();
  categoryByNorm = new Map<string, string>();
  brandByNorm = new Map<string, string>();
  supplierByNorm = new Map<string, string>();
  userByName = new Map<string, string>();
  sessionsByUser = new Map<string, Set<string>>();
  movementsByVariant = new Map<string, string[]>();
  salesByDate = new Map<string, string[]>();
  returnsByDate = new Map<string, string[]>();
  saleByNumber = new Map<string, string>();
  saleByLookup = new Map<string, string>();
  salesByCustomer = new Map<string, string[]>();
  /** Customer -> those merged straight into them. */
  mergedFrom = new Map<string, string[]>();
  creditByCustomer = new Map<string, string[]>();
  creditByShift = new Map<string, string[]>();
  /** Sum of the khata entries under each customer record. */
  creditTotals = new Map<string, number>();
  returnsBySale = new Map<string, string[]>();
  printsByDoc = new Map<string, number>();
  drawerByShift = new Map<string, string[]>();
  openShiftByRegister = new Map<string, string>();
  auditByTarget = new Map<string, string[]>();
  serialsByVariant = new Map<string, Set<string>>();
  lotsByVariant = new Map<string, Set<string>>();
  importByNorm = new Map<string, string>();
  receiptsByPo = new Map<string, string[]>();
  supplierDocs = new Map<string, string>();
  dates: string[] = [];

  private shelves = new Map<string, Map<string, BalanceRec>>();
  private stats = new Map<string, ProductStats>();
  private optionIdx = new Map<string, Map<string, Set<string>>>();
  private hay = new Map<string, string>();
  /** Search words of every item. Filled in the background after a start or an import; a search finishes what is left. */
  words = new WordIndex();
  private readonly textOf = (id: string) => this.haystack(id);

  /** Newest time seen in each table, the tables that also hold records which arrived later than they were made, and those tables in the right order. */
  private newest = new Map<TableName, string>(); private late = new Set<TableName>(); private ordered = new Map<TableName, unknown[]>();

  get<T extends TableName>(t: T, id: string): Rec<T> | undefined { return this.tables[t].get(id); }
  /** The same record as get('balances', …) without building its key, which adds up over 100,000 items. */
  balance(variantId: string, locationId: string): BalanceRec | undefined { return this.shelves.get(locationId)?.get(variantId); }
  /** Every record of a kind, in the order they were made. A sale that a PC made without internet arrives late, but stands where it belongs. */
  all<T extends TableName>(t: T): IterableIterator<Rec<T>> {
    if (!this.late.has(t)) return this.tables[t].values() as IterableIterator<Rec<T>>;
    let a = this.ordered.get(t) as Rec<T>[] | undefined; if (!a) this.ordered.set(t, (a = ([...this.tables[t].values()] as Rec<T>[]).sort((x, y) => { const p = timeOf(x); const q = timeOf(y); return p < q ? -1 : p > q ? 1 : 0; })));
    return a.values() as IterableIterator<Rec<T>>;
  }
  /** Add to a list that is kept in the order things were made. */
  private place(m: Map<string, string[]>, k: string, t: TableName, id: string, at: string) {
    const a = m.get(k); if (!a) { m.set(k, [id]); return; } const when = (i: number) => timeOf(this.tables[t].get(a[i]!)); if (when(a.length - 1) <= at) { a.push(id); return; }
    let lo = 0; let hi = a.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (when(mid) <= at) lo = mid + 1; else hi = mid; } a.splice(lo, 0, id);
  }
  get settings() { return this.tables.settings.get('settings'); }

  apply(changes: Iterable<Change>, seq: number) {
    for (const c of changes) this.applyOne(c);
    this.seq = seq;
  }

  applyOne(c: Change) {
    const table = this.tables[c.t] as Map<string, unknown> | undefined; if (!table) return; // A kind of record that only a newer version knows.
    const prev = table.get(c.id);
    if (c.r === null) table.delete(c.id);
    else { if (this.freeze) deepFreeze(c.r); table.set(c.id, c.r); }
    this.ordered.delete(c.t); if (!prev && c.r !== null) { const at = timeOf(c.r); if (at) { if (at < (this.newest.get(c.t) ?? '')) this.late.add(c.t); else this.newest.set(c.t, at); } }
    this.index(c.t, c.id, prev, c.r);
  }

  private index(t: TableName, id: string, prev: unknown, next: unknown) {
    switch (t) {
      case 'products': {
        const p = next as ProductRec; const o = prev as ProductRec | undefined;
        this.productByCode.set(p.codeNorm, id);
        if (!this.variantsByProduct.has(id)) this.variantsByProduct.set(id, []);
        if (o && (o.name !== p.name || o.code !== p.code || o.brandId !== p.brandId || o.categoryId !== p.categoryId || o.attributeIds !== p.attributeIds)) for (const v of this.variantsByProduct.get(id)!) this.reword(v);
        break;
      }
      case 'variants': {
        const v = next as VariantRec; const o = prev as VariantRec | undefined;
        if (!o) push(this.variantsByProduct, v.productId, id);
        this.skuIndex.set(v.skuNorm, id); this.tokenIndex.set(v.skuNorm, id);
        for (const b of v.barcodes) { this.barcodeIndex.set(b.code, id); this.tokenIndex.set(normKey(b.code), id); }
        for (const r of v.retired) {
          const code = r.slice(2);
          if (r[0] === 'S') this.skuIndex.set(code, id); else this.barcodeIndex.set(code, id);
          this.tokenIndex.set(normKey(code), id);
        }
        const combo = `${v.productId}|${v.comboKey}`; const old = `${v.productId}|${o?.comboKey}`; if (o && o.comboKey !== v.comboKey && this.comboIndex.get(old) === id) this.comboIndex.delete(old);
        // Two copies of the shop may both have added this item. The one on sale stands for it.
        const holder = this.comboIndex.get(combo); if (!holder || holder === id || v.active || !this.tables.variants.get(holder)?.active) this.comboIndex.set(combo, id);
        this.dropStats(v.productId);
        if (!o || o.comboKey !== v.comboKey || o.active !== v.active) this.optionIdx.delete(v.productId);
        this.reword(id);
        break;
      }
      case 'balances': { const b = next as BalanceRec; let at = this.shelves.get(b.locationId); if (!at) this.shelves.set(b.locationId, (at = new Map())); at.set(b.variantId, b); const v = this.tables.variants.get(b.variantId); if (v) this.dropStats(v.productId); break; }
      case 'attributes': {
        const a = next as Rec<'attributes'>; const o = prev as Rec<'attributes'> | undefined;
        this.attributeByKey.set(a.key, id);
        if (o && o.values.some((x, i) => a.values[i]?.label !== x.label)) this.rewordAll();
        break;
      }
      case 'categories': this.reNorm(this.categoryByNorm, id, prev, next); break;
      case 'brands': this.reNorm(this.brandByNorm, id, prev, next); break;
      case 'suppliers': this.reNorm(this.supplierByNorm, id, prev, next, false); break;
      case 'users': { const o = prev as Rec<'users'> | undefined; if (o && this.userByName.get(o.usernameNorm) === id) this.userByName.delete(o.usernameNorm); this.userByName.set((next as Rec<'users'>).usernameNorm, id); break; }
      case 'sessions': {
        const s = (next ?? prev) as Rec<'sessions'>; let set = this.sessionsByUser.get(s.userId);
        if (!set) this.sessionsByUser.set(s.userId, (set = new Set()));
        if (next) set.add(id); else set.delete(id);
        break;
      }
      case 'movements': { const m = next as Rec<'movements'>; this.place(this.movementsByVariant, m.variantId, t, id, m.at); break; }
      case 'sales': {
        const s = next as Rec<'sales'>;
        this.addDate(s.businessDate); this.place(this.salesByDate, s.businessDate, t, id, s.at);
        this.saleByNumber.set(s.number, id); this.saleByLookup.set(s.lookup, id);
        if (s.customerId) this.place(this.salesByCustomer, s.customerId, t, id, s.at);
        break;
      }
      case 'returns': { const r = next as Rec<'returns'>; this.addDate(r.businessDate); this.place(this.returnsByDate, r.businessDate, t, id, r.at); this.place(this.returnsBySale, r.saleId, t, id, r.at); break; }
      case 'customers': { const c = next as Rec<'customers'>; if (c.mergedInto && (prev as Rec<'customers'> | undefined)?.mergedInto !== c.mergedInto) push(this.mergedFrom, c.mergedInto, id); break; }
      case 'receivables': { const e = next as ReceivableRec; this.place(this.creditByCustomer, e.customerId, t, id, e.at); this.creditTotals.set(e.customerId, (this.creditTotals.get(e.customerId) ?? 0) + e.amountMinor); if (e.shiftId) this.place(this.creditByShift, e.shiftId, t, id, e.at); break; }
      case 'prints': { const p = next as Rec<'prints'>; this.printsByDoc.set(p.docId, Math.max(p.n, this.printsByDoc.get(p.docId) ?? 0)); break; }
      case 'drawer': { const d = next as Rec<'drawer'>; this.place(this.drawerByShift, d.shiftId, t, id, d.at); break; }
      case 'shifts': {
        const s = next as Rec<'shifts'>;
        if (s.status === 'CLOSED') { if (this.openShiftByRegister.get(s.registerId) === id) this.openShiftByRegister.delete(s.registerId); } else this.openShiftByRegister.set(s.registerId, id);
        break;
      }
      case 'audit': { const a = next as Rec<'audit'>; if (a.target) this.place(this.auditByTarget, a.target, t, id, a.at); break; }
      case 'serials': { const s = next as Rec<'serials'>; let set = this.serialsByVariant.get(s.variantId); if (!set) this.serialsByVariant.set(s.variantId, (set = new Set())); set.add(id); break; }
      case 'lots': { const s = next as Rec<'lots'>; let set = this.lotsByVariant.get(s.variantId); if (!set) this.lotsByVariant.set(s.variantId, (set = new Set())); set.add(id); break; }
      case 'imports': { const b = next as Rec<'imports'>; if (b.status === 'COMMITTED') this.importByNorm.set(b.normDigest, id); else if (this.importByNorm.get(b.normDigest) === id) this.importByNorm.delete(b.normDigest); break; }
      case 'goodsReceipts': { const g = next as Rec<'goodsReceipts'>; this.place(this.receiptsByPo, g.poId, t, id, g.at); this.supplierDocs.set(`${g.supplierId}|${normKey(g.supplierDoc)}`, id); break; }
      default: break;
    }
  }
  private reNorm(m: Map<string, string>, id: string, prev: unknown, next: unknown, clearHay = true) {
    const o = prev as { norm: string } | undefined; const n = next as { norm: string };
    if (o && o.norm !== n.norm) { if (m.get(o.norm) === id) m.delete(o.norm); if (clearHay) this.rewordAll(); }
    m.set(n.norm, id);
  }
  private reword(vid: string) { this.hay.delete(vid); this.words.touch(vid); }
  private rewordAll() { this.hay.clear(); for (const id of this.tables.variants.keys()) this.words.touch(id); }
  indexWords(max?: number) { this.words.catchUp(this.textOf, max); return this.words.waiting; }
  /** Items whose text has every token, in catalog order. Null when looking through `max` items one by one is no more work. */
  findItems(tokens: string[], max: number): string[] | null {
    this.indexWords(); const found = this.words.candidates(tokens, max); return found && found.filter((id) => { const h = this.haystack(id); return tokens.every((t) => hasWord(h, t)); });
  }
  private addDate(d: string) {
    const last = this.dates[this.dates.length - 1];
    if (last === d) return;
    if (last === undefined || d > last) this.dates.push(d);
    else if (!this.dates.includes(d)) { this.dates.push(d); this.dates.sort(); }
  }
  private dropStats(pid: string) { for (const l of this.tables.locations.keys()) this.stats.delete(`${pid}@${l}`); }

  /** Cached price range and stock summary of one family at one location. */
  productStats(productId: string, locationId: string): ProductStats {
    const key = `${productId}@${locationId}`;
    let s = this.stats.get(key);
    if (s) return s;
    s = { variants: 0, active: 0, minPrice: null, maxPrice: null, stock: 0, low: 0, soldOut: 0, lowIds: [], outIds: [] };
    for (const vid of this.variantsByProduct.get(productId) ?? []) {
      const v = this.tables.variants.get(vid)!;
      s.variants++;
      const { q, low } = stockLevel(this, vid, locationId);
      s.stock += v.components.length ? 0 : q;
      if (low) s.lowIds.push(vid);
      if (q <= 0) s.outIds.push(vid);
      if (!v.active) continue;
      s.active++;
      if (s.minPrice === null || v.priceMinor < s.minPrice) s.minPrice = v.priceMinor;
      if (s.maxPrice === null || v.priceMinor > s.maxPrice) s.maxPrice = v.priceMinor;
      if (q <= 0) s.soldOut++;
      if (low) s.low++;
    }
    this.stats.set(key, s);
    return s;
  }

  /** option value ID -> active variants carrying it, for intersecting partial selections. */
  optionIndex(productId: string): Map<string, Set<string>> {
    let m = this.optionIdx.get(productId);
    if (m) return m;
    m = new Map();
    for (const vid of this.variantsByProduct.get(productId) ?? []) {
      const v = this.tables.variants.get(vid)!;
      if (!v.active) continue;
      for (const val of Object.values(v.options)) { let s = m.get(val); if (!s) m.set(val, (s = new Set())); s.add(vid); }
    }
    this.optionIdx.set(productId, m);
    return m;
  }

  /** Space-delimited lowercase search text of one variant. Codes are also split at dashes. */
  haystack(vid: string): string {
    let h = this.hay.get(vid);
    if (h) return h;
    const v = this.tables.variants.get(vid)!; const p = this.tables.products.get(v.productId)!;
    const parts = [v.sku, ...v.barcodes.map((b) => b.code), p.code, p.name, p.brandId ? this.tables.brands.get(p.brandId)?.name : '', p.categoryId ? this.tables.categories.get(p.categoryId)?.name : '',
      ...p.attributeIds.map((a) => this.tables.attributes.get(a)?.values.find((x) => x.id === v.options[a])?.label ?? '')];
    h = spreadWords(parts.join(' '));
    this.hay.set(vid, h);
    return h;
  }
}

const balanceOf = (view: View, variantId: string, locationId: string) => (view === view.state ? view.state.balance(variantId, locationId) : view.get('balances', balanceId(variantId, locationId)));
/** Units of a variant that can be sold now at a location. Bundles derive theirs from components. */
export function availableOf(view: View, variantId: string, locationId: string): number {
  const v = view.get('variants', variantId);
  if (!v) return 0;
  if (v.components.length) return Math.min(...v.components.map((c) => Math.floor(availableOf(view, c.variantId, locationId) / c.qty)));
  return (balanceOf(view, variantId, locationId)?.sellable.q ?? 0) - expiredOf(view, variantId, locationId);
}
/** Units still on the shelf whose date has passed. They stay in stock and in its value until written off, but cannot be sold. */
function expiredOf(view: View, variantId: string, locationId: string): number {
  const ids = view.state.lotsByVariant.get(variantId); const s = view.state.settings; if (!ids || !s?.catalog.blockExpired) return 0;
  const today = stamp(new Date(), s.timeZone).businessDate; let q = 0;
  for (const id of ids) { const l = view.get('lots', id); if (l && l.locationId === locationId && l.expiry && l.expiry < today) q += l.qty; }
  return q;
}

/** What can be sold against the reorder level. Never stocked counts as zero; a bundle has no level of its own. Every screen and report uses this one rule. */
export function stockLevel(view: View, variantId: string, locationId: string) {
  const q = availableOf(view, variantId, locationId); const b = balanceOf(view, variantId, locationId); const reorder = b?.reorderLevel ?? 0;
  return { q, reorder, target: b?.targetLevel ?? 0, low: !view.get('variants', variantId)!.components.length && q <= reorder };
}

function deepFreeze(o: unknown) {
  if (o === null || typeof o !== 'object' || Object.isFrozen(o)) return;
  Object.freeze(o);
  for (const v of Object.values(o)) deepFreeze(v);
}
