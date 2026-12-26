import { createHash } from 'node:crypto';
import { canonicalJson, cleanBarcode, cleanText, comboKeyOf, conflict, formatMoney, mulDiv, normKey, parseDecimal, slugCode, type ColumnInfo, type DecimalConvention, type ImportModeT, type Issue, type PlanProduct, type PlanRow, type Rec } from '@pos/contracts';
import { addVariant, attrKey, createProduct, findValue, patchProduct, patchVariant } from './catalog.ts';
import { breathe, turnOver } from './pace.ts';
import { balanceId, type State } from './state.ts';
import { extend, postStock, unitOf } from './stock.ts';
import { newId, type Tx } from './tx.ts';

/** A parsed cell. Plain strings are literal text; `n` numeric, `f` formula, `e` spreadsheet error. */
export type Cell = string | { v: string; k: 'n' | 'f' | 'e' };
export interface SourceRow { n: number; c: Cell[] }
export const TEMPLATE_HEADERS = ['product_code', 'product_name', 'sku', 'barcode', 'option:color', 'option:size', 'option:material', 'option:fit', 'price', 'cost', 'opening_qty', 'reorder_level', 'category', 'brand', 'status'] as const;
export const IMPORT_FIELDS = ['product_code', 'product_name', 'sku', 'barcode', 'price', 'cost', 'opening_qty', 'reorder_level', 'category', 'brand', 'status', 'supplier_family', 'supplier_item'] as const;
export const PRIVATE_COLUMNS = new Set(['import_issue']);
const ALIASES: Record<string, string[]> = {
  product_code: ['style', 'style code', 'parent', 'parent code', 'parent sku', 'item group', 'family', 'family code', 'model', 'design'],
  product_name: ['name', 'title', 'product', 'item name', 'description', 'product title'],
  sku: ['item code', 'sku code', 'variant sku', 'article', 'article no', 'article number', 'item no', 'item sku'],
  barcode: ['ean', 'upc', 'gtin', 'bar code', 'barcode no', 'scan code'],
  price: ['sale rate', 'sale price', 'retail', 'retail price', 'rate', 'mrp', 'selling price', 'unit price'],
  cost: ['cost price', 'purchase rate', 'purchase price', 'unit cost', 'buying price', 'cost rate'],
  opening_qty: ['qty', 'quantity', 'stock', 'opening', 'opening stock', 'opening quantity', 'on hand', 'units'],
  reorder_level: ['reorder', 'min stock', 'minimum stock', 'reorder point', 'low stock'],
  category: ['type', 'department', 'group'], brand: ['make', 'vendor', 'label'], status: ['state', 'active'],
  'option:color': ['color', 'colour', 'shade'], 'option:color_code': ['color code', 'colour code', 'color no', 'colour no', 'color number', 'colour number', 'shade code', 'shade no', 'shade number'], 'option:size': ['size', 'sizes'], 'option:material': ['material', 'fabric'], 'option:fit': ['fit', 'cut'],
  'option:finish': ['finish'], 'option:capacity': ['capacity', 'volume'], 'option:width': ['width'], 'option:length': ['length'], 'option:sleeve': ['sleeve'], 'option:storage': ['storage'], 'option:ram': ['ram', 'memory'],
};
const headerKey = (h: string) => cleanText(h).toLowerCase().replace(/[_\-.]+/g, ' ').replace(/\s+/g, ' ');

/** Suggest a field for every column. Aliases are only suggestions: the admin confirms them before anything is validated. */
export function suggestMapping(headers: string[]): ColumnInfo[] {
  const seen = new Set<string>();
  return headers.map((raw, index): ColumnInfo => {
    const header = cleanText(raw); const k = headerKey(header); let field = ''; let match: ColumnInfo['match'] = 'unknown';
    if (!header) return { index, header, field: 'ignore', match: 'ignored' };
    const opt = /^option\s*:\s*(.+)$/i.exec(header);
    const exact = IMPORT_FIELDS.find((f) => headerKey(f) === k);
    if (PRIVATE_COLUMNS.has(header.toLowerCase())) return { index, header, field: 'ignore', match: 'ignored' };
    if (opt) { field = `option:${attrKey(opt[1]!)}`; match = 'exact'; }
    else if (exact) { field = exact; match = 'exact'; }
    else for (const [f, names] of Object.entries(ALIASES)) if (names.includes(k)) { field = f; match = 'alias'; break; }
    if (field && seen.has(field)) return { index, header, field: '', match: 'duplicate' };
    if (field) seen.add(field);
    return { index, header, field, match };
  });
}
/** Find the row that looks most like a header: the blank template keeps its headers in row 6. */
export function detectHeader(rows: SourceRow[]): number | null {
  let best: { n: number; score: number } | null = null;
  for (const r of rows.slice(0, 30)) {
    const m = suggestMapping(r.c.map(cellText)); const score = m.reduce((s, c) => s + (c.match === 'exact' ? 3 : c.match === 'alias' ? 1 : 0), 0);
    if (score > (best?.score ?? 1)) best = { n: r.n, score };
  }
  return best?.n ?? null;
}
export const cellText = (c: Cell | undefined) => (c === undefined ? '' : typeof c === 'string' ? c : c.v);

