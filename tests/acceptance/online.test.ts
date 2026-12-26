import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { settled, settledReturn } from '../../packages/contracts/src/index.ts';
import { Server, uid, type Client } from '../support/server.ts';

const M = 100;
describe('Paying online: EasyPaisa, JazzCash and bank transfer', () => {
  const s = new Server(); let a: Client; let c: Client; let sa: any; let sc: any; let hund: string; let ten: string; let ali: any;
  beforeAll(async () => {
    await s.start(); a = await s.setup(); await a.import('m.csv', 'product_code,product_name,sku,price,cost,opening_qty\nHUND,Hundred,HUND,100,40,500\nTEN,Ten,TEN,10,4,500'); await a.ok(a.post('/registers', { code: '02', name: 'Register 2', locationId: 'MAIN' }));
    const regs = (await a.ok(a.get('/locations'))).registers; await s.addCashier(a, 'cash2', [regs[1].id]); c = s.client(); await c.login('cash2'); sa = await a.openShift(); sc = await c.openShift(); hund = (await a.scan('HUND')).id; ten = (await a.scan('TEN')).id;
    ali = await a.ok(a.post('/customers', { name: 'Ali Buyer', phone: '0300 1234567' })); const v = (await a.ok(a.get('/settings'))).version; await a.ok(a.patch('/settings', { credit: { enabled: true, limitMinor: 5000 * M, dueDays: 15 }, expectedVersion: v }));
  }); afterAll(() => s.destroy());

  const report = async (id = sa.id) => a.ok(a.get(`/shifts/${id}/report`)); const drawer = async (id = sa.id) => (await report(id)).expectedMinor / M; const cart = (who: Client, qty: number, variantId = hund, o: object = {}) => who.cart([{ variantId, qty }], o);
  const by = async (id = sa.id) => Object.fromEntries((await report(id)).online.map((x: any) => [x.via, x.amountMinor / M])); const owes = async () => (await a.ok(a.get(`/customers/${ali.id}/brief`))).balanceMinor / M; const paper = (rows: any[]) => rows.map(([label, minor]) => [label, minor / M]);
  const line = (sale: any, qty: number) => ({ saleId: sale.id, lines: [{ saleLineId: sale.lines[0].id, qty, disposition: 'sellable' }], reason: 'Wrong item', registerId: 'reg_01', shiftId: sa.id, approvalIds: [] }); const via = (v: string, ref = '') => ({ via: v, ref });
  const pay = (who: Client, amount: number, o: object) => who.post(`/khata/${ali.id}/payments`, { amountMinor: amount * M, shiftId: who === a ? sa.id : sc.id, ...o }, uid());

  it('a sale paid by EasyPaisa is a full sale that never touches the drawer', async () => {
    const was = await drawer(); const q = await a.ok(a.quote(cart(a, 3))); const key = uid(); const body = a.saleBody(q, sa.id, { online: { ...via('EASYPAISA', ' 41230099881 '), amountMinor: 300 * M } }); const all = await Promise.all([1, 2, 3].map(() => a.post('/sales', body, key))); const r = (await a.ok(Promise.resolve(all[0]!))).receipt;
    expect(new Set(all.map((x) => x.body.receipt.number)).size).toBe(1); expect(r).toMatchObject({ online: { via: 'EASYPAISA', ref: '41230099881', amountMinor: 300 * M }, cashReceivedMinor: null, credit: null }); expect(await drawer()).toBe(was); expect(await by()).toEqual({ EASYPAISA: 300 }); expect((await report()).entries.some((e: any) => e.docNo === r.number)).toBe(false);
    expect(paper(settled(r))).toEqual([['Paid by EasyPaisa (41230099881)', 300]]); expect((await a.get(`/sales/${r.id}/receipt.pdf?width=58`)).raw.subarray(0, 5).toString()).toBe('%PDF-'); const found = await a.ok(a.get('/sales?q=41230099881')); expect(found.items.map((x: any) => [x.number, x.onlineVia])).toEqual([[r.number, 'EASYPAISA']]);
  });
  it('part online and part cash: only the cash is expected in the drawer', async () => {
    const was = await drawer(); const r = (await a.ok(a.sell(cart(a, 5), sa.id, { online: { ...via('JAZZCASH'), amountMinor: 350 * M } }))).receipt; expect(await drawer()).toBe(was + 150); expect(paper(settled(r))).toEqual([['Paid in cash', 150], ['Paid by JazzCash', 350]]);
    const change = (await a.ok(a.sell(cart(a, 5), sa.id, { cashReceivedMinor: 200 * M, online: { ...via('BANK', 'FT 77'), amountMinor: 350 * M } }))).receipt; expect(change.changeMinor).toBe(50 * M); expect(paper(settled(change))).toEqual([['Cash received', 200], ['Change', 50], ['Paid by bank transfer (FT 77)', 350]]); expect(await drawer()).toBe(was + 300);
  });
  it('refuses parts that do not add up, unknown ways and nothing sent', async () => {
    const was = [await drawer(), await by()]; const sell = (o: object) => a.sell(cart(a, 1, hund, { customerId: ali.id }), sa.id, o); expect((await sell({ online: { ...via('EASYPAISA'), amountMinor: 101 * M } })).status).toBe(422); expect((await sell({ creditMinor: 60 * M, online: { ...via('EASYPAISA'), amountMinor: 50 * M } })).status).toBe(422); expect((await sell({ cashReceivedMinor: 40 * M, online: { ...via('EASYPAISA'), amountMinor: 50 * M } })).status).toBe(422);
    expect((await sell({ online: { ...via('EASYPAISA'), amountMinor: 0 } })).status).toBe(422); expect((await sell({ online: { ...via('CARD'), amountMinor: 100 * M } })).status).toBe(422); expect((await sell({ online: { ...via('EASYPAISA', 'x'.repeat(61)), amountMinor: 100 * M } })).status).toBe(422); expect([await drawer(), await by()]).toEqual(was); expect(await owes()).toBe(0);
  });
  it('online now and the rest on khata', async () => {
    const was = await drawer(); const r = (await a.ok(a.sell(cart(a, 4, hund, { customerId: ali.id }), sa.id, { creditMinor: 300 * M, online: { ...via('EASYPAISA'), amountMinor: 100 * M } }))).receipt; expect(await drawer()).toBe(was); expect(await owes()).toBe(300); expect(paper(settled(r))).toEqual([['Paid by EasyPaisa', 100], ['Put on khata', 300], ['Owed before', 0], ['Khata balance now', 300]]);
  });
  it('a khata payment can come in online, also at a cashier’s till', async () => {
    const was = [await drawer(), await drawer(sc.id)]; const slip = (await c.ok(pay(c, 120, { online: via('JAZZCASH', 'JC-5') }))).slip; expect(slip).toMatchObject({ receivedIn: 'OTHER', online: { via: 'JAZZCASH', ref: 'JC-5' }, amountMinor: -120 * M }); expect(await owes()).toBe(180); expect([await drawer(), await drawer(sc.id)]).toEqual(was); expect(await by(sc.id)).toEqual({ JAZZCASH: 120 });
    expect((await pay(c, 10, { online: via('JAZZCASH'), shiftId: null })).status).toBe(422); expect((await pay(c, 10, { online: via('JAZZCASH'), shiftId: sa.id })).status).toBe(409); expect((await pay(c, 10, { receivedIn: 'OTHER', reason: 'Bank' })).status).toBe(403); await a.ok(pay(a, 30, { online: via('BANK'), shiftId: null })); expect(await owes()).toBe(150);
  });
  it('editing or deleting an online payment keeps the shift and the drawer right', async () => {
    const cash = await drawer(); const was = await by(); const slip = (await a.ok(pay(a, 50, { online: via('EASYPAISA', 'E1') }))).slip; const change = (id: string, o: object) => a.post(`/khata/entries/${id}/edit`, { amountMinor: -60 * M, note: '', productId: null, shiftId: null, ...o }, uid()); expect((await by()).EASYPAISA).toBe(was.EASYPAISA + 50);
    const one = await a.ok(change(slip.id, { receivedIn: 'OTHER', online: via('EASYPAISA', 'E2') })); expect(one.lines[0]).toMatchObject({ amountMinor: -60 * M, online: { via: 'EASYPAISA', ref: 'E2' } }); expect(one.deleted[0]).toMatchObject({ id: slip.id, online: { via: 'EASYPAISA', ref: 'E1' } }); expect([await drawer(), (await by()).EASYPAISA, await owes()]).toEqual([cash, was.EASYPAISA + 60, 90]);
    const kept = await a.ok(change(one.lines[0].id, { amountMinor: -40 * M })); expect(kept.lines[0].online).toEqual({ via: 'EASYPAISA', ref: 'E2' }); const two = await a.ok(change(kept.lines[0].id, { receivedIn: 'DRAWER', shiftId: sa.id })); expect(two.lines[0]).toMatchObject({ receivedIn: 'DRAWER', online: null }); expect([await drawer(), await by(), await owes()]).toEqual([cash + 60, was, 90]);
    const three = await a.ok(change(two.lines[0].id, { receivedIn: 'OTHER', online: via('BANK'), shiftId: sa.id })); expect([await drawer(), (await by()).BANK]).toEqual([cash, was.BANK + 60]); await a.ok(a.post(`/khata/entries/${three.lines[0].id}/reverse`, { reason: 'Never arrived' }, uid())); expect([await drawer(), await by(), await owes()]).toEqual([cash, was, 150]);
  });
  it('a return can go back online or in cash, and comes off the khata first', async () => {
    const sale = (await a.ok(a.sell(cart(a, 3), sa.id, { online: { ...via('EASYPAISA'), amountMinor: 300 * M } }))).receipt; const cash = await drawer(); const was = await by(); const back = await a.ok(a.post('/returns', { ...line(sale, 1), online: via('EASYPAISA', 'BACK 1') }, uid())); expect(back.online).toEqual({ via: 'EASYPAISA', ref: 'BACK 1', amountMinor: 100 * M }); expect(paper(settledReturn(back))).toEqual([['Sent back by EasyPaisa (BACK 1)', 100]]); expect([await drawer(), (await by()).EASYPAISA]).toEqual([cash, was.EASYPAISA - 100]);
    const inCash = await a.ok(a.post('/returns', line(sale, 1), uid())); expect(inCash.online).toBeNull(); expect(await drawer()).toBe(cash - 100);
    const mine = (await a.ok(a.sell(cart(a, 2, hund, { customerId: ali.id }), sa.id, { online: { ...via('JAZZCASH'), amountMinor: 200 * M } }))).receipt; const split = await a.ok(a.post('/returns', { ...line(mine, 2), online: via('JAZZCASH') }, uid())); expect(split).toMatchObject({ credit: { amountMinor: 150 * M }, online: { amountMinor: 50 * M } }); expect(await owes()).toBe(0); expect(await drawer()).toBe(cash - 100);
  });
  it('the difference of an exchange can be paid or sent back online', async () => {
    const swap = async (sale: any, back: number, next: number, o: object) => { const q = await a.ok(a.quote(cart(a, next, ten))); return a.post('/exchanges', { ...line(sale, back), quoteId: q.quoteId, ...o }, uid()); }; const sale = (await a.ok(a.sell(cart(a, 3), sa.id))).receipt; const cash = await drawer(); const was = (await by()).JAZZCASH;
    const up = await a.ok(swap(sale, 1, 15, { online: via('JAZZCASH', 'UP') })); expect(up.receipt).toMatchObject({ online: null, exchange: { differenceMinor: 50 * M, online: { via: 'JAZZCASH', amountMinor: 50 * M } } }); expect([await drawer(), (await by()).JAZZCASH]).toEqual([cash, was + 50]); expect(paper(settled(up.receipt)).at(-1)).toEqual(['Difference paid by JazzCash (UP)', 50]);
    const down = await a.ok(swap(sale, 1, 4, { online: via('JAZZCASH') })); expect([await drawer(), (await by()).JAZZCASH]).toEqual([cash, was - 10]); expect(paper(settled(down.receipt)).at(-1)).toEqual(['Difference sent back by JazzCash', 60]); const even = await a.ok(swap(sale, 1, 10, { online: via('JAZZCASH') })); expect(even.receipt.exchange.online).toBeNull(); expect(await drawer()).toBe(cash);
  });
  it('the report lists every online payment, the ledger agrees, and all of it survives a restart', async () => {
    const r = await a.ok(a.get('/reports/online?pageSize=200')); const sum = { ...(await by()) }; for (const [k, v] of Object.entries(await by(sc.id))) sum[k] = (sum[k] ?? 0) + (v as number); const names: Record<string, string> = { EasyPaisa: 'EASYPAISA', JazzCash: 'JAZZCASH', 'Bank transfer': 'BANK' }; const got: Record<string, number> = {}; for (const x of r.rows) got[names[x.via]!] = (got[names[x.via]!] ?? 0) + (x.in - x.out) / M;
    expect(got).toEqual({ ...sum, BANK: sum.BANK + 30 }); expect(new Set(r.rows.map((x: any) => x.kind))).toEqual(new Set(['Sale', 'Return', 'Exchange', 'Khata payment'])); expect(r.note).toContain('EasyPaisa: '); expect(r.rows.some((x: any) => x.ref === '41230099881' && x.in === 300 * M)).toBe(true); expect((await c.get('/reports/online')).status).toBe(403);
    const ledger = await a.ok(a.get('/reports/reconciliation')); expect(ledger.rows.every((x: any) => x.diff === 0)).toBe(true); expect(ledger.rows.find((x: any) => /online/.test(x.label)).a).toBeGreaterThan(0); expect((await a.ok(a.post('/system/check', {}))).ok).toBe(true);
    const before = [await drawer(), await by()]; await s.restart(); a = s.client(); await a.login('owner'); expect([await drawer(), await by()]).toEqual(before); expect((await a.ok(a.post('/system/check', {}))).ok).toBe(true);
  });
  it('closing the shift counts only the cash and keeps the online totals with it', async () => {
    const due = (await report()).expectedMinor; const online = (await report()).online; await a.ok(a.post(`/shifts/${sa.id}/count`, { denominations: [], countedMinor: due })); await a.ok(a.post(`/shifts/${sa.id}/close`, { note: '' }, uid())); const r = await report(); expect(r.shift).toMatchObject({ status: 'CLOSED', varianceMinor: 0 }); expect(r.online).toEqual(online);
  });
});
