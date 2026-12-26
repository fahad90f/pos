import fs from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PASSWORD, Server, uid, type Client } from '../support/server.ts';

describe('Access and approvals (A01, A23)', () => {
  const s = new Server(); let a: Client; let c: Client; let cashier: any; let shift: any; let m: any; let l: any;
  beforeAll(async () => {
    await s.start(); a = await s.setup(); await a.import('b.xlsx', fs.readFileSync('templates/POS-Product-Import.xlsx'), { sheet: 'Examples' }); await a.ok(a.post('/locations', { code: 'TWO', name: 'Second shop' })); await a.ok(a.post('/registers', { code: '02', name: 'Register 2', locationId: 'MAIN' }));
    const regs = (await a.ok(a.get('/locations'))).registers; cashier = await s.addCashier(a, 'cash1', [regs[1].id]); c = s.client(); await c.login('cash1'); shift = await c.openShift(); m = await c.scan('TEE-BLK-M'); l = await c.scan('TEE-BLK-L');
  }); afterAll(() => s.destroy());

  it('A01 denies a cashier every admin route, exports, cost and other locations', async () => {
    const api = await a.ok(a.get('/openapi.json')); const open = new Set(['sell', 'hold', 'receipt.reprint', 'price.view', 'stock.view', 'promotion.apply', 'shift.own', 'customer.basic', 'credit.use', 'public', 'signed-in']); let checked = 0;
    for (const [p, ops] of Object.entries<any>(api.paths)) for (const [method, op] of Object.entries<any>(ops)) { if (open.has(op['x-permission'])) continue; const r = await c.call(method.toUpperCase(), p.replace('/api/v1', '').replace(/\{\w+\}/g, 'x'), method === 'get' || method === 'delete' ? undefined : {}, { key: uid() }); expect([p, method, r.status, r.code]).toEqual([p, method, 403, 'FORBIDDEN']); checked++; } expect(checked).toBeGreaterThan(90);
    const loc = (await a.ok(a.get('/locations'))).locations.find((x: any) => x.code === 'TWO').id; expect((await c.get(`/catalog/search?locationId=${loc}`)).status).toBe(403);
    const seen = JSON.stringify([m, (await c.get('/catalog/search?q=tee')).body, (await c.get(`/products/${m.productId}/options`)).body, (await c.ok(c.quote(c.cart([{ variantId: m.id }])))), (await c.sell(c.cart([{ variantId: m.id }]), shift.id)).body]); expect(seen).not.toMatch(/cost|margin|supplier/i);
  });
  it('A23 ties an approval to one exact cart and uses it once', async () => {
    const cart = c.cart([{ variantId: m.id, discount: { type: 'PERCENT', value: 2500 } }], { reason: 'Loyal customer' }); const q = await c.ok(c.quote(cart)); expect(q.needs[0].action).toBe('DISCOUNT'); expect((await c.post('/sales', c.saleBody(q, shift.id), uid())).code).toBe('APPROVAL_REQUIRED');
    const ask = (subject: string, username = 'owner') => c.post('/approvals', { username, password: PASSWORD, action: 'DISCOUNT', subject, reason: 'Agreed' }); expect((await ask(q.fingerprint, 'cash1')).code).toBe('CANNOT_APPROVE'); const ap = await c.ok(ask(q.fingerprint));
    const changed = await c.ok(c.quote(c.cart([{ variantId: m.id, qty: 2, discount: { type: 'PERCENT', value: 2500 } }], { reason: 'Loyal customer' }))); expect((await c.post('/sales', c.saleBody(changed, shift.id, { approvalIds: [ap.id] }), uid())).code).toBe('APPROVAL_MISMATCH');
    const same = await c.ok(c.quote(cart)); const r = await c.post('/sales', c.saleBody(same, shift.id, { approvalIds: [ap.id] }), uid()); expect(r.status).toBe(200); expect((await c.post('/sales', c.saleBody(await c.ok(c.quote(cart)), shift.id, { approvalIds: [ap.id] }), uid())).code).toBe('APPROVAL_EXPIRED'); expect(c.me.user.username).toBe('cash1');
  });
  it('checks sessions, request tokens and origins', async () => {
    const anon = s.client(); expect((await anon.get('/sales')).status).toBe(401); const forged = s.client(); forged.cookie = c.cookie; expect((await forged.post('/quotes', {})).code).toBe('CSRF'); expect((await c.call('POST', '/quotes', {}, { headers: { origin: 'https://evil.example' } })).code).toBe('ORIGIN'); expect((await anon.post('/setup', { code: 'AAAA-BBBB-CCCC', name: 'x', username: 'eve', password: PASSWORD, storeName: 'x', tax: { mode: 'LATER' } })).code).toBe('ALREADY_SET_UP');
  });
  it('splitting a line cannot get round the discount limit', async () => { const q = await c.ok(c.quote(c.cart([{ variantId: l.id, discount: { type: 'PERCENT', value: 1000 } }, { variantId: l.id, discount: { type: 'PERCENT', value: 1000 } }], { orderDiscount: { type: 'PERCENT', value: 900 }, reason: 'x' }))); expect(q.needs).toHaveLength(1); });
  it('A23 stops a disabled cashier on the next request and keeps the last admin', async () => {
    const other = s.client(); await other.login('cash1'); await a.ok(a.patch(`/users/${cashier.id}`, { username: 'cash1', name: 'Cashier', role: 'CASHIER', registerIds: cashier.registerIds, locationIds: ['MAIN'], active: false }));
    expect((await c.get('/catalog/search')).status).toBe(401); expect((await other.get('/auth/me')).status).toBe(401); expect((await s.client().post('/auth/login', { username: 'cash1', password: PASSWORD })).status).toBe(401);
    const me = a.me.user; expect((await a.patch(`/users/${me.id}`, { username: 'owner', name: 'O', role: 'CASHIER', registerIds: [], locationIds: [], active: true })).code).toBe('LAST_ADMIN');
  });
  it('keeps passwords, tokens and personal details out of the audit list and the log', async () => { const text = JSON.stringify((await a.ok(a.get('/audit?pageSize=200'))).items) + JSON.stringify(s.log); expect(text).not.toContain(PASSWORD); expect(text).not.toContain(a.csrf); expect(text).not.toContain('argon2'); });
  it('turns on two-step sign-in with one-use recovery codes', async () => {
    const { totp } = await import('../../apps/api/src/auth.ts'); const st = await a.ok(a.post('/auth/mfa/start')); const now = Math.floor(Date.now() / 30_000); const { recovery } = await a.ok(a.post('/auth/mfa/confirm', { code: totp(st.secret, now) })); const b = s.client(); expect((await b.post('/auth/login', { username: 'owner', password: PASSWORD })).code).toBe('MFA_REQUIRED');
    expect((await b.post('/auth/login', { username: 'owner', password: PASSWORD, code: totp(st.secret, now) })).code).toBe('BAD_CODE'); expect((await b.post('/auth/login', { username: 'owner', password: PASSWORD, code: recovery[0] })).status).toBe(200); expect((await s.client().post('/auth/login', { username: 'owner', password: PASSWORD, code: recovery[0] })).code).toBe('BAD_CODE');
  });
  it('slows repeated wrong passwords', async () => {
    const bad = s.client(); const codes = []; for (let i = 0; i < 6; i++) codes.push((await bad.post('/auth/login', { username: 'nobody', password: 'wrong-password' })).code); expect(codes.slice(0, 3)).toEqual(Array(3).fill('BAD_LOGIN')); expect(codes[5]).toBe('TOO_MANY_ATTEMPTS');
  });
});
