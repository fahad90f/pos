import { cleanBarcode, cleanText, comboKeyOf, conflict, gtinValid, invalid, isTone, normKey, slugCode, type AttributeRec, type ProductRec, type VariantRec } from '@pos/contracts';
import { balanceOf, extend, postStock, scaleOf, unitOf } from './stock.ts';
import { balanceId, type View } from './state.ts';
import { newId, type Tx } from './tx.ts';

export interface VariantInput {
  sku?: string; barcodes?: { code: string; type?: 'INTERNAL' | 'SUPPLIER' | 'GTIN' }[]; options: Record<string, string>; priceMinor?: number | null; costMinor?: number | null; openingQty?: number; reorderLevel?: number; targetLevel?: number; active?: boolean;
}
export interface ProductInput {
  code: string; name: string; description?: string; category?: string; brand?: string; attributes: { key: string; label?: string }[]; unit?: string; tracking?: ProductRec['tracking']; taxClass?: ProductRec['taxClass']; kind?: ProductRec['kind'];
  basePriceMinor?: number; baseCostMinor?: number; favorite?: boolean; draft?: boolean; boxQty?: number | null; group?: string | null; tone?: string | null;
  /** What each option value adds to the product price, by option and label: {type: {Viscose: 10300}}. */ surcharges?: Record<string, Record<string, number>>;
}

export const attrKey = (s: string) => cleanText(s).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
const SIZE_ORDER = ['XXXS', 'XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', '2XL', 'XXXL', '3XL', '4XL', '5XL', '6XL'];

export function ensureAttribute(tx: Tx, keyOrLabel: string, label?: string): AttributeRec {
  const key = attrKey(keyOrLabel); if (!key) throw invalid('attributes', 'An option needs a name.');
  const found = tx.claimedTokens.get(`attr|${key}`) ?? tx.lookup('attributeByKey', key);
  if (found) return tx.get('attributes', found)!;
  const id = newId('at'); tx.claimedTokens.set(`attr|${key}`, id);
  return tx.put('attributes', { id, key, label: cleanText(label ?? keyOrLabel).replace(/^./, (c) => c.toUpperCase()), values: [], ...tx.fresh() });
}
/** Give values the color they have in real life. One that already has a color keeps it. */
export function paintValues(tx: Tx, attributeId: string, colors: Record<string, string>) {
  const a = tx.must('attributes', attributeId, 'Option'); const want = new Map(Object.entries(colors).map(([k, v]) => [normKey(k), v.toLowerCase()])); if (a.values.some((v) => !v.swatch && want.has(v.norm))) tx.update('attributes', a, { values: a.values.map((v) => (v.swatch ? v : { ...v, swatch: want.get(v.norm) ?? null })) });
}
export const findValue = (a: AttributeRec, label: string) => { const n = normKey(label); return a.values.find((v) => v.norm === n); };
/** Short, unique code for a new option value, used in generated SKUs. */
function valueCode(a: AttributeRec, label: string): string {
  const full = slugCode(label).replace(/-/g, '') || 'X'; const used = new Set(a.values.map((v) => v.code));
  const first = full.length <= 4 ? full : full.slice(0, 3);
  if (!used.has(first)) return first;
  for (let n = 4; n <= Math.min(full.length, 12); n++) if (!used.has(full.slice(0, n))) return full.slice(0, n);
  for (let n = 2; ; n++) if (!used.has(`${first}${n}`)) return `${first}${n}`;
}
export function ensureValue(tx: Tx, attributeId: string, label: string): string {
  const a = tx.get('attributes', attributeId)!; const clean = cleanText(label);
  if (!clean) throw invalid('options', `Choose a value for ${a.label}.`);
  const hit = findValue(a, clean); if (hit) return hit.id;
  const v = { id: newId('ov'), code: valueCode(a, clean), label: clean, norm: normKey(clean), swatch: null };
  tx.update('attributes', a, { values: [...a.values, v] });
  return v.id;
}
/** Known clothing sizes sort by size, numbers numerically, anything else keeps the order it was added. */
export function sortedValues(a: AttributeRec) {
  const rank = (l: string) => { const s = SIZE_ORDER.indexOf(l.toUpperCase()); return s >= 0 ? s : /^\d+(\.\d+)?$/.test(l) ? 100 + Number(l) : null; };
  const r = a.values.map((v, i) => ({ v, i, k: rank(v.label) }));
  return r.every((x) => x.k !== null) ? r.sort((x, y) => x.k! - y.k!).map((x) => x.v) : a.values;
}
function ensureNamed(tx: Tx, t: 'categories' | 'brands', name: string | undefined): string | null {
  const clean = cleanText(name ?? ''); if (!clean) return null;
  const norm = normKey(clean); const idx = t === 'categories' ? 'categoryByNorm' : 'brandByNorm';
  const found = tx.claimedTokens.get(`${t}|${norm}`) ?? tx.lookup(idx, norm); if (found) return found;
  const id = newId(t === 'categories' ? 'cat' : 'br'); tx.claimedTokens.set(`${t}|${norm}`, id);
  tx.put(t, { id, name: clean, norm, active: true, ...tx.fresh() });
  return id;
}
export const ensureCategory = (tx: Tx, n?: string) => ensureNamed(tx, 'categories', n);
export const ensureBrand = (tx: Tx, n?: string) => ensureNamed(tx, 'brands', n);