export interface ImportOptions { sheet: string; mode: ImportModeT; locationId: string; mapping: string[]; headers: string[]; decimal: DecimalConvention; idPrefix: string; allowRerun: boolean }
interface Parsed {
  n: number; productCode: string; productName: string; sku: string; barcode: string; options: Record<string, string>; price: number | null; cost: number | null; opening: number | null; openingGiven: boolean; reorder: number | null; category: string; brand: string; status: 'ACTIVE' | 'INACTIVE' | null; bad: boolean; src: SourceRow;
}
export interface ImportPlan {
  issues: Issue[]; rows: PlanRow[]; products: PlanProduct[]; newCategories: string[]; newBrands: string[]; planDigest: string; normDigest: string; priorImportId: string | null;
  counts: { rows: number; productsCreated: number; productsUpdated: number; variantsCreated: number; variantsUpdated: number; unchanged: number; openingUnits: number; openingValueMinor: number; retailValueMinor: number; warnings: number; errors: number };
}
export const normalizedDigest = (rows: SourceRow[], o: ImportOptions) => {
  const cols = o.mapping.map((f, i) => ({ f, i })).filter((x) => x.f && x.f !== 'ignore').sort((a, b) => a.f.localeCompare(b.f));
  const h = createHash('sha256').update(canonicalJson([o.mode, o.locationId, o.decimal, o.idPrefix, cols.map((c) => c.f)]));
  for (const r of rows) h.update(JSON.stringify(cols.map((c) => cellText(r.c[c.i]).trim())));
  return h.digest('hex');
};

