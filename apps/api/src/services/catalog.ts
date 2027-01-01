import { normKey, cleanBarcode, toneOf, type AdminProductRow, type AdminVariantRow, type CatalogCard, type PickerState, type VariantBrief, type VariantRec } from '@pos/contracts';
import { availableOf, hasWord, optionText, optionsOf, sortedValues, spreadWords, stockLevel, unitOf, type State } from '@pos/domain';

export const tokensOf = (q: string) => q.toLowerCase().normalize('NFKC').split(/\s+/).filter(Boolean).slice(0, 10);
const productText = (s: State, id: string) => { const p = s.get('products', id)!; return spreadWords(`${p.code} ${p.name} ${p.group ?? ''} ${p.brandId ? s.get('brands', p.brandId)!.name : ''} ${p.categoryId ? s.get('categories', p.categoryId)!.name : ''}`); };
/** For products that do not match by their own name: their items that match every token. */
function itemsMatching(s: State, tokens: string[], pids: Set<string>): Map<string, string[]> {
  const out = new Map<string, string[]>(); if (!pids.size) return out; let each = 0; for (const p of pids) each += s.variantsByProduct.get(p)?.length ?? 0;
  const add = (pid: string, vid: string) => { const l = out.get(pid); if (l) l.push(vid); else out.set(pid, [vid]); }; const found = s.findItems(tokens, each);
  if (found) { for (const vid of found) { const pid = s.get('variants', vid)!.productId; if (pids.has(pid)) add(pid, vid); } return out; }
  for (const pid of pids) for (const vid of s.variantsByProduct.get(pid) ?? []) { const h = s.haystack(vid); if (tokens.every((t) => hasWord(h, t))) add(pid, vid); }
  return out;
}

