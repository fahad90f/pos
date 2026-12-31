import { APPEND_ONLY, AppError, OWN_TABLES, normKey, type AttributeRec, type BalanceRec, type ProductRec, type Rec, type SaleRec, type TableName, type VariantRec } from '@pos/contracts';
import { settledValue } from './stock.ts';
import type { State, View } from './state.ts';
import { newId, validateRecord, type Tx } from './tx.ts';

/*
 * Joining two copies of the shop. A linked PC records on its own while there is no internet, and so does the shop. Nothing
 * that happened may be lost or counted twice, whichever side it happened on:
 *   - documents (sales, returns, khata entries, stock movements, cash) are facts. They are taken over as they are;
 *   - amounts that add up (stock on the shelf, received so far) move by the difference the other side made;
 *   - anything typed in (names, prices, settings) is joined field by field. If both sides changed the same field, the later change stays and a note says so.
 */

/** One change made on a copy: the record before (`b`) and after (`r`). */
export interface Step { t: TableName; id: string; b: unknown; r: unknown }
/** Something the owner should look at after two copies were joined. */
export interface Note { kind: 'both' | 'code' | 'stock' | 'return' | 'serial' | 'order'; target: string; label: string; text: string }

export const isShared = (t: TableName) => !OWN_TABLES.has(t);

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => typeof x === 'object' && x !== null && !Array.isArray(x);
export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((x, i) => same(x, b[i]));
  if (!isObj(a) || !isObj(b)) return false;
  const ka = Object.keys(a).filter((k) => a[k] !== undefined); const kb = Object.keys(b).filter((k) => b[k] !== undefined);
  return ka.length === kb.length && ka.every((k) => same(a[k], b[k]));
}

/** Fields that count something, so that both sides' changes are added up. */
const SUMS: Partial<Record<TableName, RegExp>> = {
  balances: /^(sellable|damaged|quarantine)\.[qv]$|^stockVersion$/,
  lots: /^qty$/,
  purchaseOrders: /^lines\.\*\.(accepted|rejected)$/,
  transfers: /^lines\.\*\.(received|receivedValueMinor)$/,
};
/** Fields that say when, who or how often. They never need a note. */
const QUIET = /^(updatedAt|createdAt|version|prefs\..*|mfa\..*)$/;
/** What an item of a list is called, so that the same item is found on both sides. */
const keyOf = (x: unknown): string | null => (typeof x === 'string' || typeof x === 'number' ? String(x) : isObj(x) ? (['id', 'lineId', 'variantId', 'code', 'supplierId', 'no', 'minQty', 'denominationMinor'].map((k) => x[k]).find((v) => v !== undefined) as string | undefined)?.toString() ?? null : null);
const keyed = (a: unknown[]) => { const m = new Map<string, unknown>(); for (const x of a) { const k = keyOf(x); if (k === null || m.has(k)) return null; m.set(k, x); } return m; };

interface Join { sums: RegExp | undefined; /** The later change is the one being joined, not the one already here. */ later: boolean; clash: (path: string, mine: unknown, theirs: unknown) => void }
/** What `mine` did to `base`, done to `theirs`. */
function join(path: string, base: unknown, mine: unknown, theirs: unknown, o: Join): unknown {
  if (typeof mine === 'number' && typeof theirs === 'number' && (path === 'version' || o.sums?.test(path))) return theirs + (mine - (typeof base === 'number' ? base : 0));
  // Two sides that both took the last piece away look the same, yet two pieces are gone. So with counted fields inside, look inside.
  if (same(mine, base) || (same(mine, theirs) && !(o.sums && typeof mine === 'object' && mine !== null))) return theirs;
  if (isObj(mine) && isObj(theirs)) {
    const b = isObj(base) ? base : {}; const out: Obj = {};
    for (const k of new Set([...Object.keys(theirs), ...Object.keys(mine)])) { const v = join(path ? `${path}.${k}` : k, b[k], mine[k], theirs[k], o); if (v !== undefined) out[k] = v; }
    return out;
  }
  if (Array.isArray(mine) && Array.isArray(theirs)) {
    const b = keyed(Array.isArray(base) ? base : []); const m = keyed(mine); const t = keyed(theirs);
    if (b && m && t) {
      const out: unknown[] = [];
      for (const [k, x] of t) { if (m.has(k)) out.push(join(`${path}.*`, b.get(k), m.get(k), x, o)); else if (!b.has(k) || !same(b.get(k), x)) out.push(x); }
      for (const [k, x] of m) if (!t.has(k) && (!b.has(k) || !same(b.get(k), x))) out.push(x);
      // An order that only one side changed is kept.
      const order = [...m.keys()]; if (same([...b.keys()], [...t.keys()]) && out.length === order.length && out.every((x) => m.has(keyOf(x)!))) out.sort((x, y) => order.indexOf(keyOf(x)!) - order.indexOf(keyOf(y)!));
      return out;
    }
  }
  if (same(theirs, base)) return mine;
  if (path === 'updatedAt') return String(mine) > String(theirs) ? mine : theirs;
  o.clash(path, mine, theirs); return o.later ? mine : theirs;
}