/** Check a whole file against itself and the live catalog, and work out exactly what it would change. Writes nothing. */
export async function planImport(state: State, rows: SourceRow[], o: ImportOptions): Promise<ImportPlan> {
  const issues: Issue[] = []; const settings = state.settings!; const dec = settings.currency.decimals; const money = (n: number) => formatMoney(n, dec);
  const col = new Map<string, number>(); o.mapping.forEach((f, i) => { if (f && f !== 'ignore') col.set(f, i); });
  const headerOf = (f: string) => { const i = col.get(f); return i === undefined ? f : o.headers[i] || f; };
  const add = (severity: Issue['severity'], row: number, field: string, value: string, code: string, message: string, fix: string) => { issues.push({ severity, row, column: headerOf(field), value, code, message: `${o.sheet} row ${row}, ${message}`, fix }); };
  const optionFields = [...col.keys()].filter((f) => f.startsWith('option:'));
  const at = (r: SourceRow, f: string): Cell | undefined => { const i = col.get(f); return i === undefined ? undefined : r.c[i]; };

  const parsed: Parsed[] = [];
  for (const r of rows) {
    if (turnOver()) await breathe();
    const p: Parsed = { n: r.n, productCode: '', productName: '', sku: '', barcode: '', options: {}, price: null, cost: null, opening: null, openingGiven: false, reorder: null, category: '', brand: '', status: null, bad: false, src: r };
    const err = (f: string, v: string, code: string, msg: string, fix: string) => { p.bad = true; add('error', r.n, f, v, code, msg, fix); };
    const text = (f: string, max: number): string => {
      const c = at(r, f); if (c === undefined) return '';
      const v = cellText(c);
      if (typeof c !== 'string' && c.k === 'f') { err(f, v, 'FORMULA', `${headerOf(f)} contains a formula.`, 'Copy the column and use Paste Special > Values, then upload again.'); return ''; }
      if (typeof c !== 'string' && c.k === 'e') { err(f, v, 'CELL_ERROR', `${headerOf(f)} contains the spreadsheet error ${v}.`, 'Correct the cell and upload again.'); return ''; }
      // oxlint-disable-next-line no-control-regex
      if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(v)) { err(f, JSON.stringify(v), 'UNSAFE_TEXT', `${headerOf(f)} contains hidden control characters.`, 'Retype the value.'); return ''; }
      const t = f === 'barcode' ? cleanBarcode(v) : cleanText(v);
      if (t.length > max) { err(f, `${t.slice(0, 40)}...`, 'TOO_LONG', `${headerOf(f)} is longer than ${max} characters.`, `Shorten it to ${max} characters.`); return ''; }
      return t;
    };
    const ident = (f: string, max: number): string => {
      const c = at(r, f); const t = text(f, max); if (!t) return '';
      if (/^\d(\.\d+)?E\+?\d+$/i.test(t) && (typeof c !== 'string' || /^\d\.\d+E\+\d+$/i.test(t))) { err(f, t, 'SCIENTIFIC', `${headerOf(f)} ${t} is in scientific notation, so its digits are lost.`, 'Go back to the source, format the column as Text and copy the full code again.'); return ''; }
      if (typeof c === 'object' && c.k === 'n') {
        if (t.replace(/\D/g, '').length > 15) { err(f, t, 'PRECISION_LOST', `${headerOf(f)} ${t} is stored as a number too long for a spreadsheet to keep exactly.`, 'Format the column as Text and copy the code again from the source.'); return ''; }
        add('warning', r.n, f, t, 'NUMERIC_CODE', `${headerOf(f)} ${t} is stored as a number. Any leading zeros are already gone.`, 'Check it against the label. Format the column as Text to keep zeros.');
      }
      return t;
    };
    const number = (f: string, scale: number, what: string): number | null => {
      const t = text(f, 40); if (!t) return null;
      const x = parseDecimal(t, scale, o.decimal);
      if (!x.ok) { err(f, t, 'NUMBER', `${headerOf(f)} "${t}" ${x.reason}.`, `Enter ${what}.`); return null; }
      if (x.value < 0) { err(f, t, 'NEGATIVE', `${headerOf(f)} cannot be negative.`, `Enter ${what}.`); return null; }
      return x.value;
    };
    p.productCode = ident('product_code', 64); p.sku = ident('sku', 80); p.barcode = ident('barcode', 80);
    if (o.idPrefix) {
      const fam = text('supplier_family', 100); const item = text('supplier_item', 100);
      if (!p.productCode) { if (fam) p.productCode = `${o.idPrefix}-${slugCode(fam)}`; else err('supplier_family', '', 'REQUIRED', 'the supplier family key is blank, so no product code can be made.', 'Fill in the supplier family key.'); }
      if (!p.sku) { if (item) p.sku = `${o.idPrefix}-${slugCode(item)}`; else err('supplier_item', '', 'REQUIRED', 'the supplier item ID is blank, so no SKU can be made.', 'Fill in the supplier item ID.'); }
    }
    // A known SKU already says which product it belongs to, so a plain price list needs no product codes.
    if (p.sku && !p.productCode && (o.mode === 'UPDATE' || o.mode === 'PRICES')) { const vid = state.skuIndex.get(normKey(p.sku)); p.productCode = vid ? state.get('products', state.get('variants', vid)!.productId)!.code : p.sku; }
    p.productName = text('product_name', 200); p.category = text('category', 80); p.brand = text('brand', 80);
    for (const f of optionFields) { const v = text(f, 80); if (v) p.options[f.slice(7)] = v; }
    p.price = number('price', dec, `an amount like 1590 or 1590.50`); p.cost = number('cost', dec, 'an amount like 950'); p.reorder = number('reorder_level', 0, 'a whole number of units');
    const open = at(r, 'opening_qty'); p.openingGiven = cellText(open).trim() !== '';
    const known = p.productCode ? state.productByCode.get(normKey(p.productCode)) : undefined;
    if (p.openingGiven) p.opening = number('opening_qty', known ? unitOf(state, state.get('products', known)!.unit).scale : 0, 'a whole number of units');
    const st = text('status', 20).toUpperCase();
    if (st) { if (st === 'ACTIVE' || st === 'INACTIVE') p.status = st; else err('status', st, 'STATUS', `status "${st}" is not supported.`, 'Use ACTIVE or INACTIVE, or leave it blank.'); }
    if (!p.productCode && !o.idPrefix) err('product_code', '', 'REQUIRED', 'product_code is blank.', 'Give every row of the family the same product code.');
    if (!p.sku && !o.idPrefix) err('sku', '', 'REQUIRED', 'sku is blank.', 'Give this item its own SKU.');
    parsed.push(p);
  }

  // Duplicates inside the file. SKUs and barcodes share one namespace because a scanner cannot tell them apart.
  const skuRow = new Map<string, Parsed>(); const tokenRow = new Map<string, { p: Parsed; kind: string }>();
  for (const p of parsed) if (p.sku) {
    const key = normKey(p.sku); const d = skuRow.get(key);
    if (d) { p.bad = true; add('error', p.n, 'sku', p.sku, 'DUPLICATE_SKU', `SKU ${p.sku} is already used on row ${d.n}.`, 'Give each item its own SKU, or remove the repeated row.'); } else { skuRow.set(key, p); tokenRow.set(key, { p, kind: 'SKU' }); }
  }
  for (const p of parsed) if (p.barcode) {
    const key = normKey(p.barcode); const d = tokenRow.get(key); const mine = state.skuIndex.get(normKey(p.sku)); const owner = state.tokenIndex.get(key);
    if (d && d.p !== p) { p.bad = true; add('error', p.n, 'barcode', p.barcode, 'DUPLICATE_BARCODE', `barcode ${p.barcode} already belongs to ${d.p.sku} on row ${d.p.n}.`, 'Supply a different barcode.'); }
    else if (owner && owner !== mine) { p.bad = true; add('error', p.n, 'barcode', p.barcode, 'BARCODE_TAKEN', `barcode ${p.barcode} already belongs to ${state.get('variants', owner)!.sku} in the catalog.`, 'Supply a different barcode.'); }
    else tokenRow.set(key, { p, kind: 'barcode' });
  }

  const families = new Map<string, Parsed[]>();
  for (const p of parsed) if (p.productCode) { const key = normKey(p.productCode); const f = families.get(key); if (f) f.push(p); else families.set(key, [p]); }
  const products: PlanProduct[] = []; const planRows = new Map<Parsed, PlanRow>(); const newCategories = new Map<string, string>(); const newBrands = new Map<string, string>();
  for (const [codeNorm, fam] of families) {
    await (fam.length > 1000 ? breathe() : undefined);
    const pid = state.productByCode.get(codeNorm) ?? null; const product = pid ? state.get('products', pid)! : null; const first = fam[0]!;
    const shared = (field: 'productName' | 'category' | 'brand', name: string) => {
      const src = fam.find((p) => p[field]); if (!src) return '';
      for (const p of fam) if (p[field] && p[field] !== src[field]) { p.bad = true; add('error', p.n, name, p[field], 'FAMILY_CONFLICT', `${name} "${p[field]}" differs from "${src[field]}" on row ${src.n} for the same product.`, `Use one ${name} for every row of ${first.productCode}.`); }
      return src[field];
    };
    const name = shared('productName', 'product_name'); const category = shared('category', 'category'); const brand = shared('brand', 'brand');
    const patch: PlanProduct['patch'] = {}; const siblings = pid ? (state.variantsByProduct.get(pid)?.length ?? 0) : 0;
    if (product) {
      if (name && name !== product.name) patch.name = name;
      if (category && normKey(category) !== (product.categoryId ? state.get('categories', product.categoryId)!.norm : '')) patch.category = category;
      if (brand && normKey(brand) !== (product.brandId ? state.get('brands', product.brandId)!.norm : '')) patch.brand = brand;
      if (Object.keys(patch).length) {
        const list = Object.keys(patch).join(', ');
        if (o.mode === 'CREATE' || o.mode === 'PRICES') { first.bad = true; add('error', first.n, patch.name ? 'product_name' : patch.category ? 'category' : 'brand', Object.values(patch).join(', '), 'SHARED_CHANGE', `${list} differs from what is saved for ${product.code}.`, `Leave it blank to keep the saved value, or use "Add new and update existing".`); }
        else add('warning', first.n, patch.name ? 'product_name' : patch.category ? 'category' : 'brand', Object.values(patch).join(', '), 'SHARED_CHANGE', `changing ${list} of ${product.code} affects all ${siblings} of its items.`, 'Confirm this is intended.');
      }
      if (!product.active) { for (const p of fam) if (!state.skuIndex.has(normKey(p.sku))) { p.bad = true; add('error', p.n, 'product_code', p.productCode, 'INACTIVE_PRODUCT', `${product.code} is archived.`, 'Reactivate the product before adding items to it.'); } }
    }
    for (const [v, norms, map, label] of [[category, state.categoryByNorm, newCategories, 'category'], [brand, state.brandByNorm, newBrands, 'brand']] as const) if (v && !norms.has(normKey(v)) && !map.has(normKey(v))) { map.set(normKey(v), v); add('warning', fam.find((p) => p[label])!.n, label, v, 'NEW_LABEL', `"${v}" is a new ${label} and will be created.`, 'Check the spelling against your existing list.'); }

    const isNew = (p: Parsed) => { const v = state.skuIndex.get(normKey(p.sku)); return !v; };
    const dims = product ? product.attributeIds.map((a) => state.get('attributes', a)!.key) : optionFields.map((f) => f.slice(7)).filter((key) => fam.some((p) => p.options[key]));
    if (!product && o.mode !== 'UPDATE' && o.mode !== 'PRICES' && !name) { first.bad = true; add('error', first.n, 'product_name', '', 'REQUIRED', `product_name is blank for the new product ${first.productCode}.`, 'Enter a name.'); }
    products.push({ code: product?.code ?? first.productCode, id: pid, name: name || product?.name || '', category, brand, dims, patch, siblings });

    const combos = new Map<string, Parsed>();
    for (const p of fam) {
      const vid = p.sku ? state.skuIndex.get(normKey(p.sku)) : undefined; const v = vid ? state.get('variants', vid)! : null; const err = (f: string, val: string, code: string, m: string, fix: string) => { p.bad = true; add('error', p.n, f, val, code, m, fix); };
      const row: PlanRow = { n: p.n, kind: 'ERROR', productCode: product?.code ?? p.productCode, productName: name || product?.name || '', sku: p.sku, barcode: p.barcode, options: p.options, variantId: vid ?? null, price: p.price, priceBefore: v?.priceMinor ?? null, cost: p.cost, costBefore: v?.costMinor ?? null, opening: p.opening ?? 0, reorder: p.reorder, active: p.status ? p.status === 'ACTIVE' : null, changes: [] };
      planRows.set(p, row);
      if (!p.sku) continue;
      if (v) {
        if (o.mode === 'CREATE') { err('sku', p.sku, 'SKU_EXISTS', `SKU ${p.sku} already exists. "Add new items" never changes existing ones.`, 'Remove the row, or choose "Add new and update existing".'); continue; }
        if (normKey(v.sku) !== normKey(p.sku)) { err('sku', p.sku, 'SKU_RETIRED', `SKU ${p.sku} was renamed to ${v.sku}.`, `Use ${v.sku}.`); continue; }
        const owner = state.get('products', v.productId)!;
        if (owner.codeNorm !== codeNorm) { err('product_code', p.productCode, 'WRONG_PARENT', `${p.sku} belongs to ${owner.code}, not ${p.productCode}.`, `Use product code ${owner.code}.`); continue; }
        if (p.openingGiven) err('opening_qty', cellText(at(p.src, 'opening_qty')), 'OPENING_ON_UPDATE', `opening_qty must be blank for the existing item ${p.sku}.`, 'Clear the cell. Use Stock > Counts or Adjustments to change stock.');
        for (const [key, label] of Object.entries(p.options)) {
          const aid = owner.attributeIds.find((a) => state.get('attributes', a)!.key === key); const cur = aid ? state.get('attributes', aid)!.values.find((x) => x.id === v.options[aid]) : undefined;
          if (!cur || cur.norm !== normKey(label)) err(`option:${key}`, label, 'OPTION_CHANGE', `${key} "${label}" does not match ${p.sku}, which is ${cur?.label ?? `not split by ${key}`}.`, 'Clear the cell, or change the family\'s options from the product page.');
        }
        const bal = state.get('balances', balanceId(v.id, o.locationId)); const pricesOnly = o.mode === 'PRICES';
        if (p.price !== null && p.price !== v.priceMinor) {
          row.changes.push('price');
          if (p.price === 0) add('warning', p.n, 'price', '0', 'ZERO_PRICE', `${p.sku} would sell for zero.`, 'Confirm this is intended.');
          else if (v.priceMinor && Math.abs(p.price - v.priceMinor) * 10_000 >= v.priceMinor * settings.catalog.largeChangeBps) add('warning', p.n, 'price', money(p.price), 'LARGE_CHANGE', `price of ${p.sku} moves from ${money(v.priceMinor)} to ${money(p.price)}.`, 'Check the amount.');
        } else if (p.price !== null && v.priceSource === 'INHERITED') row.changes.push('price source');
        if (p.cost !== null && p.cost !== v.costMinor) row.changes.push('cost');
        if (p.barcode && !v.barcodes.some((b) => b.code === p.barcode)) { row.changes.push('barcode'); if (v.barcodes.length) add('warning', p.n, 'barcode', p.barcode, 'LABEL_IMPACT', `${p.sku} gets a new main barcode. Its old label ${v.barcodes[0]!.code} keeps scanning.`, 'Reprint labels if you want them to match.'); }
        if (p.reorder !== null && p.reorder !== (bal?.reorderLevel ?? 0)) row.changes.push('reorder level');
        if (row.active !== null && row.active !== v.active) { row.changes.push('status'); if (!row.active) add('warning', p.n, 'status', 'INACTIVE', 'DEACTIVATE', `${p.sku} will no longer be sellable${bal?.sellable.q ? ` and still has ${bal.sellable.q} in stock` : ''}.`, 'Confirm this is intended.'); }
        const below = (p.price ?? v.priceMinor) < (p.cost ?? v.costMinor); if (below && (row.changes.includes('price') || row.changes.includes('cost'))) add('warning', p.n, 'price', money(p.price ?? v.priceMinor), 'BELOW_COST', `${p.sku} sells below its cost of ${money(p.cost ?? v.costMinor)}.`, 'Check price and cost.');
        if (pricesOnly) for (const c of row.changes) if (!['price', 'price source', 'cost'].includes(c)) err(c === 'barcode' ? 'barcode' : c === 'status' ? 'status' : 'reorder_level', '', 'NOT_A_PRICE', `"Update prices only" cannot change the ${c} of ${p.sku}.`, 'Clear the cell, or choose "Add new and update existing".');
        if (!p.bad) row.kind = row.changes.length ? 'UPDATE' : 'UNCHANGED';
        continue;
      }
      if (o.mode === 'UPDATE' || o.mode === 'PRICES') { err('sku', p.sku, 'SKU_UNKNOWN', `SKU ${p.sku} is not in the catalog.`, 'Check the SKU, or choose "Add new and update existing".'); continue; }
      const owner = state.tokenIndex.get(normKey(p.sku)); if (owner) err('sku', p.sku, 'SKU_TAKEN', `SKU ${p.sku} is already a barcode of ${state.get('variants', owner)!.sku}.`, 'Choose a different SKU.');
      if (p.price === null && !cellText(at(p.src, 'price'))) err('price', '', 'REQUIRED', `price is blank for the new item ${p.sku}.`, 'Enter a price. Use 0 only if it is really free.');
      if (p.cost === null && !cellText(at(p.src, 'cost'))) err('cost', '', 'REQUIRED', `cost is blank for the new item ${p.sku}.`, 'Enter the unit cost. It values the opening stock.');
      for (const key of dims) if (!p.options[key]) err(`option:${key}`, '', 'MISSING_OPTION', `${key} is blank, but ${product ? 'this product' : 'the other rows of this product'} ${product ? 'is' : 'are'} split by ${key}.`, `Enter the ${key} for ${p.sku}.`);
      for (const key of Object.keys(p.options)) if (!dims.includes(key)) err(`option:${key}`, p.options[key]!, 'EXTRA_OPTION', `${p.productCode} is not split by ${key}.`, 'Clear the cell, or add the option to the family from the product page first.');
      const tuple = comboKeyOf(Object.fromEntries(Object.entries(p.options).map(([a, b]) => [a, normKey(b)]))); const dup = combos.get(tuple);
      if (dup) err('sku', p.sku, 'DUPLICATE_COMBINATION', `${p.sku} has the same options as ${dup.sku} on row ${dup.n}.`, dims.length ? 'Change an option, or remove the repeated row.' : 'Items of one product need an option such as size or color to tell them apart.'); else combos.set(tuple, p);
      if (product && dims.every((d) => p.options[d])) {
        const ids: Record<string, string> = {}; for (const aid of product.attributeIds) { const a = state.get('attributes', aid)!; const val = findValue(a, p.options[a.key]!); if (val) ids[aid] = val.id; }
        const hit = Object.keys(ids).length === dims.length ? state.comboIndex.get(`${pid}|${comboKeyOf(ids)}`) : undefined;
        if (hit) err('sku', p.sku, 'COMBINATION_EXISTS', `${product.code} already has this combination as ${state.get('variants', hit)!.sku}.`, `Use SKU ${state.get('variants', hit)!.sku} to update it.`);
      }
      if (p.opening && product && product.tracking !== 'NONE') err('opening_qty', String(p.opening), 'TRACKED_OPENING', `${product.code} is ${product.tracking.toLowerCase()} tracked, so opening stock needs its ${product.tracking === 'SERIAL' ? 'serial numbers' : 'lot details'}.`, 'Leave it blank and receive the stock through Purchasing.');
      if (p.price === 0) add('warning', p.n, 'price', '0', 'ZERO_PRICE', `${p.sku} would sell for zero.`, 'Confirm this is intended.');
      else if (p.price !== null && p.cost !== null && p.price < p.cost) add('warning', p.n, 'price', money(p.price), 'BELOW_COST', `${p.sku} sells below its cost of ${money(p.cost)}.`, 'Check price and cost.');
      if (!p.bad && isNew(p)) { row.kind = 'NEW'; row.active = p.status !== 'INACTIVE'; }
    }
  }
  const list = parsed.map((p) => { const r = planRows.get(p) ?? { n: p.n, kind: 'ERROR' as const, productCode: p.productCode, productName: p.productName, sku: p.sku, barcode: p.barcode, options: p.options, variantId: null, price: p.price, priceBefore: null, cost: p.cost, costBefore: null, opening: p.opening ?? 0, reorder: p.reorder, active: null, changes: [] }; return p.bad ? { ...r, kind: 'ERROR' as const } : r; });
  issues.sort((a, b) => (a.severity === b.severity ? a.row - b.row : a.severity === 'error' ? -1 : 1));
  const fresh = list.filter((r) => r.kind === 'NEW'); const scale = (r: PlanRow) => { const id = state.productByCode.get(normKey(r.productCode)); return id ? unitOf(state, state.get('products', id)!.unit).scale : 0; };
  const errors = issues.filter((x) => x.severity === 'error').length;
  const counts = {
    rows: list.length, productsCreated: products.filter((p) => !p.id).length, productsUpdated: products.filter((p) => Object.keys(p.patch).length).length, variantsCreated: fresh.length, variantsUpdated: list.filter((r) => r.kind === 'UPDATE').length, unchanged: list.filter((r) => r.kind === 'UNCHANGED').length,
    openingUnits: fresh.reduce((a, r) => a + r.opening, 0), openingValueMinor: fresh.reduce((a, r) => a + extend(r.cost ?? 0, r.opening, scale(r)), 0), retailValueMinor: fresh.reduce((a, r) => a + mulDiv(r.price ?? 0, r.opening, 10 ** scale(r)), 0), warnings: issues.length - errors, errors,
  };
  const normDigest = normalizedDigest(rows, o);
  const planDigest = createHash('sha256').update(JSON.stringify([list, products, issues.filter((x) => x.severity === 'warning' && x.code !== 'DEACTIVATE').map((x) => [x.row, x.code])])).digest('hex');
  return { issues, rows: list, products, newCategories: [...newCategories.values()], newBrands: [...newBrands.values()], planDigest, normDigest, priorImportId: state.importByNorm.get(normDigest) ?? null, counts };
}

