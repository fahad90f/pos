import fs from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { LinkStatus } from '@pos/contracts';
import { SYSTEM } from '@pos/domain';
import { App } from '../../apps/api/src/app.ts';
import type { Config } from '../../apps/api/src/config.ts';
import { Pc, Wire, differences, readStore, settled } from '../support/pair.ts';
import { PASSWORD, Server, uid, type Client } from '../support/server.ts';

/** A PC that took its copy of the shop and then works on its own: nothing goes to the website or comes from it until somebody asks. */
const FILE = 'product_code,product_name,sku,price,cost,opening_qty\nBOX,Box,BOX,100,40,50\nCUP,Cup,CUP,50,20,300';
const rest = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
describe('A PC that works on its own', () => {
  let site: Server; let owner: Client; let wire: Wire; let pc: Pc; let till: Client; let shift: any; const link = (): Promise<LinkStatus> => till.ok(till.get('/link')); const sell = async (n = 1) => { const { id } = await till.scan('BOX'); for (let i = 0; i < n; i++) await till.ok(till.sell(till.cart([{ variantId: id }]), shift.id)); };
  // Exchanging by itself would happen four times a second here, so a single request would show.
  beforeAll(async () => { site = new Server(); await site.start(); owner = await site.setup(); await owner.import('b.csv', FILE); wire = await new Wire(site).start(); pc = new Pc(wire, { POS_SYNC_SECONDS: '0.25' }); await pc.start(); });
  afterAll(async () => { await pc.destroy(); await wire.stop(); await site.destroy(); fs.rmSync(`${pc.dir}.link`, { force: true }); });

  it('is how a PC begins, unless it is told otherwise', async () => {
    const { code } = await owner.ok(owner.post('/devices/pairing')); const c = pc.client(); await c.ok(c.post('/link/connect', { site: wire.url, code, name: 'Counter PC' })); till = c; await till.login('owner'); await rest(600); expect(await link()).toMatchObject({ auto: false, phase: 'ok', waiting: 0 });
  });
  it('asks the website for nothing while it sells, signs in and starts again', async () => {
    wire.requests.length = 0; shift = await till.openShift(100_000); const before = (await link()).waiting; await sell(3); await owner.ok(owner.post('/products', { code: 'NEW', name: 'New on the website', attributes: [], basePriceMinor: 100, variants: [{ sku: 'NEW', options: {}, openingQty: 5 }] }, uid()));
    await rest(1200); expect((await link()).waiting).toBe(before + 3); await pc.restart(); till.base = pc.base; await sell(2); await till.ok(till.get('/auth/me')).catch(() => 0); await rest(1200);
    const s = await link(); expect(s).toMatchObject({ auto: false, waiting: before + 5 }); expect(Date.now() - Date.parse(s.waitingSince!)).toBeLessThan(60_000); expect(wire.requests).toEqual([]); expect((await till.get('/catalog/resolve?code=NEW')).code).toBe('CODE_UNKNOWN'); expect((await owner.ok(owner.get('/sales'))).total).toBe(0);
  });
  it('brings both together when asked, once, and then is on its own again', async () => {
    expect(await settled(till)).toMatchObject({ auto: false, waiting: 0 }); expect(await differences(site, pc)).toEqual([]); expect((await till.scan('NEW')).available).toBe(5); expect((await owner.ok(owner.get('/sales'))).total).toBe(5);
    await rest(300); wire.requests.length = 0; await sell(); await rest(800); expect(wire.requests).toEqual([]); expect((await link()).waiting).toBe(1); expect((await owner.ok(owner.get('/sales'))).total).toBe(5);
  });
  it('keeps what it recorded when the website cannot be reached, and sends it once at the next try', async () => {
    wire.down = true; expect(await till.ok(till.post('/link/now'))).toMatchObject({ phase: 'offline', waiting: 1 }); await sell(); expect((await link()).waiting).toBe(2); wire.down = false; const all = [settled(till)]; for (let i = 0; i < 4; i++) { await sell(); all.push(till.ok(till.post('/link/now'))); } await Promise.all(all);
    await settled(till); expect((await owner.ok(owner.get('/sales'))).total).toBe(11); expect(await differences(site, pc)).toEqual([]);
  });
  it('an admin can let it exchange by itself, and stop that again', async () => {
    const cash = await owner.ok(owner.get('/sales')); await till.ok(till.post('/link/auto', { on: true })); await sell(); for (let i = 0; i < 40 && (await owner.ok(owner.get('/sales'))).total === cash.total; i++) await rest(100); expect((await owner.ok(owner.get('/sales'))).total).toBe(cash.total + 1);
    expect(await till.ok(till.post('/link/auto', { on: false }))).toMatchObject({ auto: false }); await rest(600); wire.requests.length = 0; await sell(2); await rest(900); expect(wire.requests).toEqual([]); expect((await link()).waiting).toBe(2);
    await pc.restart(); till.base = pc.base; await rest(600); expect(await link()).toMatchObject({ auto: false, waiting: 2 }); expect(wire.requests).toEqual([]);
  });
  it('a program that is newer than its copy fetches the fields that the old one left out', async () => {
    await settled(till); const card = (await owner.ok(owner.get('/products'))).items.find((p: any) => p.code === 'CUP'); await owner.ok(owner.patch(`/products/${card.id}`, { group: 'Kitchen', tone: 'mint', expectedVersion: card.version })); await settled(till); expect(await differences(site, pc)).toEqual([]); await sell();
    // What version 1.0.0 leaves behind: a product without the fields it did not know, and a link that says nothing about them.
    await pc.stop(); const app = new App({ dataDir: pc.dir, database: null, testMode: false, fault: null, minFreeMb: 0 } as Config, () => undefined); await app.open();
    await app.mutate({ op: 'sync.take', actor: SYSTEM, requestId: '' }, (tx) => { tx.taking = true; const { group: _g, tone: _t, ...p } = tx.state.get('products', card.id)!; tx.take('products', card.id, p); const { auto: _a, shape: _s, ...l } = tx.state.get('link', 'link')!; tx.put('link', l); }); await app.close(); expect((await readStore(pc)).get('products', card.id)!.group).toBeUndefined();
    wire.requests.length = 0; await pc.start(); till.base = pc.base; await rest(600); expect(await link()).toMatchObject({ auto: false, waiting: 1 }); expect(wire.requests).toEqual([]); await settled(till); expect((await readStore(pc)).get('products', card.id)).toMatchObject({ group: 'Kitchen', tone: 'mint' }); expect(await differences(site, pc)).toEqual([]);
  });
  it('a till login that was made on the PC sells there, cannot exchange or look behind the till, and works on the website after the next exchange', async () => {
    const regs = (await till.ok(till.get('/locations'))).registers.map((r: any) => r.id); expect(regs).toHaveLength(2); await till.login('owner'); await till.ok(till.post('/users', { username: 'counter', name: 'Counter', role: 'CASHIER', registerIds: regs, locationIds: ['MAIN'], password: PASSWORD }));
    const c = pc.client(); await c.login('counter'); wire.requests.length = 0; expect((await c.get('/registers/available')).body.map((r: any) => r.name)).toEqual(['Counter PC']); expect(c.me.user.role).toBe('CASHIER');
    for (const r of [c.post('/link/now'), c.post('/link/auto', { on: true }), c.post('/link/leave', { anyway: true }), c.get('/users'), c.get('/reports/dashboard'), c.get('/backups'), c.get('/settings')]) expect((await r).status).toBe(403); expect(wire.requests).toEqual([]); expect(await c.ok(c.get('/link'))).toMatchObject({ auto: false });
    expect((await site.client().post('/auth/login', { username: 'counter', password: PASSWORD })).status).toBe(401); await settled(till); expect(await differences(site, pc)).toEqual([]); const w = site.client(); await w.login('counter'); expect((await w.ok(w.get('/registers/available'))).map((r: any) => r.name)).toEqual(['Register 1']); expect((await w.get('/users')).status).toBe(403);
  });
});