const zero = { q: 0, v: 0 };
/** What a record looked like before it existed, for one that both sides made on their own. */
const blank = (t: TableName, r: Obj): unknown => (t === 'balances' ? { ...r, sellable: zero, damaged: zero, quarantine: zero, reorderLevel: 0, targetLevel: 0, stockVersion: 0, version: 0 } : t === 'lots' ? { ...r, qty: 0 } : {});

/** Do one step again on the record as it is here now. */
export function rebase(s: Step, theirs: unknown, note?: (path: string, mine: unknown, theirs: unknown) => void): unknown {
  if (theirs === undefined || theirs === null || s.r === null) return s.r; const mine = s.r as Obj;
  const later = String(mine['updatedAt'] ?? '') >= String((theirs as Obj)['updatedAt'] ?? '');
  return join('', s.b ?? blank(s.t, mine), mine, theirs, { sums: SUMS[s.t], later, clash: (p, a, b) => { if (!QUIET.test(p)) note?.(p, a, b); } });
}

const show = (v: unknown) => (typeof v === 'string' ? `“${v.slice(0, 60)}”` : typeof v === 'number' || typeof v === 'boolean' ? String(v) : v === null || v === undefined ? 'nothing' : 'a list');
const words = (path: string) => path.replace(/Minor|Bps/g, '').replace(/\.\*/g, '').replace(/([A-Z])/g, ' $1').replace(/\./g, ', ').toLowerCase();
export const labelOf = (view: View, t: TableName, r: Obj): string => String(t === 'balances' ? (view.get('variants', String(r['variantId']))?.sku ?? r['variantId']) : (r['number'] ?? r['sku'] ?? r['code'] ?? r['ref'] ?? r['name'] ?? r['username'] ?? r['label'] ?? (t === 'settings' ? 'Settings' : r['id'])));

/** Takes over what a PC recorded, in the order it happened there, and says what needs a look. */
export function takeSteps(tx: Tx, steps: Step[], from: { id: string; code: string }): Note[] {
  const notes: Note[] = []; const say = (kind: Note['kind'], target: string, label: string, text: string) => { notes.push({ kind, target, label, text }); };
  const touched = new Map<string, Step>();
  for (const s of steps) {
    if (!isShared(s.t) || s.r === null) continue; if ((s.r as Obj | undefined)?.['id'] !== s.id) throw new AppError(422, 'SYNC_RECORD', `A record from ${from.code} is not complete.`); const now = tx.get(s.t, s.id);
    if (APPEND_ONLY.has(s.t)) { if (!now) tx.take(s.t, s.id, s.r); continue; }
    const label = labelOf(tx, s.t, s.r as Obj); let r = rebase(s, now, (path, mine, theirs) => say('both', s.id, label, `${from.code} and the shop both changed the ${words(path)}: ${show(mine)} there, ${show(theirs)} here. The later one was kept.`)) as Obj;
    if (s.t !== 'balances') r = freeCodes(tx, s.t, r, from.code, say);
    // Two changes that are each fine can make no sense together. Then what the shop has stays.
    if (now && !same(r, s.r)) try { validateRecord(s.t, s.t === 'lots' ? { ...r, qty: Math.max(0, Number(r['qty'])) } : r); } catch { say('both', s.id, label, `A change made on ${from.code} did not fit with a change made in the shop, so it was left out.`); continue; }
    tx.take(s.t, s.id, r); touched.set(`${s.t}/${s.id}`, s);
  }
  for (const s of touched.values()) {
    if (s.t === 'balances') settle(tx, s.id, from, say);
    else if (s.t === 'purchaseOrders') { const p = tx.get('purchaseOrders', s.id)!; if (['ORDERED', 'PARTIAL', 'RECEIVED'].includes(p.status) && p.lines.some((l) => l.accepted)) { const status = p.lines.every((l) => l.accepted >= l.qty) ? 'RECEIVED' : 'PARTIAL'; if (status !== p.status) tx.take('purchaseOrders', p.id, { ...p, status }); } if (p.lines.some((l) => l.accepted > l.qty)) say('order', p.id, p.number, 'More was received than was ordered, because it was received on both sides.'); }
    else if (s.t === 'transfers') { const t = tx.get('transfers', s.id)!; const lines = t.lines.map((l) => ({ ...l, receivedValueMinor: Math.max(0, l.receivedValueMinor) })); const status = lines.every((l) => l.received >= l.qty) ? 'RECEIVED' : lines.some((l) => l.received) ? 'PARTIAL' : t.status; tx.take('transfers', t.id, { ...t, lines, status }); if (lines.some((l) => l.received > l.qty)) say('order', t.id, t.number, 'More arrived than was sent, because it was received on both sides.'); }
    else if (s.t === 'lots') { const l = tx.get('lots', s.id)!; if (l.qty < 0) { tx.take('lots', l.id, { ...l, qty: 0 }); say('stock', l.variantId, l.lotCode, 'More of this lot was sold than there was.'); } }
  }
  for (const s of steps) if (s.t === 'returns') tooMuchBack(tx, s.r as Rec<'returns'>, say);
  return notes;
}

