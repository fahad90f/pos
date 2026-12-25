import fs from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Server, uid, type Client } from '../support/server.ts';

/** The full path the owner asked to see: spreadsheet -> barcode sale -> exchange -> shift close -> restart. */
describe('Workbook trial, reprint history and shift close (A13, A17, A18)', () => {
  const s = new Server(); let a: Client; let shift: any; let sale: any; let saleBefore: any; let exchange: any; const book = fs.readFileSync('templates/POS-Product-Import.xlsx');
  beforeAll(async () => { await s.start(); a = await s.setup(); }); afterAll(() => s.destroy());
  const seq = async () => (await a.get('/health/ready')).body.sequence; const variant = async (code: string) => a.scan(code);

  it('refuses the untouched workbook and writes nothing', async () => { const before = await seq(); const r = await a.check('POS-Product-Import.xlsx', book); expect(r.status).toBe(422); expect(r.body.message).toContain('No product rows found'); expect(await seq()).toBe(before); });
  it('imports the seven examples with the expected totals', async () => {
    const b = await a.import('POS-Product-Import.xlsx', book, { sheet: 'Examples' }); expect(b.counts).toMatchObject({ rows: 7, productsCreated: 3, variantsCreated: 7, openingUnits: 45, openingValueMinor: 4_261_000 });
    const v = await a.ok(a.get('/reports/stock-value?pageSize=200')); expect(v.totals.value).toBe(4_261_000); expect(v.totals.retail).toBe(7_045_000); const out = await a.ok(a.post('/variants/query', { filter: { stock: 'out' } })); expect(out.items.map((x: any) => x.sku)).toEqual(['TEE-NVY-XL']);
  });
  it('sells one Black M by barcode for cash with the right change', async () => {
    shift = await a.openShift(500_000); const m = await variant('0000001001'); expect(m).toMatchObject({ sku: 'TEE-BLK-M', priceMinor: 159_000, available: 12, barcode: '0000001001' });
    const r = await a.sell(a.cart([{ variantId: m.id }]), shift.id, { cashReceivedMinor: 200_000 }); expect(r.status).toBe(200); sale = r.body.receipt; expect(sale.totals.totalMinor).toBe(159_000); expect(sale.changeMinor).toBe(41_000); expect((await variant('0000001001')).available).toBe(11);
    const tee = (await a.ok(a.get('/products?q=TEE-01'))).items[0]; expect(tee.stock).toBe(24);
  });
  it('exchanges it for a Black L and settles only the difference', async () => {
    const l = await variant('TEE-BLK-L'); const q = await a.ok(a.quote(a.cart([{ variantId: l.id }]))); const r = await a.post('/exchanges', { saleId: sale.id, lines: [{ saleLineId: sale.lines[0].id, qty: 1, disposition: 'sellable' }], reason: 'Wrong size', registerId: 'reg_01', shiftId: shift.id, approvalIds: [], quoteId: q.quoteId }, uid());
    expect(r.status).toBe(200); exchange = r.body; expect(exchange.exchange.differenceMinor).toBe(10_000); expect((await variant('0000001001')).available).toBe(12); expect((await variant('TEE-BLK-L')).available).toBe(7);
    const rep = await a.ok(a.get(`/shifts/${shift.id}/report`)); expect(rep.expectedMinor).toBe(500_000 + 169_000);
  });
  it('A13 records failed-print reprints as copies of one sale', async () => {
    const before = (await a.ok(a.get('/sales'))).total; const prints = []; for (let i = 0; i < 3; i++) prints.push(await a.ok(a.post('/prints', { docType: 'SALE', docId: sale.id }))); expect(prints).toEqual([{ print: 1, copy: false }, { print: 2, copy: true }, { print: 3, copy: true }]);
    expect((await a.ok(a.get('/sales'))).total).toBe(before); const pdf = await a.get(`/sales/${sale.id}/receipt.pdf?width=80`); expect(pdf.raw.subarray(0, 5).toString()).toBe('%PDF-'); saleBefore = await a.ok(a.get(`/sales/${sale.id}/receipt`)); expect(saleBefore.copies).toBe(3);
  });
  it('A18 keeps the first receipt unchanged after renaming, repricing and a new tax rate', async () => {
    const m = await variant('0000001001'); const p = await a.ok(a.get(`/products/${m.productId}`)); await a.ok(a.patch(`/products/${m.productId}`, { name: 'Renamed Tee', expectedVersion: p.version })); const v = await a.ok(a.get(`/variants/${m.id}`)); await a.ok(a.patch(`/variants/${m.id}`, { priceMinor: 999_900, expectedVersion: v.version }));
    const st = await a.ok(a.get('/settings')); await a.ok(a.patch('/settings', { expectedVersion: st.version, store: { ...st.store, name: 'Another Name', address: 'Elsewhere' } })); await a.ok(a.post('/settings/tax', { mode: 'EXCLUSIVE', name: 'Test rate', rateBps: 1500 }));
    expect(await a.ok(a.get(`/sales/${sale.id}/receipt`))).toEqual(saleBefore); expect(saleBefore.store.name).toBe('Field & Co'); expect(saleBefore.lines[0].productName).toBe('Everyday Tee'); await a.ok(a.post('/settings/tax', { mode: 'NONE' }));
  });
  it('A17 closes a shift with a short drawer and then refuses new sales on it', async () => {
    const m = await variant('TOTE-STD'); await a.ok(a.post(`/shifts/${shift.id}/count`, { denominations: [], countedMinor: 669_000 })); await a.ok(a.post(`/shifts/${shift.id}/close`, { note: '' }, uid()));
    const sh = await a.openShift(500_000); const cart = a.cart([{ variantId: m.id, qty: 1, feeMinor: 141_200 }]); await a.ok(a.sell(cart, sh.id)); await a.ok(a.post('/expenses', { category: 'Supplies', payee: 'Corner shop', date: sh.openedAt.slice(0, 10), amountMinor: 20_000, paidFrom: 'DRAWER', shiftId: sh.id, note: 'Bags' }, uid()));
    const c = await a.ok(a.post(`/shifts/${sh.id}/count`, { denominations: [], countedMinor: 665_000 })); expect(c.expectedMinor).toBe(666_200); expect(c.varianceMinor).toBe(-1200); expect((await a.sell(a.cart([{ variantId: m.id }]), sh.id)).code).toBe('SHIFT_CLOSED');
    await a.ok(a.post('/auth/lock')); expect((await a.get('/sales')).code).toBe('LOCKED'); await a.ok(a.post('/auth/unlock', { secret: 'Correct-horse-42', kind: 'password' })); expect((await a.ok(a.get(`/shifts/${sh.id}/report`))).shift.status).toBe('COUNTING');
    await a.ok(a.post(`/shifts/${sh.id}/close`, { note: 'Short 12' }, uid())); expect((await a.sell(a.cart([{ variantId: m.id }]), sh.id)).code).toBe('SHIFT_CLOSED'); expect((await a.ok(a.get(`/shifts/${sh.id}/report`))).shift).toMatchObject({ status: 'CLOSED', varianceMinor: -1200 });
  });
  it('has everything after a clean restart and after a killed process', async () => {
    const before = { v: await a.ok(a.get('/reports/stock-value?pageSize=200')), s: await a.ok(a.get('/sales')), x: await a.ok(a.get(`/sales/${exchange.receipt.id}/receipt`)), r: await a.ok(a.get(`/returns/${exchange.return.id}`)) };
    for (const how of ['SIGTERM', 'SIGKILL'] as const) { await s.restart({}, how); const b = await s.admin(); expect(await b.ok(b.get('/reports/stock-value?pageSize=200'))).toEqual(before.v); expect(await b.ok(b.get('/sales'))).toEqual(before.s); expect(await b.ok(b.get(`/sales/${exchange.receipt.id}/receipt`))).toEqual(before.x); expect(await b.ok(b.get(`/returns/${exchange.return.id}`))).toEqual(before.r); expect(await b.ok(b.get(`/sales/${sale.id}/receipt`))).toEqual(saleBefore); expect((await b.ok(b.post('/system/check'))).ok).toBe(true); a = b; }
  });
});
