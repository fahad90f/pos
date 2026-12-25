import fs from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Server, uid, type Client } from '../support/server.ts';
import { loadTestRows } from '../../apps/api/src/services/examples.ts';

describe('Catalog and generator (A02, A03, A04)', () => {
  const s = new Server(); let a: Client; beforeAll(async () => { await s.start(); a = await s.setup(); await a.import('b.xlsx', fs.readFileSync('templates/POS-Product-Import.xlsx'), { sheet: 'Examples' }); }); afterAll(() => s.destroy());

  it('A02 creates an item with no options and one with six, and finds both after a restart', async () => {
    await a.ok(a.post('/products', { code: 'BAG-1', name: 'Paper Bag', variants: [{ sku: 'BAG-1-STD', barcodes: [{ code: '00090001' }], priceMinor: 2000, costMinor: 500, openingQty: 40 }] }, uid()));
    const options = { color: 'Graphite', size: '14 inch', material: 'Aluminium', capacity: '512 GB', finish: 'Matte', region: 'Global' }; await a.ok(a.post('/products', { code: 'LAP-1', name: 'Laptop', attributes: Object.keys(options).map((key) => ({ key })), variants: [{ sku: 'LAP-512', barcodes: [{ code: '00090002' }], options, priceMinor: 18_900_000, costMinor: 15_000_000, openingQty: 3 }] }, uid()));
    await s.restart(); a = await s.admin(); expect(await a.scan('00090001')).toMatchObject({ optionText: '', available: 40 }); expect((await a.scan('00090002')).options).toEqual(options); expect((await a.ok(a.get('/catalog/search?q=laptop%20512%20matte'))).items[0].only.sku).toBe('LAP-512');
  });
  it('A03 tells an unavailable combination from a sold-out one and sells neither', async () => {
    const m = await a.scan('TEE-NVY-M'); const st = await a.ok(a.get(`/products/${m.productId}/options`)); const val = (k: string, l: string) => { const o = st.options.find((x: any) => x.key === k); return `${o.attributeId}:${o.values.find((v: any) => v.label === l).id}`; }; const pick = async (size: string) => a.ok(a.get(`/products/${m.productId}/options?sel=${val('color', 'Navy')},${val('size', size)}`));
    const large = await pick('L'); expect(large.matches).toBe(0); const xl = await pick('XL'); expect(xl.matches).toBe(1); expect(xl.variants[0]).toMatchObject({ sku: 'TEE-NVY-XL', available: 0 });
    const navy = await a.ok(a.get(`/products/${m.productId}/options?sel=${val('color', 'Navy')}`)); const size = Object.fromEntries(navy.options.find((o: any) => o.key === 'size').values.map((v: any) => [v.label, [v.count, v.inStock]])); expect(size).toEqual({ M: [1, 1], L: [0, 0], XL: [1, 0] });
    const shift = await a.openShift(); const r = await a.sell(a.cart([{ variantId: xl.variants[0].id }]), shift.id); expect(r.code).toBe('INSUFFICIENT_STOCK');
  });
  it('A04 generates 9,600 of 10,000 with a rule, and nothing the second time', async () => {
    const rows = loadTestRows(); const uniq = (i: number) => [...new Set(rows.map((r) => r[i]!))]; const { id } = await a.ok(a.post('/products', { code: 'GEN-1', name: 'Generated Tee', attributes: [{ key: 'color' }, { key: 'size' }, { key: 'material' }, { key: 'fit' }], variants: [] }, uid()));
    const spec = { options: [{ key: 'color', values: uniq(4) }, { key: 'size', values: uniq(5) }, { key: 'material', values: uniq(6) }, { key: 'fit', values: uniq(7) }], exclusions: [{ material: ['Linen'], fit: ['Slim'] }], priceMinor: 150_000, costMinor: 80_000 };
    const p = await a.ok(a.post(`/products/${id}/generation-preview`, spec)); expect(p).toMatchObject({ theoretical: '10000', counts: { new: 9600, existing: 0, excluded: 400 }, needsConfirm: true }); expect((await a.post(`/variant-batches/${p.previewId}/commit`, { confirmCount: 10 }, uid())).code).toBe('COUNT_MISMATCH');
    expect((await a.ok(a.post(`/variant-batches/${p.previewId}/commit`, { confirmCount: 9600 }, uid()))).created).toBe(9600); const again = await a.ok(a.post(`/products/${id}/generation-preview`, spec)); expect(again.counts).toEqual({ new: 0, existing: 9600, excluded: 400 }); expect((await a.ok(a.post(`/variant-batches/${again.previewId}/commit`, { confirmCount: 0 }, uid()))).created).toBe(0);
    const q = await a.ok(a.post('/variants/query', { filter: { productId: id } })); expect(q.total).toBe(9600); expect(q.items[0].stock).toBe(0); await s.restart({}, 'SIGKILL'); a = await s.admin(); expect((await a.ok(a.post('/variants/query', { filter: { productId: id } }))).total).toBe(9600);
  });
  it('refuses an oversized generation and a stale edit', async () => {
    const { id } = await a.ok(a.post('/products', { code: 'GEN-2', name: 'Too many', attributes: [{ key: 'color' }, { key: 'size' }], variants: [] }, uid())); const values = Array.from({ length: 300 }, (_, i) => `v${i}`); expect((await a.post(`/products/${id}/generation-preview`, { options: [{ key: 'color', values }, { key: 'size', values }] })).code).toBe('GENERATION_TOO_LARGE');
    const m = await a.scan('TEE-BLK-M'); const v = await a.ok(a.get(`/variants/${m.id}`)); await a.ok(a.patch(`/variants/${m.id}`, { priceMinor: 160_000, expectedVersion: v.version })); expect((await a.patch(`/variants/${m.id}`, { priceMinor: 170_000, expectedVersion: v.version })).code).toBe('STALE');
  });
  it('previews a bulk price change on every match and applies it once', async () => {
    const sel = await a.ok(a.post('/variant-selections', { filter: { q: 'everyday tee' } })); const p = await a.ok(a.post('/prices/preview', { selectionId: sel.id ?? sel.selectionId, change: { price: { type: 'PERCENT', value: 1000 } } })); expect(p.affected).toBe(4); const k = uid(); expect(await a.ok(a.post('/prices/commit', { previewId: p.previewId }, k))).toEqual({ changed: 4 }); expect(await a.ok(a.post('/prices/commit', { previewId: p.previewId }, k))).toEqual({ changed: 4 }); expect((await a.scan('TEE-BLK-L')).priceMinor).toBe(185_900);
  });
  it('changes options of an existing family only without clashes', async () => {
    const m = await a.scan('TEE-BLK-M'); const lose = await a.ok(a.post(`/products/${m.productId}/dimensions`, { attributes: [{ key: 'color' }, { key: 'material' }] })); expect(lose.conflicts).toBeGreaterThan(0); expect((await a.post(`/products/${m.productId}/dimensions`, { attributes: [{ key: 'color' }, { key: 'material' }], commit: true })).code).toBe('MIGRATION_CONFLICT');
    await a.ok(a.post(`/products/${m.productId}/dimensions`, { attributes: [{ key: 'color' }, { key: 'size' }, { key: 'material' }, { key: 'fit' }, { key: 'season' }], fill: { season: 'All year' }, commit: true })); expect((await a.scan('TEE-BLK-M')).options.season).toBe('All year');
  });
});