/** Reserve every scan token of an item. SKU and barcode namespaces are checked together. */
export function claimTokens(tx: Tx, variantId: string, sku: string, barcodes: string[], path = 'sku') {
  const nameOf = (id: string) => tx.get('variants', id)?.sku ?? 'another new item';
  for (const [i, code] of [sku, ...barcodes].entries()) {
    const n = normKey(code); const owner = tx.tokenOwner(n);
    if (owner && owner !== variantId) throw conflict(i === 0 ? 'SKU_TAKEN' : 'BARCODE_TAKEN', `${i === 0 ? 'SKU' : 'Barcode'} ${code} already belongs to ${nameOf(owner)}.`, { path, variantId: owner });
    tx.claimedTokens.set(n, variantId);
  }
}
export const computedPrice = (p: Pick<ProductRec, 'basePriceMinor' | 'surcharges'>, options: Record<string, string>) => Math.max(0, Object.values(options).reduce((t, v) => t + (p.surcharges[v] ?? 0), p.basePriceMinor));

/** `seq` is the running number as it is written, so with the mark of a linked PC where there is one. */
export function renderSku(view: View, pattern: string, product: ProductRec, options: Record<string, string>, seq: string): string {
  let used = false;
  const s = pattern.replace(/\{(\w+)\}/g, (_, t: string) => {
    if (t === 'product') return slugCode(product.code);
    if (t === 'sequence' || t === 'seq') { used = true; return seq; }
    const key = t.replace(/Code$/, ''); const aid = product.attributeIds.find((id) => view.get('attributes', id)?.key.toLowerCase() === key.toLowerCase());
    const val = aid ? view.get('attributes', aid)!.values.find((v) => v.id === options[aid]) : undefined;
    return val?.code ?? '';
  }).replace(/-{2,}/g, '-').replace(/^-|-$/g, '');
  return s || (used ? seq : `ITEM-${seq}`);
}
export const seqText = (tx: Tx, n: number) => `${tx.mark}${String(n).padStart(4, '0')}`;
/** Pattern-based SKU for one new item. Falls back to a numbered suffix when the pattern alone is not unique. */
export function autoSku(tx: Tx, product: ProductRec, options: Record<string, string>): string {
  const pattern = tx.state.settings!.catalog.skuPattern; const needsSeq = /\{seq(uence)?\}/.test(pattern);
  let sku = renderSku(tx, pattern, product, options, needsSeq ? seqText(tx, tx.next('skuSeq')) : '0');
  while (tx.tokenOwner(normKey(sku))) sku = `${sku.replace(/(-W\d+)?-\d{4,}$/, '')}-${seqText(tx, tx.next('skuSeq'))}`;
  return sku;
}

