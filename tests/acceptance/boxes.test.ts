import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Server, uid, type Client } from '../support/server.ts';

const M = 100;
describe('Selling by the box, and types with their own price', () => {
  const s = new Server(); let a: Client; let sh: any; let v: any; let reel: string;
  const make = (o: object) => a.post('/products', { attributes: [], ...o }, uid());
  beforeAll(async () => { await s.start(); a = await s.setup(); sh = await a.openShift(); reel = (await a.ok(make({ code: 'REEL', name: 'Sewing reel', basePriceMinor: 120 * M, boxQty: 12, variants: [{ sku: 'REEL', options: {}, openingQty: 100 }] }))).id; v = await a.scan('REEL'); }); afterAll(() => s.destroy());

  it('sells full boxes and single pieces from the same stock', async () => {
    expect(v.boxQty).toBe(12); const r = (await a.ok(a.sell(a.cart([{ variantId: v.id, qty: 24, box: true }, { variantId: v.id, qty: 5 }]), sh.id))).receipt; expect(r.totals.totalMinor).toBe(29 * 120 * M); expect(r.lines.map((l: any) => [l.qty, l.boxQty])).toEqual([[24, 12], [5, null]]); expect((await a.scan('REEL')).available).toBe(71);
    const back = await a.ok(a.post('/returns', { saleId: r.id, lines: [{ saleLineId: r.lines[0].id, qty: 1, disposition: 'sellable' }], reason: 'One was torn', registerId: 'reg_01', shiftId: sh.id, approvalIds: [] }, uid())); expect(back.totals.totalMinor).toBe(120 * M); expect((await a.scan('REEL')).available).toBe(72); expect((await a.get(`/sales/${r.id}/receipt.pdf?width=58`)).status).toBe(200);
  });
  it('refuses a broken box, a box of something that has none, and more boxes than there are', async () => {
    expect((await a.quote(a.cart([{ variantId: v.id, qty: 13, box: true }]))).status).toBe(422); await a.ok(make({ code: 'LOOSE', name: 'Loose', basePriceMinor: 100, variants: [{ sku: 'LOOSE', options: {}, openingQty: 50 }] })); expect((await a.quote(a.cart([{ variantId: (await a.scan('LOOSE')).id, qty: 12, box: true }]))).status).toBe(422);
    const q = await a.ok(a.quote(a.cart([{ variantId: v.id, qty: 84, box: true }]))); expect(q.shortages[0]).toMatchObject({ available: 72, requested: 84 }); expect((await a.post('/sales', a.saleBody(q, sh.id), uid())).code).toBe('INSUFFICIENT_STOCK');
  });
  it('a held box is still a box when it comes back, and a quantity price counts the pieces', async () => {
    const h = await a.ok(a.post('/holds', { cart: a.cart([{ variantId: v.id, qty: 12, box: true }]), nickname: 'Box' }, uid())); expect((await a.ok(a.post(`/holds/${h.id}/claim`))).cart.lines[0]).toMatchObject({ qty: 12, box: true }); const x = await a.ok(a.get(`/variants/${v.id}`)); await a.ok(a.patch(`/variants/${v.id}`, { tiers: [{ minQty: 12, priceMinor: 110 * M }], expectedVersion: x.version })); expect((await a.ok(a.quote(a.cart([{ variantId: v.id, qty: 12, box: true }])))).totals.totalMinor).toBe(12 * 110 * M);
  });
  it('the box size can change later without touching old receipts', async () => {
    const was = (await a.ok(a.get('/sales?pageSize=50'))).items.at(-1); const p = await a.ok(a.get(`/products/${reel}`)); await a.ok(a.patch(`/products/${reel}`, { boxQty: 10, expectedVersion: p.version })); expect((await a.scan('REEL')).boxQty).toBe(10); expect((await a.ok(a.get(`/sales/${was.id}/receipt`))).lines[0].boxQty).toBe(12);
    const now = await a.ok(a.get(`/products/${reel}`)); expect((await a.patch(`/products/${reel}`, { boxQty: 1, expectedVersion: now.version })).status).toBe(422); await a.ok(a.patch(`/products/${reel}`, { boxQty: null, expectedVersion: now.version })); expect((await a.scan('REEL')).boxQty).toBeNull(); expect((await make({ code: 'SER', name: 'Serial', tracking: 'SERIAL', boxQty: 12 })).status).toBe(422);
  });
  it('a box also works for goods sold by weight', async () => { await a.ok(make({ code: 'BEAD', name: 'Beads', unit: 'kg', basePriceMinor: 80 * M, boxQty: 2500, variants: [{ sku: 'BEAD', options: {}, openingQty: 10_000 }] })); const b = await a.scan('BEAD'); expect((await a.ok(a.sell(a.cart([{ variantId: b.id, qty: 5000, box: true }]), sh.id))).receipt.totals.totalMinor).toBe(400 * M); expect((await a.scan('BEAD')).available).toBe(5000); });

  it('one product can come in types that each have their own price', async () => {
    const id = (await a.ok(make({ code: 'YARN', name: 'Yarn', basePriceMinor: 120 * M, boxQty: 12, attributes: [{ key: 'type', label: 'Type' }, { key: 'color', label: 'Color' }], surcharges: { type: { Cotton: 0, Silk: 103 * M } }, variants: ['Cotton', 'Silk'].flatMap((type) => ['Red', 'Blue'].map((color) => ({ sku: `YARN-${type}-${color}`.toUpperCase(), options: { type, color }, openingQty: 10 }))) }))).id;
    const price = async (sku: string) => (await a.scan(sku)).priceMinor / M; expect([await price('YARN-COTTON-RED'), await price('YARN-SILK-RED'), await price('YARN-SILK-BLUE')]).toEqual([120, 223, 223]); const p = await a.ok(a.get(`/products/${id}`)); const type = p.attributes[0]; expect(type.values.map((x: any) => [x.label, x.surchargeMinor])).toEqual([['Cotton', 0], ['Silk', 103 * M]]);
    await a.ok(a.patch(`/products/${id}`, { surcharges: { ...p.surcharges, [type.values[1].id]: 130 * M }, expectedVersion: p.version })); expect([await price('YARN-COTTON-RED'), await price('YARN-SILK-BLUE')]).toEqual([120, 250]); expect((await make({ code: 'BAD', name: 'Bad', attributes: [], surcharges: { type: { X: 1 } } })).status).toBe(422);
  });
  it('types given before any item exist are ready for the generator', async () => { const id = (await a.ok(make({ code: 'GEN', name: 'Gen', basePriceMinor: 50 * M, attributes: [{ key: 'type', label: 'Type' }, { key: 'color', label: 'Color' }], surcharges: { type: { Cotton: 0, Silk: 10 * M } } }))).id; const p = await a.ok(a.get(`/products/${id}`)); expect(p.stats.variants).toBe(0); expect(p.attributes[0].values.map((x: any) => x.label)).toEqual(['Cotton', 'Silk']); });
});