/** Turn a clean plan into one transaction: catalog changes, opening movements, the batch record and what is needed to undo it. */
export async function applyImport(tx: Tx, plan: ImportPlan, o: ImportOptions, meta: { filename: string; fileDigest: string }): Promise<Rec<'imports'>> {
  if (plan.counts.errors) throw conflict('IMPORT_HAS_ERRORS', 'Fix the errors before importing.');
  const id = newId('imp'); const docNo = meta.filename.slice(0, 80); const undo: Rec<'importUndo'> = { id, products: [], variants: [] };
  const rowsBy = new Map<string, PlanRow[]>(); for (const r of plan.rows) { const k = normKey(r.productCode); const a = rowsBy.get(k); if (a) a.push(r); else rowsBy.set(k, [r]); }
  const labelOf = (key: string) => o.headers[o.mapping.indexOf(`option:${key}`)]?.replace(/^option\s*:\s*/i, '') ?? key;
  for (const p of plan.products) {
    const rows = rowsBy.get(normKey(p.code)) ?? []; let productId = p.id;
    if (!productId) {
      const first = rows[0]!;
      productId = createProduct(tx, { code: p.code, name: p.name, category: p.category, brand: p.brand, attributes: p.dims.map((d) => ({ key: d, label: labelOf(d).replace(/_/g, ' ') })), basePriceMinor: first.price ?? 0, baseCostMinor: first.cost ?? 0 }).id;
      undo.products.push({ id: productId, created: true, afterVersion: 0, before: null });
    } else if (Object.keys(p.patch).length) {
      const before = tx.get('products', productId)!; patchProduct(tx, productId, p.patch);
      undo.products.push({ id: productId, created: false, afterVersion: 0, before: { name: before.name, categoryId: before.categoryId, brandId: before.brandId } });
    }
    for (const r of rows) {
      if (turnOver()) await breathe();
      if (r.kind === 'NEW') {
        const v = addVariant(tx, tx.get('products', productId)!, { sku: r.sku, barcodes: r.barcode ? [{ code: r.barcode }] : [], options: r.options, priceMinor: r.price, costMinor: r.cost, openingQty: r.opening, reorderLevel: r.reorder ?? 0, active: r.active ?? true }, { locationId: o.locationId, docType: 'IMPORT', docId: id, docNo, reason: `Import row ${r.n}` });
        undo.variants.push({ id: v.id, created: true, afterVersion: v.version, stockVersion: tx.get('balances', balanceId(v.id, o.locationId))!.stockVersion, openingQty: r.opening, before: null });
      } else if (r.kind === 'UPDATE') {
        const v = tx.get('variants', r.variantId!)!; const bal = tx.get('balances', balanceId(v.id, o.locationId));
        const price = r.changes.includes('price') || r.changes.includes('price source');
        const next = patchVariant(tx, v.id, {
          ...(price ? { priceMinor: r.price } : {}), ...(r.changes.includes('cost') ? { costMinor: r.cost! } : {}), ...(r.changes.includes('status') ? { active: r.active! } : {}),
          ...(r.changes.includes('barcode') ? { barcodes: [{ code: r.barcode, type: 'INTERNAL' as const }, ...v.barcodes] } : {}), ...(r.changes.includes('reorder level') ? { reorderLevel: r.reorder!, locationId: o.locationId } : {}),
        });
        undo.variants.push({ id: v.id, created: false, afterVersion: next.version, stockVersion: 0, openingQty: 0, before: { priceMinor: v.priceMinor, priceSource: v.priceSource, costMinor: v.costMinor, active: v.active, barcodes: v.barcodes, reorderLevel: bal?.reorderLevel ?? 0 } });
      }
    }
  }
  for (const u of undo.products) u.afterVersion = tx.get('products', u.id)!.version;
  const { retailValueMinor: _r, errors: _e, ...counts } = plan.counts;
  const batch = tx.put('imports', { id, filename: meta.filename, fileDigest: meta.fileDigest, normDigest: plan.normDigest, mode: o.mode, locationId: o.locationId, mapping: Object.fromEntries(o.headers.map((h, i) => [h || `column ${i + 1}`, o.mapping[i] ?? 'ignore'])), sheet: o.sheet, counts, status: 'COMMITTED', undoneAt: null, ...tx.posted() });
  tx.put('importUndo', undo);
  tx.audit('import.commit', id, meta.filename, { mode: o.mode, ...counts });
  return batch;
}