/** What one box holds must fit the way the product is sold. */
function checkBox(tx: Tx, p: Pick<ProductRec, 'boxQty' | 'unit' | 'tracking'>) {
  if (!p.boxQty) return; const u = unitOf(tx, p.unit); if (p.tracking === 'SERIAL') throw invalid('boxQty', 'Products with serial numbers are sold one by one, not by the box.');
  if (p.boxQty % u.step !== 0 || p.boxQty <= u.step) throw invalid('boxQty', `A box must hold more than ${u.step / 10 ** u.scale} ${u.label.toLowerCase()}.`);
}
const groupName = (g: string | null | undefined) => cleanText(g ?? '') || null;
const toneIn = (t: string | null | undefined) => { if (t && !isTone(t)) throw invalid('tone', 'Choose one of the colors shown.'); return t || null; };
export function createProduct(tx: Tx, i: ProductInput): ProductRec {
  const code = cleanText(i.code); const name = cleanText(i.name);
  if (!code) throw invalid('code', 'Enter a product code.'); if (!name) throw invalid('name', 'Enter a product name.');
  const codeNorm = normKey(code);
  if (tx.lookup('productByCode', codeNorm) || tx.claimedTokens.has(`pc|${codeNorm}`)) throw conflict('PRODUCT_CODE_TAKEN', `Product code ${code} is already in use.`, { path: 'code' });
  tx.claimedTokens.set(`pc|${codeNorm}`, code);
  const attributeIds = i.attributes.map((a) => ensureAttribute(tx, a.key, a.label).id);
  if (new Set(attributeIds).size !== attributeIds.length) throw invalid('attributes', 'The same option is listed twice.');
  if (i.unit && !tx.state.settings!.units.some((u) => u.code === i.unit)) throw invalid('unit', 'Choose a unit from Settings.');
  const surcharges: Record<string, number> = {}; for (const [key, map] of Object.entries(i.surcharges ?? {})) { const aid = attributeIds.find((id) => tx.get('attributes', id)!.key === attrKey(key)); if (!aid) throw invalid('surcharges', `This product does not use the option ${key}.`); for (const [label, amount] of Object.entries(map)) surcharges[ensureValue(tx, aid, label)] = amount; }
  checkBox(tx, { boxQty: i.boxQty ?? null, unit: i.unit ?? 'piece', tracking: i.tracking ?? 'NONE' });
  return tx.put('products', {
    id: newId('p'), code, codeNorm, name, description: i.description ?? '', categoryId: ensureCategory(tx, i.category), brandId: ensureBrand(tx, i.brand), attributeIds, unit: i.unit ?? 'piece', tracking: i.tracking ?? 'NONE', taxClass: i.taxClass ?? 'STANDARD', kind: i.kind ?? 'STANDARD',
    active: true, draft: i.draft ?? false, favorite: i.favorite ?? false, imageIds: [], basePriceMinor: i.basePriceMinor ?? 0, baseCostMinor: i.baseCostMinor ?? 0, surcharges, boxQty: i.boxQty ?? null, group: groupName(i.group), tone: toneIn(i.tone), ...tx.fresh(),
  });
}

