import fs from 'node:fs';
import { TEMPLATE_HEADERS } from '@pos/domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EXAMPLE_ROWS, csvText, loadTestRows } from '../../apps/api/src/services/examples.ts';
import { Server, uid, type Client } from '../support/server.ts';

/** Figures shown in two places must agree, and problems found while using the screens must stay fixed. */
describe('What the screens rely on', () => {
  const s = new Server(); let a: Client; let sh: any;
  beforeAll(async () => { await s.start(); a = await s.setup(); await a.import('e.csv', fs.readFileSync('templates/POS-Examples.csv')); sh = await a.openShift(); }); afterAll(() => s.destroy());
  const id = async (code: string) => (await a.scan(code)).id;

  it('the committed templates are what the generator writes', () => {
    expect(fs.readFileSync('templates/POS-Examples.csv', 'utf8')).toBe(`\ufeff${csvText(TEMPLATE_HEADERS, EXAMPLE_ROWS)}`); expect(fs.readFileSync('templates/POS-Product-Import.csv', 'utf8')).toBe(`\ufeff${csvText(TEMPLATE_HEADERS, [])}`); expect(fs.readFileSync('templates/POS-Test-10000-Variants.csv', 'utf8') === csvText(TEMPLATE_HEADERS, loadTestRows())).toBe(true);
  });
  it('low and sold-out counts on the dashboard match the lists they open', async () => {
    const d = await a.ok(a.get('/dashboard')); const total = async (stock: string) => (await a.ok(a.post('/variants/query', { filter: { stock } }))).total; const [low, out] = [await total('low'), await total('out')]; expect(out).toBe(1); expect([d.low, d.out]).toEqual([low, out]); expect((await a.ok(a.get('/reports/stock-value'))).totals.value).toBe(d.stockValue);
  });
  it('expired units are not offered, but stay in stock until written off', async () => {
    await a.ok(a.post('/products', { code: 'MILK', name: 'Milk', tracking: 'LOT', variants: [{ sku: 'MILK', priceMinor: 100, costMinor: 60 }] }, uid())); const v = await id('MILK'); const lot = (qty: number, lotCode: string, expiry: string) => a.ok(a.post('/stock/adjustments', { locationId: 'MAIN', reason: 'Delivery', lines: [{ variantId: v, kind: 'ADJUST', qty, lotCode, expiry }] }, uid())); await lot(3, 'OLD', '2020-01-01'); await lot(2, 'NEW', '2099-01-01');
    expect((await a.scan('MILK')).available).toBe(2); const q = await a.ok(a.quote(a.cart([{ variantId: v, qty: 3 }]))); expect(q.shortages).toMatchObject([{ sku: 'MILK', available: 2, requested: 3 }]); await a.ok(a.sell(a.cart([{ variantId: v, qty: 2 }]), sh.id)); expect((await a.scan('MILK')).available).toBe(0); expect((await a.ok(a.get(`/stock/items/${v}`))).locations[0].sellable).toBe(3); expect((await a.ok(a.post('/system/check'))).ok).toBe(true);
  });
  it('a price list needs only SKU and price; an unknown SKU is one clear error', async () => {
    const b = await a.import('p.csv', 'sku,price\nTOTE-STD,475.00\n', { mode: 'PRICES' }); expect(b.counts.variantsUpdated).toBe(1); expect((await a.scan('TOTE-STD')).priceMinor).toBe(47_500);
    const p = await a.ok(a.check('q.csv', 'sku,price\nNOPE,10\nNADA,20\nTOTE-STD,480\n', { mode: 'PRICES' })); expect(p.counts.errors).toBe(2); expect((await a.ok(a.get(`/imports/${p.id}/errors`))).items.map((x: any) => [x.row, x.code])).toEqual([[2, 'SKU_UNKNOWN'], [3, 'SKU_UNKNOWN']]); expect((await a.check('r.csv', 'sku,price\nX,10\n', { mode: 'CREATE' })).status).toBe(422);
  });
  it('weighed goods show kilograms, not grams, in reports', async () => {
    await a.ok(a.post('/products', { code: 'RICE', name: 'Rice', unit: 'kg', variants: [{ sku: 'RICE', priceMinor: 33_333, costMinor: 20_000, openingQty: 10_000 }] }, uid())); await a.ok(a.sell(a.cart([{ variantId: await id('RICE'), qty: 1235 }]), sh.id)); const rows = (await a.ok(a.get('/reports/movements?q=RICE'))).rows; expect(rows.map((r: any) => r.qty).sort()).toEqual([-1.235, 10]);
  });
});