export interface UndoCheck { conflicts: { label: string; reason: string }[]; restore: number; archive: number; openingUnits: number }
/** An import can be undone only while nothing it touched has moved on. */
export function checkUndo(state: State, id: string): UndoCheck {
  const u = state.get('importUndo', id); const b = state.get('imports', id); const out: UndoCheck = { conflicts: [], restore: 0, archive: 0, openingUnits: 0 };
  if (!u || !b) return { ...out, conflicts: [{ label: id, reason: 'This import has no undo record.' }] };
  if (b.status === 'UNDONE') return { ...out, conflicts: [{ label: b.filename, reason: 'This import was already undone.' }] };
  for (const p of u.products) { const r = state.get('products', p.id)!; if (r.version !== p.afterVersion) out.conflicts.push({ label: r.code, reason: 'Product was edited after the import.' }); }
  for (const x of u.variants) {
    const v = state.get('variants', x.id)!; const bal = state.get('balances', balanceId(x.id, b.locationId));
    if (v.version !== x.afterVersion) out.conflicts.push({ label: v.sku, reason: 'Item was edited after the import.' });
    else if (x.created && (bal?.stockVersion ?? 0) !== x.stockVersion) out.conflicts.push({ label: v.sku, reason: 'Item was sold, received or adjusted after the import.' });
    else if (x.created && [...state.tables.locations.keys()].some((l) => l !== b.locationId && state.get('balances', balanceId(x.id, l))?.stockVersion)) out.conflicts.push({ label: v.sku, reason: 'Item has stock history at another location.' });
    if (x.created) { out.archive++; out.openingUnits += x.openingQty; } else out.restore++;
  }
  return out;
}
export function undoImport(tx: Tx, id: string): Rec<'imports'> {
  const c = checkUndo(tx.state, id); if (c.conflicts.length) throw conflict('UNDO_CONFLICT', `${c.conflicts.length} item${c.conflicts.length === 1 ? ' has' : 's have'} changed since this import. Correct them individually.`, c);
  const u = tx.get('importUndo', id)!; const b = tx.get('imports', id)!;
  for (const x of u.variants) {
    const v = tx.get('variants', x.id)!;
    if (x.created) { if (x.openingQty) postStock(tx, { variantId: x.id, locationId: b.locationId, qty: -x.openingQty, type: 'IMPORT_UNDO', docType: 'IMPORT', docId: id, docNo: b.filename.slice(0, 80), reason: 'Import undone' }); tx.update('variants', v, { active: false }); }
    else {
      const { reorderLevel, ...before } = x.before as { reorderLevel: number; barcodes: { code: string }[] }; const added = v.barcodes.filter((y) => !before.barcodes.some((z) => z.code === y.code)).map((y) => `B:${y.code}`);
      tx.update('variants', v, { ...before, retired: [...v.retired, ...added] } as never);
      const bal = tx.get('balances', balanceId(x.id, b.locationId)); if (bal && bal.reorderLevel !== reorderLevel) tx.put('balances', { ...bal, reorderLevel, version: bal.version + 1, updatedAt: tx.stamp.at });
    }
  }
  for (const p of u.products) tx.update('products', tx.get('products', p.id)!, p.created ? { active: false } : (p.before as object));
  tx.audit('import.undo', id, b.filename, { archived: c.archive, restored: c.restore });
  return tx.put('imports', { ...b, status: 'UNDONE', undoneAt: tx.stamp.at });
}