/** Turn {color: "Black"} into value IDs, requiring exactly one value for each of the family's dimensions. */
export function resolveOptions(tx: Tx, product: ProductRec, options: Record<string, string>): Record<string, string> {
  const given = new Map(Object.entries(options).filter(([, v]) => v?.trim()).map(([k, v]) => [attrKey(k), v]));
  const out: Record<string, string> = {};
  for (const aid of product.attributeIds) {
    const a = tx.get('attributes', aid)!; const label = given.get(a.key);
    if (!label) throw invalid(`options.${a.key}`, `Choose a value for ${a.label}.`);
    out[aid] = ensureValue(tx, aid, label); given.delete(a.key);
  }
  if (given.size) throw invalid(`options.${[...given.keys()][0]}`, `${product.code} does not use the option ${[...given.keys()].join(', ')}. Change the family's options first.`);
  return out;
}
export function addVariant(tx: Tx, product: ProductRec, i: VariantInput, stock?: { locationId: string; docType: string; docId: string; docNo: string; reason: string }): VariantRec {
  const options = resolveOptions(tx, product, i.options); const comboKey = comboKeyOf(options);
  const dup = tx.comboOwner(product.id, comboKey);
  if (dup) throw conflict('COMBINATION_EXISTS', `${product.code} already has this combination as ${tx.get('variants', dup)?.sku ?? 'another new row'}.`, { variantId: dup });
  const id = newId('v'); tx.claimedTokens.set(`${product.id}|${comboKey}`, id);
  const sku = cleanText(i.sku ?? '') || autoSku(tx, product, options);
  const barcodes = (i.barcodes ?? []).map((b) => ({ code: cleanBarcode(b.code), type: b.type ?? ('INTERNAL' as const) })).filter((b) => b.code);
  checkBarcodes(barcodes); claimTokens(tx, id, sku, barcodes.map((b) => b.code));
  const inherited = i.priceMinor === undefined || i.priceMinor === null;
  const v = tx.put('variants', {
    id, productId: product.id, sku, skuNorm: normKey(sku), barcodes, retired: [], options, comboKey, priceMinor: inherited ? computedPrice(product, options) : i.priceMinor!, priceSource: inherited ? 'INHERITED' : 'EXPLICIT', costMinor: i.costMinor ?? product.baseCostMinor,
    active: i.active ?? true, tiers: [], listPrices: {}, components: [], supplierRefs: [], seq: tx.state.tables.variants.size + tx.changes.size, ...tx.fresh(),
  });
  if (stock) {
    const b = balanceOf(tx, id, stock.locationId);
    tx.put('balances', { ...b, reorderLevel: i.reorderLevel ?? 0, targetLevel: i.targetLevel ?? 0, version: b.version + 1 });
    if (i.openingQty) {
      if (product.tracking !== 'NONE') throw invalid('openingQty', `${sku} is ${product.tracking.toLowerCase()} tracked. Receive it through Purchasing so its ${product.tracking === 'SERIAL' ? 'serial numbers' : 'lot'} can be recorded.`);
      postStock(tx, { variantId: id, locationId: stock.locationId, qty: i.openingQty, valueMinor: extend(v.costMinor, i.openingQty, scaleOf(tx, id)), type: 'OPENING', docType: stock.docType, docId: stock.docId, docNo: stock.docNo, reason: stock.reason });
    }
  }
  return v;
}
function checkBarcodes(bs: { code: string; type: string }[]) {
  if (new Set(bs.map((b) => b.code)).size !== bs.length) throw invalid('barcodes', 'The same barcode is listed twice.');
  for (const b of bs) if (b.type === 'GTIN' && !gtinValid(b.code)) throw invalid('barcodes', `${b.code} is not a valid GTIN: the check digit is wrong.`);
}

