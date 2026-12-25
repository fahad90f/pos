import { comboKeyOf, conflict, invalid, normKey, type GeneratedRow, type ProductRec } from '@pos/contracts';
import { addVariant, attrKey, computedPrice, ensureAttribute, ensureValue, renderSku } from './catalog.ts';
import type { Tx } from './tx.ts';

export const GENERATION_LIMIT = 50_000;
export const breathe = () => new Promise<void>((r) => setImmediate(r));

export interface GenerationSpec {
  productId: string; options: { key: string; label?: string; values: string[] }[]; exclusions: Record<string, string[]>[];
  priceMinor?: number | null; costMinor?: number | null; surcharges?: Record<string, Record<string, number>>; reorderLevel?: number;
}
export const theoreticalCount = (o: { values: string[] }[]) => o.reduce((n, x) => n * BigInt(new Set(x.values.map(normKey).filter(Boolean)).size), 1n);

/** Work out every combination without writing anything. Runs in slices so tills stay responsive. */
export async function previewGeneration(tx: Tx, spec: GenerationSpec): Promise<{ rows: GeneratedRow[]; keys: string[]; labels: string[]; product: ProductRec }> {
  let product = tx.must('products', spec.productId, 'Product');
  const count = theoreticalCount(spec.options);
  if (count > BigInt(GENERATION_LIMIT)) throw conflict('GENERATION_TOO_LARGE', `This would make ${count.toLocaleString('en-US')} combinations. The limit is ${GENERATION_LIMIT.toLocaleString('en-US')} per run: choose fewer values and run it in parts.`, { count: String(count) });
  if (count === 0n) throw invalid('options', 'Every option needs at least one value.');
  const attrs = spec.options.map((o) => ensureAttribute(tx, o.key, o.label)); const ids = attrs.map((a) => a.id);
  if (new Set(ids).size !== ids.length) throw invalid('options', 'The same option is listed twice.');
  const populated = (tx.state.variantsByProduct.get(product.id) ?? []).length > 0;
  if (populated && (ids.length !== product.attributeIds.length || ids.some((x) => !product.attributeIds.includes(x)))) throw conflict('DIMENSIONS_DIFFER', `${product.code} is already built from ${product.attributeIds.map((a) => tx.get('attributes', a)!.label).join(', ')}. Use those same options, or change the family's options first.`);
  const values = spec.options.map((o, k) => [...new Set(o.values.filter((v) => v.trim()).map((v) => ensureValue(tx, ids[k]!, v)))]);
  const surcharges = { ...product.surcharges };
  for (const [key, map] of Object.entries(spec.surcharges ?? {})) { const k = attrs.findIndex((a) => a.key === attrKey(key)); if (k >= 0) for (const [label, amount] of Object.entries(map)) surcharges[ensureValue(tx, ids[k]!, label)] = amount; }
  product = tx.update('products', product, { attributeIds: populated ? product.attributeIds : ids, surcharges, basePriceMinor: spec.priceMinor ?? product.basePriceMinor, baseCostMinor: spec.costMinor ?? product.baseCostMinor });
  const rules = spec.exclusions.map((r) => Object.entries(r).filter(([, v]) => v.length).map(([key, labels]) => {
    const k = attrs.findIndex((a) => a.key === attrKey(key)); if (k < 0) throw invalid('exclusions', `Exclusion uses unknown option ${key}.`);
    const a = tx.get('attributes', ids[k]!)!; const wanted = new Set(labels.map(normKey)); return { id: ids[k]!, set: new Set(a.values.filter((v) => wanted.has(v.norm)).map((v) => v.id)) };
  })).filter((r) => r.length);
  const label = new Map(ids.flatMap((id) => tx.get('attributes', id)!.values.map((v) => [v.id, v.label] as const)));
  const pattern = tx.state.settings!.catalog.skuPattern; const rows: GeneratedRow[] = []; const taken = new Set<string>(); const total = Number(count); const idx = ids.map(() => 0);
  let seq = tx.get('counters', 'skuSeq')?.value ?? 0;
  for (let i = 0; i < total; i++) {
    if (i % 2000 === 1999) await breathe();
    const options = Object.fromEntries(ids.map((id, k) => [id, values[k]![idx[k]!]!])); const comboKey = comboKeyOf(options);
    const existing = tx.comboOwner(product.id, comboKey); const excluded = rules.some((r) => r.every((c) => c.set.has(options[c.id]!)));
    let sku = ''; let note = '';
    if (existing) sku = tx.get('variants', existing)!.sku;
    else if (!excluded) {
      sku = renderSku(tx, pattern, product, options, ++seq);
      if (taken.has(normKey(sku)) || tx.tokenOwner(normKey(sku))) { sku = `${sku}-${String(seq).padStart(4, '0')}`; note = 'SKU numbered to stay unique'; }
      taken.add(normKey(sku));
    }
    const extra = Object.values(options).some((v) => surcharges[v]);
    rows.push({ i, options, labels: ids.map((id) => label.get(options[id]!)!), comboKey, status: existing ? 'EXISTING' : excluded ? 'EXCLUDED' : 'NEW', sku, priceMinor: existing ? tx.get('variants', existing)!.priceMinor : computedPrice(product, options), priceFrom: existing ? 'Unchanged' : extra ? 'Base plus surcharges' : 'Base price', note });
    for (let k = ids.length - 1; k >= 0; k--) { if (++idx[k]! < values[k]!.length) break; idx[k] = 0; }
  }
  tx.put('counters', { id: 'skuSeq', value: seq });
  return { rows, keys: attrs.map((a) => a.key), labels: attrs.map((a) => a.label), product };
}

/** Create the previewed items. Must run on the same kind of transaction so option IDs are resolved again by label. */
export async function commitGeneration(tx: Tx, spec: GenerationSpec, preview: { rows: GeneratedRow[]; keys: string[] }, skip: Set<number>, locationId: string) {
  const again = await previewGeneration(tx, spec); let created = 0;
  for (const r of again.rows) {
    if (r.i % 1000 === 999) await breathe();
    const shown = preview.rows[r.i];
    if (!shown || shown.sku !== r.sku || shown.status !== r.status || shown.priceMinor !== r.priceMinor) throw conflict('PREVIEW_STALE', 'The catalog changed since this preview. Preview again to continue.');
    if (r.status !== 'NEW' || skip.has(r.i)) continue;
    addVariant(tx, again.product, { sku: r.sku, options: Object.fromEntries(again.keys.map((k, n) => [k, r.labels[n]!])), priceMinor: null, reorderLevel: spec.reorderLevel ?? 0 }, { locationId, docType: 'GENERATE', docId: spec.productId, docNo: again.product.code, reason: '' });
    created++;
  }
  tx.audit('variants.generate', spec.productId, again.product.code, { created, skipped: skip.size });
  return { created };
}