/** Exact lookup of a scanned or typed code. Barcodes are compared exactly; SKUs ignore case. Never a fuzzy match. */
export function resolveCode(s: State, raw: string): VariantRec | null {
  const { prefix, suffix } = s.settings!.scanner; let code = cleanBarcode(raw);
  if (prefix && code.startsWith(prefix)) code = code.slice(prefix.length); if (suffix && code.endsWith(suffix)) code = code.slice(0, -suffix.length);
  const id = s.barcodeIndex.get(code) ?? s.skuIndex.get(normKey(code)); return id ? s.get('variants', id)! : null;
}
export function brief(s: State, vid: string, loc: string): VariantBrief {
  const v = s.get('variants', vid)!; const p = s.get('products', v.productId)!; const o = optionsOf(s, vid); const u = unitOf(s, p.unit);
  return { id: vid, productId: p.id, productName: p.name, sku: v.sku, barcode: v.barcodes[0]?.code ?? null, optionText: optionText(o), options: Object.fromEntries(o.map((x) => [x.key, x.value])), priceMinor: v.priceMinor, available: availableOf(s, vid, loc), active: v.active && p.active && !p.draft, imageId: p.imageIds[0] ?? null, unit: p.unit, scale: u.scale, step: u.step, tracking: p.tracking, bundle: v.components.length > 0, boxQty: p.boxQty ?? null };
}
export function searchCatalog(s: State, i: { q: string; loc: string; categoryId?: string; group?: string; favorites?: boolean; page: number; pageSize: number }): { items: CatalogCard[]; total: number; page: number; pageSize: number } {
  const tokens = tokensOf(i.q); const exact = i.q.trim() ? resolveCode(s, i.q) : null; const hits: Hit[] = []; const place = new Map<string, number>(); const inside = i.group === undefined ? null : normKey(i.group);
  const codeHit = i.q.trim() ? s.productByCode.get(normKey(i.q)) : undefined; const rankOf = (p: { id: string; name: string }) => (codeHit === p.id ? 1 : tokens.length && p.name.toLowerCase().startsWith(tokens[0]!) ? 2 : 3); const rest = new Set<string>();
  for (const p of s.all('products')) {
    place.set(p.id, place.size); if (!p.active || p.draft || (inside !== null && normKey(p.group ?? '') !== inside) || (i.categoryId && p.categoryId !== i.categoryId) || (i.favorites && !p.favorite)) continue;
    if (exact?.productId === p.id && exact.active) { hits.push({ id: p.id, rank: 0, matched: [exact.id] }); continue; }
    const h = tokens.length ? productText(s, p.id) : ''; if (tokens.every((t) => hasWord(h, t))) hits.push({ id: p.id, rank: rankOf(p), matched: null }); else rest.add(p.id);
  }
  for (const [pid, vids] of itemsMatching(s, tokens, rest)) { const matched = vids.filter((v) => s.get('variants', v)!.active); if (matched.length) hits.push({ id: pid, rank: rankOf(s.get('products', pid)!), matched }); }
  const nameOf = (id: string) => s.get('products', id)!;
  hits.sort((a, b) => a.rank - b.rank || Number(nameOf(b.id).favorite) - Number(nameOf(a.id).favorite) || byName.compare(nameOf(a.id).name, nameOf(b.id).name) || a.id.localeCompare(b.id));
  const card = (h: Hit): CatalogCard => {
    const p = nameOf(h.id); const st = s.productStats(h.id, i.loc); const only = h.matched?.length === 1 ? h.matched[0]! : st.active === 1 ? s.variantsByProduct.get(h.id)!.find((v) => s.get('variants', v)!.active)! : null;
    return { productId: p.id, code: p.code, name: p.name, category: p.categoryId ? s.get('categories', p.categoryId)!.name : '', brand: p.brandId ? s.get('brands', p.brandId)!.name : '', imageId: p.imageIds[0] ?? null, minPrice: st.minPrice, maxPrice: st.maxPrice, stock: st.stock, variants: st.active, matched: h.matched?.length ?? st.active, only: only ? brief(s, only, i.loc) : null, unit: p.unit, favorite: p.favorite, tone: toneOf(p.tone, place.get(p.id)!), group: null };
  };
  const tiles = tokens.length || inside !== null ? hits.map((h) => [h]) : folded(s, hits);
  const items = tiles.slice((i.page - 1) * i.pageSize, i.page * i.pageSize).map((t): CatalogCard => {
    const first = card(t[0]!); if (t.length === 1) return first; const all = [first, ...t.slice(1).map(card)]; const prices = all.flatMap((c) => [c.minPrice, c.maxPrice]).filter((x) => x !== null); const name = nameOf(first.productId).group!; const sum = (f: (c: CatalogCard) => number) => all.reduce((n, c) => n + f(c), 0);
    return { ...first, productId: `group:${normKey(name)}`, code: '', name, brand: '', imageId: all.find((c) => c.imageId)?.imageId ?? null, minPrice: prices.length ? Math.min(...prices) : null, maxPrice: prices.length ? Math.max(...prices) : null, stock: sum((c) => Math.max(0, c.stock)), variants: sum((c) => c.variants), matched: sum((c) => c.matched), only: null, favorite: all.some((c) => c.favorite), group: { products: all.length, names: all.map((c) => c.name) } };
  });
  return { items, total: tiles.length, page: i.page, pageSize: i.pageSize };
}
interface Hit { id: string; rank: number; matched: string[] | null }
const byName = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
/** Products of one group become one card, listed under the name of the group. When a group is all there is, its products are shown at once. */
function folded(s: State, hits: Hit[]): Hit[][] {
  const groups = new Map<string, Hit[]>(); const tiles: Hit[][] = []; const rec = (h: Hit) => s.get('products', h.id)!;
  for (const h of hits) { const k = normKey(rec(h).group ?? ''); const t = k ? groups.get(k) : undefined; if (t) { t.push(h); continue; } const n = [h]; if (k) groups.set(k, n); tiles.push(n); }
  if (!groups.size || tiles.length === hits.length) return tiles; if (tiles.length === 1) return hits.map((h) => [h]);
  const label = (t: Hit[]) => (t.length > 1 ? rec(t[0]!).group! : rec(t[0]!).name); const star = (t: Hit[]) => Number(t.some((h) => rec(h).favorite));
  return tiles.sort((a, b) => star(b) - star(a) || byName.compare(label(a), label(b)) || a[0]!.id.localeCompare(b[0]!.id));
}