export interface VariantPatch {
  barcodes?: { code: string; type: 'INTERNAL' | 'SUPPLIER' | 'GTIN' }[]; priceMinor?: number | null; costMinor?: number; active?: boolean; tiers?: VariantRec['tiers']; listPrices?: VariantRec['listPrices']; components?: VariantRec['components']; supplierRefs?: VariantRec['supplierRefs'];
  reorderLevel?: number; targetLevel?: number; locationId?: string; expectedVersion?: number;
}
export function patchVariant(tx: Tx, id: string, p: VariantPatch, auditIt = true): VariantRec {
  const v = tx.must('variants', id, 'Item'); const product = tx.get('products', v.productId)!;
  if (p.expectedVersion !== undefined && p.expectedVersion !== v.version) throw conflict('STALE', `${v.sku} was changed by someone else. Reload to see the latest version.`, { variantId: id, version: v.version });
  const patch: Partial<VariantRec> = {}; const diff: Record<string, unknown> = {};
  if (p.barcodes) {
    const list = p.barcodes.map((b) => ({ ...b, code: cleanBarcode(b.code) })); checkBarcodes(list); claimTokens(tx, id, v.sku, list.map((b) => b.code), 'barcodes');
    const gone = v.barcodes.filter((b) => !list.some((x) => x.code === b.code)).map((b) => `B:${b.code}`);
    patch.barcodes = list; patch.retired = [...v.retired.filter((r) => !list.some((x) => r === `B:${x.code}`)), ...gone];
    diff.barcodes = [v.barcodes.map((b) => b.code), list.map((b) => b.code)];
  }
  if (p.priceMinor !== undefined) {
    patch.priceSource = p.priceMinor === null ? 'INHERITED' : 'EXPLICIT'; patch.priceMinor = p.priceMinor ?? computedPrice(product, v.options);
    if (patch.priceMinor !== v.priceMinor) diff.priceMinor = [v.priceMinor, patch.priceMinor];
  }
  if (p.costMinor !== undefined && p.costMinor !== v.costMinor) { patch.costMinor = p.costMinor; diff.costMinor = [v.costMinor, p.costMinor]; }
  if (p.active !== undefined && p.active !== v.active) { patch.active = p.active; diff.active = [v.active, p.active]; }
  if (p.tiers) { patch.tiers = [...p.tiers].sort((a, b) => a.minQty - b.minQty); diff.tiers = [v.tiers, patch.tiers]; }
  if (p.listPrices) { patch.listPrices = p.listPrices; diff.listPrices = [v.listPrices, p.listPrices]; }
  if (p.supplierRefs) patch.supplierRefs = p.supplierRefs;
  if (p.components) { checkComponents(tx, id, p.components); patch.components = p.components; diff.components = [v.components.length, p.components.length]; }
  if (p.reorderLevel !== undefined || p.targetLevel !== undefined) {
    const b = balanceOf(tx, id, p.locationId ?? 'MAIN');
    if (p.reorderLevel !== undefined && p.reorderLevel !== b.reorderLevel) diff.reorderLevel = [b.reorderLevel, p.reorderLevel];
    tx.put('balances', { ...b, reorderLevel: p.reorderLevel ?? b.reorderLevel, targetLevel: p.targetLevel ?? b.targetLevel, version: b.version + 1, updatedAt: tx.stamp.at });
  }
  const next = Object.keys(patch).length ? tx.update('variants', v, patch) : v;
  if (auditIt && Object.keys(diff).length) tx.audit('variant.update', id, v.sku, { ...diff, productId: v.productId });
  return next;
}
function checkComponents(tx: Tx, id: string, comps: VariantRec['components']) {
  const visit = (vid: string, trail: string[]) => {
    if (vid === id) throw conflict('KIT_CYCLE', 'A bundle cannot contain itself.');
    if (trail.length > 5) throw invalid('components', 'Bundles are nested too deeply.');
    for (const c of tx.get('variants', vid)?.components ?? []) visit(c.variantId, [...trail, vid]);
  };
  for (const c of comps) {
    const v = tx.must('variants', c.variantId, 'Component'); visit(c.variantId, []);
    if (tx.get('products', v.productId)!.tracking !== 'NONE') throw invalid('components', `${v.sku} is tracked by serial or lot and cannot be a bundle component.`);
  }
  if (new Set(comps.map((c) => c.variantId)).size !== comps.length) throw invalid('components', 'The same component is listed twice.');
  if (comps.length) for (const b of tx.state.tables.locations.keys()) if ((tx.get('balances', balanceId(id, b))?.sellable.q ?? 0) > 0) throw conflict('KIT_HAS_STOCK', 'This item has its own stock. Adjust it to zero before making it a bundle.');
}
export function renameSku(tx: Tx, id: string, sku: string, reason: string): VariantRec {
  const v = tx.must('variants', id, 'Item'); const next = cleanText(sku); if (!next) throw invalid('sku', 'Enter a SKU.'); if (!reason.trim()) throw invalid('reason', 'Give a reason for the rename.');
  claimTokens(tx, id, next, v.barcodes.map((b) => b.code));
  tx.audit('variant.rename_sku', id, next, { from: v.sku, to: next, reason, productId: v.productId });
  return tx.update('variants', v, { sku: next, skuNorm: normKey(next), retired: normKey(next) === v.skuNorm ? v.retired : [...v.retired.filter((r) => r !== `S:${normKey(next)}`), `S:${v.skuNorm}`] });
}