/** Stock below zero is kept, because it happened. The value is put right with a movement of its own, so that stock and movements still agree. */
function settle(tx: Tx, id: string, from: { id: string; code: string }, say: (kind: Note['kind'], target: string, label: string, text: string) => void) {
  let b = tx.get('balances', id)!; const was = tx.state.get('balances', id); const sku = tx.get('variants', b.variantId)?.sku ?? b.variantId;
  for (const state of ['sellable', 'damaged', 'quarantine'] as const) {
    const { q, v } = b[state]; const want = settledValue(q, v);
    if (want !== v) {
      b = { ...b, [state]: { q, v: want } } as BalanceRec; tx.take('balances', id, b);
      tx.put('movements', { id: newId('mv'), variantId: b.variantId, locationId: b.locationId, state, qty: 0, valueMinor: want - v, type: 'ADJUST', docType: 'JOIN', docId: from.id, docNo: from.code, lineId: null, reason: 'Value put right after joining two copies', ...tx.posted() });
    }
    if (q < 0 && q < Math.min(0, was?.[state].q ?? 0)) say('stock', b.variantId, sku, state === 'sellable' ? 'More was sold than there was, because it was sold on both sides. Count this item.' : `The ${state} stock is below zero. Count this item.`);
  }
}
function tooMuchBack(tx: Tx, r: Rec<'returns'>, say: (kind: Note['kind'], target: string, label: string, text: string) => void) {
  const sale: SaleRec | undefined = tx.get('sales', r.saleId); if (!sale) return; const back = new Map<string, number>(); const ids = new Set(tx.state.returnsBySale.get(sale.id) ?? []); for (const c of tx.changes.values()) if (c.t === 'returns' && (c.r as Rec<'returns'>).saleId === sale.id) ids.add(c.id);
  for (const id of ids) for (const l of tx.get('returns', id)!.lines) back.set(l.saleLineId, (back.get(l.saleLineId) ?? 0) + l.qty);
  if (sale.lines.some((l) => (back.get(l.id) ?? 0) > l.qty)) say('return', sale.id, sale.number, `The same goods were returned on both sides (${r.number}). Check the money that was given back.`);
}