/** Counts for every option value given the other choices, computed in one pass over the family. */
export function picker(s: State, productId: string, loc: string, sel: Record<string, string>, q: string, limit: number): PickerState {
  const p = s.get('products', productId)!; const attrs = p.attributeIds.map((a) => s.get('attributes', a)!); const counts = new Map<string, { n: number; stock: number }>(); const wanted = attrs.map((a) => sel[a.id] ?? null); const tokens = tokensOf(q); const found: { id: string; q: number }[] = [];
  for (const vid of s.variantsByProduct.get(productId) ?? []) {
    const v = s.get('variants', vid)!; if (!v.active) continue; let miss = -1; let misses = 0;
    for (let k = 0; k < attrs.length; k++) if (wanted[k] && v.options[attrs[k]!.id] !== wanted[k]) { miss = k; if (++misses > 1) break; }
    if (misses > 1) continue; if (tokens.length) { const t = s.haystack(vid); if (!tokens.every((x) => hasWord(t, x))) continue; }
    const av = availableOf(s, vid, loc); if (!misses) found.push({ id: vid, q: av });
    for (let k = 0; k < attrs.length; k++) { if (misses && k !== miss) continue; const val = v.options[attrs[k]!.id]!; const c = counts.get(val) ?? { n: 0, stock: 0 }; c.n++; if (av > 0) c.stock++; counts.set(val, c); }
  }
  // Items that can be sold come first; ties keep catalog order.
  const rank = found.map((f, i) => ({ ...f, i })).sort((a, b) => Number(b.q > 0) - Number(a.q > 0) || a.i - b.i);
  return { product: { id: p.id, code: p.code, name: p.name, imageId: p.imageIds[0] ?? null }, matches: found.length, variants: rank.slice(0, limit).map((f) => brief(s, f.id, loc)), options: attrs.map((a) => ({ attributeId: a.id, key: a.key, label: a.label, values: sortedValues(a).filter((v) => s.optionIndex(productId).has(v.id)).map((v) => ({ id: v.id, label: v.label, swatch: v.swatch, count: counts.get(v.id)?.n ?? 0, inStock: counts.get(v.id)?.stock ?? 0 })) })) };
}