export interface ProductPatch { name?: string; description?: string; category?: string; brand?: string; active?: boolean; draft?: boolean; favorite?: boolean; taxClass?: ProductRec['taxClass']; tracking?: ProductRec['tracking']; unit?: string; kind?: ProductRec['kind']; basePriceMinor?: number; baseCostMinor?: number; surcharges?: Record<string, number>; imageIds?: string[]; boxQty?: number | null; group?: string | null; tone?: string | null; expectedVersion?: number }
export function patchProduct(tx: Tx, id: string, i: ProductPatch): { product: ProductRec; repriced: { variantId: string; sku: string; before: number; after: number }[] } {
  const p = tx.must('products', id, 'Product');
  if (i.expectedVersion !== undefined && i.expectedVersion !== p.version) throw conflict('STALE', `${p.code} was changed by someone else. Reload to see the latest version.`, { version: p.version });
  const { expectedVersion: _, category, brand, ...rest } = i; const patch: Partial<ProductRec> = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined));
  if (patch.name !== undefined) { patch.name = cleanText(patch.name); if (!patch.name) throw invalid('name', 'Enter a product name.'); }
  if (category !== undefined) patch.categoryId = ensureCategory(tx, category);
  if (brand !== undefined) patch.brandId = ensureBrand(tx, brand);
  if (patch.group !== undefined) patch.group = groupName(patch.group); if (patch.tone !== undefined) patch.tone = toneIn(patch.tone);
  const vids = tx.state.variantsByProduct.get(id) ?? [];
  if ((patch.tracking && patch.tracking !== p.tracking) || (patch.unit && patch.unit !== p.unit)) for (const v of vids) if (tx.state.movementsByVariant.has(v)) throw conflict('HAS_HISTORY', 'Unit and tracking cannot change once the product has stock history.');
  checkBox(tx, { ...p, ...patch }); const product = tx.update('products', p, patch); const repriced = [];
  if (patch.basePriceMinor !== undefined || patch.surcharges) for (const vid of vids) {
    const v = tx.get('variants', vid)!; if (v.priceSource !== 'INHERITED') continue;
    const after = computedPrice(product, v.options); if (after === v.priceMinor) continue;
    repriced.push({ variantId: vid, sku: v.sku, before: v.priceMinor, after }); tx.update('variants', v, { priceMinor: after });
  }
  const diff = Object.fromEntries(Object.entries(patch).filter(([k, v]) => JSON.stringify(v ?? null) !== JSON.stringify(p[k as keyof ProductRec] ?? null)).map(([k, v]) => [k, [p[k as keyof ProductRec], v]]));
  if (Object.keys(diff).length) tx.audit('product.update', id, p.code, { ...diff, ...(repriced.length ? { repriced: repriced.length } : {}) });
  return { product, repriced };
}

/** Change which options distinguish a populated family, keeping every item ID, SKU, barcode and balance. */
export function migrateDimensions(tx: Tx, productId: string, keys: { key: string; label?: string }[], fill: Record<string, string>, perVariant: Record<string, Record<string, string>>) {
  const p = tx.must('products', productId, 'Product'); const attrs = keys.map((k) => ensureAttribute(tx, k.key, k.label));
  if (new Set(attrs.map((a) => a.id)).size !== attrs.length) throw invalid('attributes', 'The same option is listed twice.');
  const seen = new Map<string, string>(); const rows: { variantId: string; sku: string; after: Record<string, string>; problem: string | null }[] = [];
  const next: { v: VariantRec; options: Record<string, string>; comboKey: string }[] = [];
  for (const vid of tx.state.variantsByProduct.get(productId) ?? []) {
    const v = tx.get('variants', vid)!; const options: Record<string, string> = {}; let problem: string | null = null; const after: Record<string, string> = {};
    for (const a of attrs) {
      const label = perVariant[vid]?.[a.key] ?? (v.options[a.id] ? undefined : fill[a.key]);
      if (label) options[a.id] = ensureValue(tx, a.id, label); else if (v.options[a.id]) options[a.id] = v.options[a.id]!; else problem = `Missing ${a.label}`;
      after[a.key] = tx.get('attributes', a.id)!.values.find((x) => x.id === options[a.id])?.label ?? '';
    }
    const comboKey = comboKeyOf(options); const dup = seen.get(comboKey);
    if (!problem && dup) problem = `Same combination as ${dup}`;
    seen.set(comboKey, v.sku); rows.push({ variantId: vid, sku: v.sku, after, problem }); next.push({ v, options, comboKey });
  }
  const conflicts = rows.filter((r) => r.problem).length;
  if (!conflicts) {
    tx.update('products', p, { attributeIds: attrs.map((a) => a.id) });
    for (const n of next) tx.update('variants', n.v, { options: n.options, comboKey: n.comboKey });
    tx.audit('product.migrate_options', productId, p.code, { from: p.attributeIds.map((a) => tx.get('attributes', a)?.key), to: attrs.map((a) => a.key), items: rows.length });
  }
  return { rows, conflicts };
}