const ends = (code: string, n: number) => (n ? `${code}-${n + 1}` : code);
/** Two copies may have given the same name or code to different things. The one that arrives later gets the PC's mark, so that a code still names one thing. */
function freeCodes(tx: Tx, t: TableName, r: Obj, mark: string, say: (kind: Note['kind'], target: string, label: string, text: string) => void): Obj {
  const id = String(r['id']); const prev = tx.get(t, id) as Obj | undefined;
  const free = (taken: (norm: string) => boolean, was: string, sep: string, max: number, norm: (x: string) => string = normKey): string | null => { if (!taken(norm(was))) return null; for (let n = 0; ; n++) { const tail = sep === '(' ? ` (${ends(mark, n)})` : `-${ends(mark, n)}`; const next = `${was.slice(0, max - tail.length)}${tail}`; if (!taken(norm(next))) return next; } };
  const other = (owner: string | undefined) => owner !== undefined && owner !== id;
  switch (t) {
    case 'products': { const p = r as unknown as ProductRec; if (prev && prev['codeNorm'] === p.codeNorm) return r; const code = free((n) => other(tx.claimedTokens.get(`pc|${n}`) ?? tx.state.productByCode.get(n)), p.code, '-', 64); if (code) say('code', id, code, `Product code ${p.code} was already used in the shop, so this product is now ${code}.`); const out = code ? { ...p, code, codeNorm: normKey(code) } : p; tx.claimedTokens.set(`pc|${out.codeNorm}`, id); return out as unknown as Obj; }
    case 'variants': {
      let v = r as unknown as VariantRec; const o = prev as unknown as VariantRec | undefined;
      if (o?.skuNorm !== v.skuNorm) { const sku = free((n) => other(tx.tokenOwner(n)), v.sku, '-', 80); if (sku) { say('code', id, sku, `SKU ${v.sku} was already used in the shop, so this item is now ${sku}.`); v = { ...v, sku, skuNorm: normKey(sku) }; } }
      const barcodes = v.barcodes.filter((b) => { if (o?.barcodes.some((x) => x.code === b.code) || !other(tx.tokenOwner(normKey(b.code)))) return true; say('code', id, v.sku, `Barcode ${b.code} already belongs to another item, so it was left off this one.`); return false; }); if (barcodes.length !== v.barcodes.length) v = { ...v, barcodes };
      if (!o && v.active && v.comboKey && other(tx.comboOwner(v.productId, v.comboKey))) { say('code', id, v.sku, 'The same item was added on both sides. This one was archived; move its stock to the other one.'); v = { ...v, active: false }; }
      for (const c of [v.skuNorm, ...v.barcodes.map((b) => normKey(b.code))]) tx.claimedTokens.set(c, id); if (!o) { const k = `${v.productId}|${v.comboKey}`; if (!tx.comboOwner(v.productId, v.comboKey)) tx.claimedTokens.set(k, id); } return v as unknown as Obj;
    }
    case 'attributes': {
      let a = r as unknown as AttributeRec; const o = prev as unknown as AttributeRec | undefined;
      if (!o && other(tx.claimedTokens.get(`attr|${a.key}`) ?? tx.state.attributeByKey.get(a.key))) { let n = 0; let key = `${a.key}_${mark.toLowerCase()}`; while (tx.state.attributeByKey.has(key)) key = `${a.key}_${mark.toLowerCase()}_${++n + 1}`; say('code', id, a.label, 'An option with this name was made on both sides, so there are two now.'); a = { ...a, key, label: `${a.label} (${mark})`.slice(0, 60) }; } tx.claimedTokens.set(`attr|${a.key}`, id);
      const had = new Set((o?.values ?? []).map((v) => v.id)); const seen = new Set<string>(); const codes = new Set<string>(); for (const v of a.values) if (had.has(v.id)) { seen.add(v.norm); codes.add(v.code); }
      const values = a.values.map((v) => { if (had.has(v.id)) return v; const lab = free((n) => seen.has(n), v.label, '(', 80); const code = free((n) => codes.has(n), v.code, '-', 24, (x) => x); if (lab) say('code', id, a.label, `${v.label} was added on both sides, so there are two now.`); const out = { ...v, ...(lab ? { label: lab, norm: normKey(lab) } : {}), ...(code ? { code } : {}) }; seen.add(out.norm); codes.add(out.code); return out; });
      return { ...a, values } as unknown as Obj;
    }
    case 'categories': case 'brands': case 'suppliers': {
      const at = ({ categories: 'categoryByNorm', brands: 'brandByNorm', suppliers: 'supplierByNorm' } as const)[t]; if (prev && prev['norm'] === r['norm']) return r; const name = free((n) => other(tx.claimedTokens.get(`${t}|${n}`) ?? tx.state[at].get(n)), String(r['name']), '(', t === 'suppliers' ? 120 : 80); if (name) say('code', id, name, `${String(r['name'])} was made on both sides, so there are two now.`);
      const out: Obj = name ? { ...r, name, norm: normKey(name) } : r; tx.claimedTokens.set(`${t}|${String(out['norm'])}`, id); return out;
    }
    case 'locations': case 'registers': { const code = String(r['code']); if (prev && prev['code'] === code) return r; const next = free((n) => [...tx.state.all(t)].some((x) => x.id !== id && x.code === n), code, '-', 10, (x) => x); if (next) say('code', id, String(r['name']), `Code ${code} was already used in the shop, so this one is now ${next}.`); return next ? { ...r, code: next } : r; }
    case 'users': { if (prev && prev['usernameNorm'] === r['usernameNorm']) return r; const name = free((n) => other(tx.claimedTokens.get(`user|${n}`) ?? tx.state.userByName.get(n)), String(r['username']), '-', 60); if (name) say('code', id, name, `Username ${String(r['username'])} was already used in the shop, so this account is now ${name}.`); const out: Obj = name ? { ...r, username: name, usernameNorm: normKey(name) } : r; tx.claimedTokens.set(`user|${String(out['usernameNorm'])}`, id); return out; }
    case 'customers': { const c = r as unknown as Rec<'customers'>; if (!c.khatas) return r; const khatas = [...c.khatas].sort((x, y) => x.startedAt.localeCompare(y.startedAt)).map((k, i) => ({ ...k, no: i + 2 })); return { ...c, khatas } as unknown as Obj; }
    case 'serials': { const s = r as unknown as Rec<'serials'>; const o = prev as unknown as Rec<'serials'> | undefined; if (o?.saleId && s.saleId && o.saleId !== s.saleId) say('serial', s.variantId, s.serial, 'This serial number was sold on both sides.'); return r; }
    default: return r;
  }
}

/** The kinds of records that every copy of the shop has, in an order in which each only refers to those before it. */
export const sharedTables = (s: State): TableName[] => (Object.keys(s.tables) as TableName[]).filter(isShared);