/* ---------- Admin ---------- */
export interface ProductFilter { q?: string; status?: 'active' | 'archived' | 'draft' | 'all'; categoryId?: string; brandId?: string; stock?: 'all' | 'low' | 'out' | 'in'; sort?: string; dir?: 'asc' | 'desc' }
export function adminProducts(s: State, f: ProductFilter, loc: string): AdminProductRow[] {
  const tokens = tokensOf(f.q ?? ''); const exact = f.q?.trim() ? resolveCode(s, f.q)?.productId : undefined; const out: AdminProductRow[] = [];
  let match: Set<string> | null = null; if (tokens.length) { match = new Set(exact ? [exact] : []); const rest = new Set<string>(); for (const p of s.all('products')) { const h = productText(s, p.id); if (tokens.every((t) => hasWord(h, t))) match.add(p.id); else rest.add(p.id); } for (const pid of itemsMatching(s, tokens, rest).keys()) match.add(pid); }
  let place = -1;
  for (const p of s.all('products')) {
    place++; const status = f.status ?? 'active'; if (status === 'active' ? !p.active || p.draft : status === 'archived' ? p.active : status === 'draft' ? !p.draft : false) continue;
    if ((f.categoryId && p.categoryId !== f.categoryId) || (f.brandId && p.brandId !== f.brandId)) continue;
    if (match && !match.has(p.id)) continue;
    const st = s.productStats(p.id, loc); if (f.stock === 'low' && !st.low) continue; if (f.stock === 'out' && !st.soldOut) continue; if (f.stock === 'in' && st.stock <= 0) continue;
    out.push({ id: p.id, code: p.code, name: p.name, category: p.categoryId ? s.get('categories', p.categoryId)!.name : '', brand: p.brandId ? s.get('brands', p.brandId)!.name : '', imageId: p.imageIds[0] ?? null, active: p.active, draft: p.draft, variants: st.variants, activeVariants: st.active, minPrice: st.minPrice, maxPrice: st.maxPrice, stock: st.stock, low: st.low, version: p.version, favorite: p.favorite, tone: toneOf(p.tone, place), group: p.group ?? '', unit: p.unit, scale: unitOf(s, p.unit).scale });
  }
  return sortRows(out, f.sort ?? 'name', f.dir ?? 'asc');
}
export function sortRows<T extends { id: string }>(rows: T[], key: string, dir: 'asc' | 'desc'): T[] {
  const m = dir === 'asc' ? 1 : -1; const v = (r: T) => (r as Record<string, unknown>)[key] ?? '';
  return rows.sort((a, b) => { const x = v(a); const y = v(b); return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'en', { numeric: true })) * m || a.id.localeCompare(b.id); });
}
export interface VariantFilter { q?: string; productId?: string; options?: Record<string, string[]>; status?: 'active' | 'archived' | 'all'; stock?: 'all' | 'in' | 'low' | 'out'; minPrice?: number; maxPrice?: number; categoryId?: string; brandId?: string; sort?: string; dir?: 'asc' | 'desc' }
export function filterVariants(s: State, f: VariantFilter, loc: string): string[] {
  const tokens = tokensOf(f.q ?? ''); const exact = f.q?.trim() ? resolveCode(s, f.q)?.id : undefined; const opts = Object.entries(f.options ?? {}).filter(([, v]) => v.length).map(([a, v]) => [a, new Set(v)] as const); const out: string[] = [];
  const family = f.productId ? (s.variantsByProduct.get(f.productId) ?? []) : null; let source: Iterable<string> = family ?? s.tables.variants.keys(); let checked = !tokens.length;
  if (tokens.length) { const found = s.findItems(tokens, family?.length ?? s.tables.variants.size); if (found) { source = exact && !found.includes(exact) ? [exact, ...found] : found; checked = true; } }
  else if (!family && (f.stock === 'low' || f.stock === 'out')) source = [...s.tables.products.keys()].flatMap((p) => { const st = s.productStats(p, loc); return f.stock === 'low' ? st.lowIds : st.outIds; });
  for (const id of source) {
    const v = s.get('variants', id)!; if (f.productId && v.productId !== f.productId) continue; const status = f.status ?? 'all'; if (status === 'active' ? !v.active || !s.get('products', v.productId)!.active : status === 'archived' ? v.active && s.get('products', v.productId)!.active : false) continue;
    if (f.minPrice !== undefined && v.priceMinor < f.minPrice) continue; if (f.maxPrice !== undefined && v.priceMinor > f.maxPrice) continue;
    if (opts.some(([a, set]) => !set.has(v.options[a] ?? ''))) continue;
    if (f.categoryId || f.brandId) { const p = s.get('products', v.productId)!; if ((f.categoryId && p.categoryId !== f.categoryId) || (f.brandId && p.brandId !== f.brandId)) continue; }
    if (f.stock && f.stock !== 'all') { const { q, low } = stockLevel(s, id, loc); if (f.stock === 'in' ? q <= 0 : f.stock === 'out' ? q > 0 : !low) continue; if (f.stock !== 'in' && !f.productId && s.get('products', v.productId)!.draft) continue; }
    if (!checked && exact !== id) { const t = s.haystack(id); if (!tokens.every((x) => hasWord(t, x))) continue; }
    out.push(id);
  }
  if (f.sort && f.sort !== 'default') {
    const key = (id: string): string | number => { const v = s.get('variants', id)!; const b = s.balance(id, loc); switch (f.sort) { case 'price': return v.priceMinor; case 'cost': return v.costMinor; case 'stock': return b?.sellable.q ?? 0; case 'reorder': return b?.reorderLevel ?? 0; case 'product': return s.get('products', v.productId)!.name; default: return v.sku; } };
    const m = f.dir === 'desc' ? -1 : 1; const keyed = out.map((id) => ({ id, k: key(id) })); const coll = new Intl.Collator('en', { numeric: true });
    keyed.sort((a, b) => (typeof a.k === 'number' ? a.k - (b.k as number) : coll.compare(a.k, String(b.k))) * m || (a.id < b.id ? -1 : 1)); return keyed.map((x) => x.id);
  }
  return out;
}
export function adminVariant(s: State, id: string, loc: string): AdminVariantRow {
  const v = s.get('variants', id)!; const p = s.get('products', v.productId)!; const b = s.balance(id, loc); const o = optionsOf(s, id);
  return { id, productId: p.id, productCode: p.code, productName: p.name, sku: v.sku, barcodes: v.barcodes, options: Object.fromEntries(o.map((x) => [x.key, x.value])), optionText: optionText(o), priceMinor: v.priceMinor, priceSource: v.priceSource, costMinor: v.costMinor, stock: v.components.length ? availableOf(s, id, loc) : (b?.sellable.q ?? 0), damaged: b?.damaged.q ?? 0, quarantine: b?.quarantine.q ?? 0, stockValueMinor: b?.sellable.v ?? 0, stockVersion: b?.stockVersion ?? 0, reorderLevel: b?.reorderLevel ?? 0, targetLevel: b?.targetLevel ?? 0, active: v.active, version: v.version, unit: p.unit, scale: unitOf(s, p.unit).scale, boxQty: p.boxQty ?? null, tracking: p.tracking, imageId: p.imageIds[0] ?? null, bundle: v.components.length > 0, listPrices: v.listPrices, tiers: v.tiers, components: v.components.map((c) => ({ ...c, sku: s.get('variants', c.variantId)?.sku ?? '' })), supplierRefs: v.supplierRefs };
}
export const pageOf = <T>(items: T[], page: number, pageSize: number) => ({ items: items.slice((page - 1) * pageSize, page * pageSize), total: items.length, page, pageSize });
