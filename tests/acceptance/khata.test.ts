import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PASSWORD, Server, uid, type Client } from '../support/server.ts';

const M = 100;
describe('Khata: customer credit (A24)', () => {
  const s = new Server(); let a: Client; let c: Client; let sa: any; let sc: any; let hund: string; let ten: string; let ali: any; let sara: any;
  beforeAll(async () => {
    await s.start(); a = await s.setup(); await a.import('m.csv', 'product_code,product_name,sku,price,cost,opening_qty\nHUND,Hundred,HUND,100,40,500\nTEN,Ten,TEN,10,4,500'); await a.ok(a.post('/registers', { code: '02', name: 'Register 2', locationId: 'MAIN' }));
    const regs = (await a.ok(a.get('/locations'))).registers; await s.addCashier(a, 'cash2', [regs[1].id]); c = s.client(); await c.login('cash2'); sa = await a.openShift(); sc = await c.openShift(); hund = (await a.scan('HUND')).id; ten = (await a.scan('TEN')).id;
    ali = await a.ok(a.post('/customers', { name: 'Ali Buyer', phone: '0300 1234567' })); sara = await a.ok(a.post('/customers', { name: 'Sara Buyer', phone: '0300 7654321' }));
  }); afterAll(() => s.destroy());

  const owes = async (id: string, who = a) => (await who.ok(who.get(`/customers/${id}/brief`))).balanceMinor / M; const cart = (who: Client, qty: number, customerId?: string, variantId = hund) => who.cart([{ variantId, qty }], customerId ? { customerId } : {});
  const expected = async () => (await a.ok(a.get(`/shifts/${sa.id}/report`))).expectedMinor / M; const net = async () => ((await a.ok(a.get('/reports/sales?by=location'))).totals?.net ?? 0) / M;
  const khata = (credit: object) => a.get('/settings').then(async (r) => a.ok(a.patch('/settings', { credit, expectedVersion: r.body.version })));
  const pay = (who: Client, id: string, amount: number, o: object = {}, key = uid()) => who.post(`/khata/${id}/payments`, { amountMinor: amount * M, shiftId: who === a ? sa.id : sc.id, ...o }, key);
  const giveBack = (sale: any, qty: number) => a.post('/returns', { saleId: sale.id, lines: [{ saleLineId: sale.lines[0].id, qty, disposition: 'sellable' }], reason: 'Changed mind', registerId: 'reg_01', shiftId: sa.id, approvalIds: [] }, uid());

  it('is off until the owner switches it on', async () => {
    expect(a.me.config.credit).toEqual({ enabled: false, limitMinor: 0, dueDays: 30 }); const r = await a.sell(cart(a, 1, ali.id), sa.id, { creditMinor: 100 * M }); expect([r.status, r.code]).toEqual([409, 'CREDIT_OFF']); expect(await owes(ali.id)).toBe(0);
    await khata({ enabled: true, limitMinor: 1000 * M, dueDays: 15 }); expect((await c.ok(c.get('/auth/me'))).config.credit).toEqual({ enabled: true, limitMinor: 1000 * M, dueDays: 15 });
  });
  it('splits a sale between cash and khata, and counts the sale once', async () => {
    const before = await expected(); const was = await net(); const r = (await a.ok(a.sell(cart(a, 5, ali.id), sa.id, { creditMinor: 300 * M, cashReceivedMinor: 500 * M }))).receipt;
    expect(r).toMatchObject({ cashReceivedMinor: 500 * M, changeMinor: 300 * M, credit: { amountMinor: 300 * M, beforeMinor: 0 }, customerId: ali.id }); const today = r.at.slice(0, 10); expect(r.credit.dueOn > today).toBe(true);
    expect(await expected()).toBe(before + 200); expect(await net()).toBe(was + 500); expect(await owes(ali.id)).toBe(300);
    const book = await a.ok(a.get(`/khata/${ali.id}`)); expect(book).toMatchObject({ overdueMinor: 0, more: 0 }); expect(book.lines).toHaveLength(1); expect(book.lines[0]).toMatchObject({ type: 'SALE', number: r.number, amountMinor: 300 * M, balanceMinor: 300 * M, saleId: r.id }); expect(book.bills[0]).toMatchObject({ openMinor: 300 * M, lateDays: 0, dueOn: r.credit.dueOn });
    const pdf = await a.get(`/sales/${r.id}/receipt.pdf?width=80`); expect(pdf.raw.subarray(0, 5).toString()).toBe('%PDF-');
  });
  it('refuses a sale that does not add up, or that nobody is named on', async () => {
    const at = await owes(ali.id); const short = await a.sell(cart(a, 5, ali.id), sa.id, { creditMinor: 300 * M, cashReceivedMinor: 100 * M }); expect([short.status, short.body.fields[0].path]).toEqual([422, 'cashReceivedMinor']); const much = await a.sell(cart(a, 1, ali.id), sa.id, { creditMinor: 200 * M }); expect(much.body.fields[0].path).toBe('creditMinor');
    const nobody = await a.sell(cart(a, 1), sa.id, { creditMinor: 100 * M }); expect([nobody.status, nobody.body.fields[0].path]).toEqual([422, 'customerId']); expect((await a.sell(cart(a, 1, ali.id), sa.id, { creditMinor: -5 })).status).toBe(422); expect(await owes(ali.id)).toBe(at);
  });
  it('a cashier needs approval above the limit, for that exact cart and amount', async () => {
    const q = await c.ok(c.quote(cart(c, 9, ali.id))); const body = (o: object) => c.saleBody(q, sc.id, { creditMinor: 900 * M, ...o }); const no = await c.post('/sales', body({}), uid()); expect([no.status, no.code]).toEqual([403, 'APPROVAL_REQUIRED']); expect(no.body.details.needs[0]).toMatchObject({ action: 'CREDIT_LIMIT', text: expect.stringContaining('1,200.00') });
    const ask = (subject: string) => c.ok(c.post('/approvals', { username: 'owner', password: PASSWORD, action: 'CREDIT_LIMIT', subject, reason: 'Known customer' })); const other = await ask(`${q.fingerprint}:${800 * M}`); expect((await c.post('/sales', body({ approvalIds: [other.id] }), uid())).status).toBeGreaterThanOrEqual(400); expect(await owes(ali.id)).toBe(300);
    const good = await ask(`${q.fingerprint}:${900 * M}`); const r = await c.ok(c.post('/sales', body({ approvalIds: [good.id] }), uid())); expect(await owes(ali.id, c)).toBe(1200); expect(r.receipt.credit.amountMinor).toBe(900 * M); expect((await c.post('/sales', body({ approvalIds: [good.id] }), uid())).status).toBeGreaterThanOrEqual(400);
    // A limit of their own replaces the usual one. The owner may go above any limit.
    const x = (await a.ok(a.get(`/customers/${ali.id}`))); await a.ok(a.patch(`/customers/${ali.id}`, { name: x.name, phone: x.phone, creditLimitMinor: 1300 * M })); expect((await c.sell(cart(c, 1, ali.id), sc.id, { creditMinor: 100 * M })).status).toBe(200); expect((await c.sell(cart(c, 1, ali.id), sc.id, { creditMinor: 100 * M })).code).toBe('APPROVAL_REQUIRED'); expect((await a.sell(cart(a, 1, ali.id), sa.id, { creditMinor: 100 * M })).status).toBe(200); expect(await owes(ali.id)).toBe(1400);
  });
  it('a payment lowers the debt and fills the drawer once, and is not a sale', async () => {
    const before = await expected(); const was = await net(); const key = uid(); const all = await Promise.all([1, 2, 3].map(() => pay(a, ali.id, 400, {}, key))); expect(new Set(all.map((x) => x.body.slip.number)).size).toBe(1); expect(all[0]!.body.slip).toMatchObject({ amountMinor: -400 * M, beforeMinor: 1400 * M, customerName: 'Ali Buyer', receivedIn: 'DRAWER' });
    expect(await owes(ali.id)).toBe(1000); expect(await expected()).toBe(before + 400); expect(await net()).toBe(was); const { bills } = all[0]!.body.khata; expect(bills[0]).toMatchObject({ amountMinor: 900 * M, openMinor: 800 * M }); // The oldest bill, 300, is paid first.
    expect((await pay(c, ali.id, 50, { receivedIn: 'OTHER', reason: 'Bank' })).status).toBe(403); expect((await pay(c, ali.id, 50, { shiftId: sa.id })).status).toBe(409); expect((await pay(a, ali.id, 50, { receivedIn: 'OTHER', shiftId: null })).status).toBe(422); await a.ok(pay(a, ali.id, 50, { receivedIn: 'OTHER', shiftId: null, reason: 'Bank transfer' })); expect(await expected()).toBe(before + 400); expect(await owes(ali.id)).toBe(950);
    const much = await pay(c, ali.id, 1000); expect([much.status, much.code]).toEqual([409, 'KHATA_ADVANCE']); await c.ok(pay(c, ali.id, 1000, { allowAdvance: true })); expect(await owes(ali.id)).toBe(-50); expect((await pay(a, ali.id, 0)).status).toBe(422);
  });
  it('an advance is used by the next sale', async () => { await a.ok(a.sell(cart(a, 1, ali.id), sa.id, { creditMinor: 100 * M })); const b = await a.ok(a.get(`/khata/${ali.id}`)); expect(b.customer.balanceMinor).toBe(50 * M); expect(b.bills).toHaveLength(1); expect(b.bills[0]).toMatchObject({ amountMinor: 100 * M, openMinor: 50 * M }); });
  it('a return comes off the khata first and only the rest is paid out', async () => {
    const r = (await a.ok(a.sell(cart(a, 4, sara.id), sa.id, { creditMinor: 250 * M }))).receipt; const drawer = await expected(); const q = await a.ok(a.post('/returns/quote', { saleId: r.id, lines: [{ saleLineId: r.lines[0].id, qty: 2, disposition: 'sellable' }] })); expect(q.customer).toMatchObject({ id: sara.id, balanceMinor: 250 * M });
    const one = await a.ok(giveBack(r, 2)); expect(one.credit).toEqual({ amountMinor: 200 * M, beforeMinor: 250 * M }); expect([await owes(sara.id), await expected()]).toEqual([50, drawer]); const two = await a.ok(giveBack(r, 2)); expect(two.credit).toEqual({ amountMinor: 50 * M, beforeMinor: 50 * M }); expect([await owes(sara.id), await expected()]).toEqual([0, drawer - 150]);
    const cash = (await a.ok(a.sell(cart(a, 1, sara.id), sa.id))).receipt; const three = await a.ok(giveBack(cash, 1)); expect(three.credit).toBeNull(); expect(await expected()).toBe(drawer - 150);
  });
  it('an exchange settles only the difference, on the khata or in cash', async () => {
    const swap = async (sale: any, back: number, next: number, creditMinor: number) => { const q = await a.ok(a.quote(cart(a, next, sara.id, ten))); return a.post('/exchanges', { saleId: sale.id, lines: [{ saleLineId: sale.lines[0].id, qty: back, disposition: 'sellable' }], reason: 'Wrong item', registerId: 'reg_01', shiftId: sa.id, approvalIds: [], quoteId: q.quoteId, creditMinor }, uid()); };
    const r = (await a.ok(a.sell(cart(a, 3, sara.id), sa.id))).receipt; const drawer = await expected(); const up = await a.ok(swap(r, 1, 15, 30 * M)); expect(up.receipt.exchange).toMatchObject({ differenceMinor: 50 * M, creditMinor: 30 * M, balanceMinor: 30 * M }); expect([await owes(sara.id), await expected()]).toEqual([30, drawer + 20]);
    const down = await a.ok(swap(r, 1, 5, 0)); expect(down.receipt.exchange).toMatchObject({ differenceMinor: -50 * M, creditMinor: -30 * M, balanceMinor: 0 }); expect([await owes(sara.id), await expected()]).toEqual([0, drawer]); const bad = await swap(r, 1, 5, 10 * M); expect(bad.status).toBe(422); expect([await owes(sara.id), await expected()]).toEqual([0, drawer]);
  });
  it('an old balance and a correction keep their reason, and a deleted payment leaves the khata but stays on record', async () => {
    const add = (o: object) => a.post(`/khata/${sara.id}/entries`, { type: 'OPENING', amountMinor: 700 * M, reason: 'Old khata book', ...o }, uid()); const was = await net(); const b = await a.ok(add({})); expect(b.customer.balanceMinor).toBe(700 * M); expect(await net()).toBe(was); expect((await add({})).code).toBe('OPENING_EXISTS'); expect((await add({ type: 'ADJUST', reason: '' })).status).toBe(422); expect((await add({ type: 'ADJUST', amountMinor: 0 })).status).toBe(422);
    await a.ok(add({ type: 'ADJUST', amountMinor: -100 * M, reason: 'Counted twice' })); expect(await owes(sara.id)).toBe(600); const drawer = await expected(); const paid = (await a.ok(pay(a, sara.id, 200))).slip; const undo = (id: string, o: object = { shiftId: sa.id }) => a.post(`/khata/entries/${id}/reverse`, { reason: 'Wrong customer', ...o }, uid());
    expect((await undo(paid.id, {})).status).toBe(422); const after = await a.ok(undo(paid.id)); expect(after.customer.balanceMinor).toBe(600 * M); expect(await expected()).toBe(drawer); expect((await undo(paid.id)).code).toBe('ALREADY_REVERSED'); expect(after.lines.some((l: any) => l.id === paid.id || l.reversalOf)).toBe(false); expect(after.deleted[0]).toMatchObject({ id: paid.id, amountMinor: -200 * M, reason: 'Wrong customer', edited: false }); expect((await a.ok(a.get('/reports/khata-entries'))).rows.some((r: any) => r.type === 'Payment, deleted' && r.up === 200 * M)).toBe(true);
  });
  it('a cashier sees names and debts, but no totals, phones, limits to change or drawer hints', async () => {
    const l = await c.ok(c.get('/khata')); expect(l.totals).toBeNull(); expect(l.items.map((x: any) => x.name)).toEqual(['Sara Buyer', 'Ali Buyer']); expect(l.items[0].phone).not.toContain('765'); expect(JSON.stringify(l)).not.toMatch(/cost|note|email/i); expect((await a.ok(a.get('/khata'))).totals).toMatchObject({ owedMinor: 650 * M, owing: 2 }); expect((await c.ok(c.get('/khata?q=sara&show=all'))).total).toBe(1);
    for (const [u, b] of [[`/khata/${ali.id}/entries`, { type: 'ADJUST', amountMinor: -5000, reason: 'Friend' }], [`/khata/entries/x/reverse`, { reason: 'Friend' }]] as const) expect((await c.post(u, b, uid())).status).toBe(403);
    const r = await c.ok(c.get(`/shifts/${sc.id}/report`)); expect(r.by.COLLECTION).toEqual({ count: 1, amountMinor: null }); expect(r.entries.some((e: any) => e.type === 'COLLECTION')).toBe(false); expect(r.expectedMinor).toBeNull();
  });
  it('merging two customers joins their khata, and a debt blocks erasing a person', async () => {
    const twin = await a.ok(a.post('/customers', { name: 'Ali B', phone: '0300 0000001' })); await a.ok(a.sell(cart(a, 2, twin.id), sa.id, { creditMinor: 200 * M })); const spent = (await a.ok(a.get(`/customers/${ali.id}`))).totalMinor; await a.ok(a.post(`/customers/${ali.id}/merge`, { fromId: twin.id })); expect(await owes(ali.id)).toBe(250);
    const x = await a.ok(a.get(`/customers/${ali.id}`)); expect(x.totalMinor).toBe(spent + 200 * M); expect(x.balanceMinor).toBe(250 * M); expect((await a.ok(a.get(`/sales?customerId=${ali.id}`))).items.some((r: any) => r.customerName === 'Ali B')).toBe(true); expect((await a.post(`/customers/${ali.id}/anonymize`)).code).toBe('KHATA_OPEN');
    expect((await a.quote(cart(a, 1, twin.id))).status).toBe(422); expect((await a.post(`/customers/${twin.id}/merge`, { fromId: ali.id })).code).toBe('CUSTOMER_GONE'); await a.ok(pay(a, ali.id, 250)); await a.ok(a.post(`/customers/${ali.id}/anonymize`));
  });
  it('payments still work after khata is switched off', async () => { await khata({ enabled: false, limitMinor: 1000 * M, dueDays: 15 }); expect((await a.sell(cart(a, 1, sara.id), sa.id, { creditMinor: 100 * M })).code).toBe('CREDIT_OFF'); await a.ok(pay(a, sara.id, 100)); expect(await owes(sara.id)).toBe(500); });
  it('reports, checks and a restart all agree with the khata', async () => {
    const age = await a.ok(a.get('/reports/khata')); expect(age.rows).toHaveLength(1); expect(age.totals.balance).toBe(500 * M); const list = await a.ok(a.get('/reports/khata-entries')); expect(list.total).toBeGreaterThan(12); expect((await a.ok(a.get('/dashboard'))).khata).toMatchObject({ owedMinor: 500 * M, owing: 1 });
    const same = async () => { expect((await a.ok(a.get('/reports/reconciliation'))).rows.map((x: any) => x.diff)).toEqual([0, 0, 0, 0]); expect(await a.ok(a.post('/system/check'))).toMatchObject({ ok: true, problems: [] }); expect(await owes(sara.id)).toBe(500); }; await same(); const drawer = await expected(); await s.restart(); a = await s.admin(); await same(); expect(await expected()).toBe(drawer);
  });
});
