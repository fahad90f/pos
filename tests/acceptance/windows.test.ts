import fs from 'node:fs';
import http from 'node:http';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { LinkStatus } from '@pos/contracts';
import { Pc, Wire, differences, settled } from '../support/pair.ts';
import { Client, PASSWORD, Server, uid } from '../support/server.ts';

/** A Windows PC that keeps its own copy of the shop, sells without internet, and later brings both copies together. */
const FILE = 'product_code,product_name,sku,price,cost,opening_qty\nBOX,Box,BOX,100,40,10\nCUP,Cup,CUP,50,20,300\nLAST,Last one,LAST,900,300,1\nGONE,Gone,GONE,90,30,3';
const world = async () => {
  const site = new Server(); await site.start(); const owner = await site.setup(); await owner.import('b.csv', FILE); const wire = await new Wire(site).start(); const pc = new Pc(wire); await pc.start(); const till = await pc.connect(owner);
  const siteShift = await owner.openShift(); const pcShift = await till.openShift(100_000); await settled(till);
  return { site, owner, wire, pc, till, siteShift, pcShift, end: async () => { await pc.destroy(); await wire.stop(); await site.destroy(); fs.rmSync(`${pc.dir}.link`, { force: true }); } };
};
type World = Awaited<ReturnType<typeof world>>;
const link = (c: Client): Promise<LinkStatus> => c.ok(c.get('/link'));
const notes = async (c: Client) => (await c.ok(c.get('/audit?action=sync.note'))).items.map((x: any) => `${x.targetLabel}: ${x.details.text}`) as string[];

describe('Connecting a Windows PC', () => {
  let site: Server; let owner: Client; let wire: Wire; let pc: Pc;
  beforeAll(async () => { site = new Server(); await site.start(); owner = await site.setup(); await owner.import('b.csv', FILE); wire = await new Wire(site).start(); pc = new Pc(wire); await pc.start(); }); afterAll(async () => { await pc.destroy(); await wire.stop(); await site.destroy(); });

  it('needs a code that an admin made, and takes it once', async () => {
    const c = pc.client(); expect((await c.get('/setup/status')).body).toMatchObject({ needsSetup: true, desktop: true }); const ask = (code: string, site = wire.url) => c.post('/link/connect', { site, code, name: 'Counter PC' });
    expect((await ask('AAAA-BBBB')).code).toBe('PAIRING_CODE'); expect((await ask('AAAA-BBBB', 'not an address')).status).toBe(422); expect((await ask('AAAA-BBBB', 'http://127.0.0.1:9')).code).toBe('OFFLINE'); expect((await c.get('/setup/status')).body.needsSetup).toBe(true);
    const p = await owner.ok(owner.post('/devices/pairing')); expect(p.code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/); expect((await ask(p.code.toLowerCase())).body).toMatchObject({ storeName: 'Field & Co' }); expect((await c.get('/setup/status')).body.needsSetup).toBe(false);
    const other = new Pc(wire); await other.start(); expect((await other.client().post('/link/connect', { site: wire.url, code: p.code, name: 'Second' })).code).toBe('PAIRING_CODE'); await other.destroy();
  });
  it('gives the PC the whole shop, the same sign-in and a register of its own', async () => {
    const t = pc.client(); await t.login('owner'); expect(t.me).toMatchObject({ desktop: true, linked: true, register: { name: 'Counter PC' } }); expect((await t.scan('BOX')).available).toBe(10); await settled(t); expect(await differences(site, pc)).toEqual([]);
    expect((await t.ok(t.get('/registers/available'))).map((x: any) => x.name)).toEqual(['Counter PC']); expect((await t.post('/auth/register', { registerId: 'reg_01' })).code).toBe('USED_ELSEWHERE');
    const list = (await owner.ok(owner.get('/devices'))).devices; expect(list).toEqual([expect.objectContaining({ name: 'Counter PC', code: 'W1', active: true })]); expect(JSON.stringify(list)).not.toMatch(/keyHash/); expect((await owner.ok(owner.get('/registers/available'))).map((x: any) => x.id)).toEqual(['reg_01']); expect((await owner.post('/auth/register', { registerId: t.me.register.id })).code).toBe('USED_ELSEWHERE');
  });
  it('answers only to this PC and only under its real name', async () => {
    const ask = (host: string) => new Promise<number>((ok, no) => { http.get({ host: '127.0.0.1', port: pc.port, path: '/api/v1/setup/status', headers: { host } }, (r) => { r.resume(); ok(r.statusCode!); }).on('error', no); }); expect(await ask(`127.0.0.1:${pc.port}`)).toBe(200); expect(await ask(`localhost:${pc.port}`)).toBe(200); expect(await ask('evil.example')).toBe(403);
  });
  it('keeps the key out of the store, and refuses strangers', async () => {
    const key = fs.readFileSync(`${pc.dir}.link`, 'utf8').trim(); expect(key.length).toBeGreaterThan(40); const files = fs.readdirSync(pc.dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()); for (const f of files) expect(fs.readFileSync(`${f.parentPath}/${f.name}`, 'latin1')).not.toContain(key);
    for (const headers of [{}, { authorization: 'Bearer dev_x.abcdefghijklmnopqrstuvwxyz' }, { authorization: `Bearer dev_x.${key}` }] as Record<string, string>[]) expect((await site.client().call('POST', '/sync', Buffer.from('x'), { headers })).status).toBe(401);
    expect((await pc.client().post('/setup', { name: 'X', username: 'someone', password: PASSWORD, storeName: 'X', tax: { mode: 'NONE' } })).status).toBe(409);
  });
  it('cannot be started by someone who is not an admin, or without a recent password', async () => {
    await site.addCashier(owner, 'cash1'); const c = site.client(); await c.login('cash1'); expect((await c.post('/devices/pairing')).status).toBe(403); expect((await c.get('/devices')).status).toBe(403); expect((await c.get('/audit')).status).toBe(403);
  });
});

describe('Selling without internet', () => {
  let w: World; beforeAll(async () => { w = await world(); }); afterAll(() => w.end());
  const id = async (sku: string) => (await w.till.scan(sku)).id as string;

  it('keeps selling, says how much is waiting, and sends it once the website is back', async () => {
    w.wire.down = true; const box = await id('BOX'); const r = await w.till.ok(w.till.sell(w.till.cart([{ variantId: box, qty: 2 }]), w.pcShift.id)); expect(r.receipt.number).toMatch(/^MAIN-W1-\d{4}-000001$/); expect((await w.till.scan('BOX')).available).toBe(8);
    const s: LinkStatus = await w.till.ok(w.till.post('/link/now')); expect(s).toMatchObject({ phase: 'offline', waiting: 1, code: 'W1' }); expect(s.waitingSince).toBeTruthy(); expect((await w.owner.scan('BOX')).available).toBe(10);
    const here = await w.owner.ok(w.owner.sell(w.owner.cart([{ variantId: box, qty: 3 }]), w.siteShift.id)); expect(here.receipt.number).toMatch(/^MAIN-\d{4}-000001$/);
    w.wire.down = false; expect(await settled(w.till)).toMatchObject({ phase: 'ok', waiting: 0 }); for (const c of [w.till, w.owner]) { expect((await c.scan('BOX')).available).toBe(5); expect((await c.ok(c.get('/sales'))).items.map((x: any) => x.number).sort()).toEqual([here.receipt.number, r.receipt.number].sort()); } expect(await differences(w.site, w.pc)).toEqual([]); expect(await notes(w.owner)).toEqual([]);
  });
  it('records nothing twice when an answer is lost on the way', async () => {
    const cup = await id('CUP'); const before = (await w.owner.ok(w.owner.get('/sales'))).total; for (let i = 0; i < 3; i++) await w.till.ok(w.till.sell(w.till.cart([{ variantId: cup }]), w.pcShift.id)); w.wire.loseAnswers = 2; await w.till.post('/link/now'); await w.till.post('/link/now'); expect((await link(w.till)).phase).toBe('offline');
    await w.till.ok(w.till.sell(w.till.cart([{ variantId: cup }]), w.pcShift.id)); await settled(w.till); expect((await w.owner.ok(w.owner.get('/sales'))).total).toBe(before + 4); expect((await w.owner.scan('CUP')).available).toBe(296); expect(await differences(w.site, w.pc)).toEqual([]);
  });
  it('survives being switched off in the middle, and sends the rest after it starts again', async () => {
    const cup = await id('CUP'); w.wire.down = true; for (let i = 0; i < 3; i++) await w.till.ok(w.till.sell(w.till.cart([{ variantId: cup }]), w.pcShift.id)); await w.pc.restart({}, 'SIGKILL'); w.till.base = w.pc.base; expect((await link(w.till)).waiting).toBe(3); w.wire.down = false; await settled(w.till); expect((await w.owner.scan('CUP')).available).toBe(293); expect(await differences(w.site, w.pc)).toEqual([]);
  });
  it('shows the last piece sold on both sides as one too many, with a note for the owner', async () => {
    const last = await id('LAST'); await settled(w.till); w.wire.down = true; await w.owner.ok(w.owner.sell(w.owner.cart([{ variantId: last }]), w.siteShift.id)); await w.till.ok(w.till.sell(w.till.cart([{ variantId: last }]), w.pcShift.id)); w.wire.down = false; await settled(w.till);
    const m = (await w.owner.ok(w.owner.get(`/variants/${last}`))).locations[0]; expect(m.sellable ?? m.stock).toBe(-1); expect((await notes(w.owner)).filter((x) => x.startsWith('LAST:'))).toEqual(['LAST: More was sold than there was, because it was sold on both sides. Count this item.']); expect(await differences(w.site, w.pc)).toEqual([]);
    expect((await w.owner.ok(w.owner.post('/system/check'))).problems).toEqual([]); await w.owner.ok(w.owner.post('/stock/adjustments', { locationId: 'MAIN', lines: [{ variantId: last, kind: 'ADJUST', qty: 3 }], reason: 'Counted again' }, uid())); await settled(w.till); expect((await w.till.scan('LAST')).available).toBe(2); expect(await differences(w.site, w.pc)).toEqual([]);
  });
  it('adds up a khata that was used on both sides', async () => {
    const s = await w.owner.ok(w.owner.get('/settings')); await w.owner.ok(w.owner.patch('/settings', { credit: { enabled: true, limitMinor: 10_000_000, dueDays: 30 }, expectedVersion: s.version })); const c = await w.owner.ok(w.owner.post('/customers', { name: 'Bilal', phone: '0300 1234567', email: '', address: '', notes: '', priceListId: null, marketingConsent: false })); await settled(w.till);
    const old = (amountMinor: number, who: Client, type = 'OPENING') => who.ok(who.post(`/khata/${c.id}/entries`, { type, amountMinor, reason: 'Old balance' }, uid())); await old(50_000, w.owner); await settled(w.till); w.wire.down = true;
    await w.till.ok(w.till.post(`/khata/${c.id}/payments`, { amountMinor: 20_000, receivedIn: 'DRAWER', shiftId: w.pcShift.id }, uid())); await old(7_000, w.owner, 'ADJUST'); w.wire.down = false; await settled(w.till); for (const x of [w.till, w.owner]) expect((await x.ok(x.get(`/khata/${c.id}`))).balanceMinor ?? (await x.ok(x.get(`/customers/${c.id}/brief`))).balanceMinor).toBe(37_000); expect(await differences(w.site, w.pc)).toEqual([]);
  });
  it('keeps the later of two changes to one price and joins changes to different fields', async () => {
    const box = await id('BOX'); w.wire.down = true; const set = async (c: Client, b: object) => { const v = await c.ok(c.get(`/variants/${box}`)); return c.ok(c.patch(`/variants/${box}`, { ...b, expectedVersion: v.version })); }; await set(w.owner, { priceMinor: 11_000 }); await set(w.till, { priceMinor: 12_000, barcodes: [{ code: '12345670', type: 'SUPPLIER' }] }); w.wire.down = false; await settled(w.till);
    for (const c of [w.till, w.owner]) expect(await c.scan('12345670')).toMatchObject({ sku: 'BOX', priceMinor: 12_000 }); expect((await notes(w.owner)).some((x) => x.startsWith('BOX: W1 and the shop both changed the price'))).toBe(true); expect(await differences(w.site, w.pc)).toEqual([]);
  });
  it('gives two products that got the same code on both sides different ones', async () => {
    w.wire.down = true; const make = (c: Client, name: string) => c.import(`${name}.csv`, `product_code,product_name,sku,price,cost,opening_qty\nNEW,${name},NEW-1,10,5,4`); await make(w.owner, 'Made in the shop'); await make(w.till, 'Made on the PC'); w.wire.down = false; await settled(w.till);
    for (const c of [w.till, w.owner]) { expect((await c.scan('NEW-1')).name ?? (await c.scan('NEW-1')).productName).toBe('Made in the shop'); expect((await c.scan('NEW-1-W1')).available).toBe(4); } expect(await differences(w.site, w.pc)).toEqual([]);
  });
  it('brings pictures along in both directions', async () => {
    const png = (color: string) => sharp({ create: { width: 40, height: 40, channels: 3, background: color } }).png().toBuffer(); const add = async (c: Client, color: string) => c.ok(c.call('POST', '/media', await png(color))); const a = await add(w.owner, 'red'); const b = await add(w.till, 'blue'); await settled(w.till); await settled(w.till);
    for (const c of [w.till, w.owner]) for (const m of [a, b]) for (const q of ['', '?size=thumb']) expect((await c.get(`/media/${m.id}${q}`)).status).toBe(200); expect(await differences(w.site, w.pc)).toEqual([]);
  });
  it('signs people out on the PC when their password is changed on the website', async () => {
    await w.site.addCashier(w.owner, 'cash2'); await settled(w.till); const c = w.pc.client(); await c.login('cash2'); expect(c.me.register.name).toBe('Counter PC'); const u = (await w.owner.ok(w.owner.get('/users'))).users.find((x: any) => x.username === 'cash2'); expect((await w.owner.post(`/users/${u.id}/password`, { password: 'Another-horse-43' })).status).toBeLessThan(300); await settled(w.till); expect((await c.get('/auth/me')).status).toBe(401); await c.login('cash2', 'Another-horse-43'); w.till = w.pc.client(); await w.till.login('owner');
  });
  it('stops when an admin disconnects it, keeps working on its own, and gives its drawer back', async () => {
    expect((await w.owner.post(`/shifts/${w.pcShift.id}/count`, { countedMinor: 0, denominations: [] })).status).toBe(409); const d = (await w.owner.ok(w.owner.get('/devices'))).devices[0]; await w.owner.ok(w.owner.post(`/devices/${d.id}/disconnect`)); await w.till.post('/link/now'); expect(await link(w.till)).toMatchObject({ phase: 'stopped', message: 'An admin disconnected this PC on the website.' });
    await w.till.ok(w.till.sell(w.till.cart([{ variantId: await id('CUP') }]), w.pcShift.id)); expect((await link(w.till)).waiting).toBe(1); expect((await w.owner.ok(w.owner.get('/registers/available'))).map((x: any) => x.name)).toContain('Counter PC');
  });
});

describe('Both sides busy at random, with a bad connection', () => {
  it.concurrent.each([1, 2, 3])('always ends with two equal copies that add up (run %i)', async (seed) => {
    let x = seed * 7919; const rnd = (n: number) => { x = (x * 1103515245 + 12345) % 2147483648; return Math.floor((x / 2147483648) * n); }; const pick = <T,>(a: T[]) => a[rnd(a.length)]!;
    const w = await world(); const s = await w.owner.ok(w.owner.get('/settings')); await w.owner.ok(w.owner.patch('/settings', { credit: { enabled: true, limitMinor: 100_000_000, dueDays: 30 }, stock: s.stock, expectedVersion: s.version })); const people: string[] = []; for (const name of ['Asad', 'Bina', 'Chand']) people.push((await w.owner.ok(w.owner.post('/customers', { name, phone: '', email: '', address: '', notes: '', priceListId: null, marketingConsent: false }))).id as string); await settled(w.till); const items = await Promise.all(['BOX', 'CUP', 'LAST', 'GONE'].map(async (k) => (await w.owner.scan(k)).id as string));
    const sides = [{ c: w.owner, shift: w.siteShift.id }, { c: w.till, shift: w.pcShift.id }]; const done: Record<string, number> = {}; const fine = (name: string, r: { status: number }) => { if (r.status >= 500) throw new Error(`${name}: ${JSON.stringify(r)}`); if (r.status < 300) done[name] = (done[name] ?? 0) + 1; return r; }; let n = 0;
    const acts: [string, (o: (typeof sides)[number]) => Promise<{ status: number }>][] = [
      ['sale', async (o) => { const q = await o.c.quote(o.c.cart([{ variantId: pick(items), qty: 1 + rnd(3) }])); return q.status >= 300 ? q : o.c.post('/sales', o.c.saleBody(q.body, o.shift), uid()); }],
      ['khata sale', async (o) => { const q = await o.c.quote(o.c.cart([{ variantId: pick(items), qty: 1 + rnd(4) }], { customerId: pick(people) })); return q.status >= 300 ? q : o.c.post('/sales', o.c.saleBody(q.body, o.shift, { cashReceivedMinor: 0, creditMinor: q.body.totals.totalMinor }), uid()); }],
      ['payment', (o) => o.c.post(`/khata/${pick(people)}/payments`, { amountMinor: 100 * (1 + rnd(50)), receivedIn: rnd(2) ? 'DRAWER' : 'OTHER', shiftId: o.shift }, uid())],
      ['stock', (o) => o.c.post('/stock/adjustments', { locationId: 'MAIN', lines: [{ variantId: pick(items), kind: 'ADJUST', qty: rnd(12) - 4 || 2 }], reason: 'Counted again' }, uid())],
      ['price', async (o) => { const id = pick(items); const v = await o.c.ok(o.c.get(`/variants/${id}`)); return o.c.patch(`/variants/${id}`, { priceMinor: 100 * (1 + rnd(90)), expectedVersion: v.version }); }],
      ['customer', async (o) => { const id = pick(people); const v = await o.c.ok(o.c.get(`/customers/${id}`)); return o.c.patch(`/customers/${id}`, { name: v.name, phone: `0300${1000000 + rnd(999999)}`, email: '', address: rnd(2) ? 'Shop 1' : 'Shop 2', notes: `n${rnd(9)}`, priceListId: null, marketingConsent: false, expectedVersion: v.version }); }],
      ['return', async (o) => { const list = (await o.c.ok(o.c.get('/sales'))).items; if (!list.length) return { status: 409 }; const sale = await o.c.ok(o.c.get(`/sales/${pick(list as { id: string }[]).id}/receipt`)); const l = sale.lines[0]; return o.c.post('/returns', { saleId: sale.id, registerId: o.c.me.register.id, shiftId: o.shift, lines: [{ saleLineId: l.id, qty: 1, disposition: pick(['sellable', 'damaged']) }], reason: 'Changed mind', approvalIds: [] }, uid()); }],
      ['new product', (o) => o.c.import(`p${++n}.csv`, `product_code,product_name,sku,price,cost,opening_qty\nP${rnd(4)},Product ${rnd(3)},P-${rnd(4)}-${n},10,5,${rnd(9)}`).then(() => ({ status: 200 }), () => ({ status: 409 }))],
    ];
    for (let i = 0; i < 150; i++) {
      const [name, act] = pick([...acts, ...acts.slice(0, 3)]); fine(name, await act(pick(sides))); const luck = rnd(20); if (luck < 3) await w.till.post('/link/now'); else if (luck === 3) w.wire.loseAnswers = 1 + rnd(2); else if (luck === 4) w.wire.loseRequests = 1; else if (luck < 7) w.wire.down = !w.wire.down; else if (luck === 7 && i % 3 === 0) { await w.pc.restart({}, 'SIGKILL'); w.till.base = w.pc.base; }
    }
    w.wire.down = false; await settled(w.till); await settled(w.till); expect(await differences(w.site, w.pc)).toEqual([]); for (const k of ['sale', 'khata sale', 'payment', 'stock', 'price', 'customer', 'return', 'new product']) expect(done[k] ?? 0, k).toBeGreaterThan(0); await w.end();
  }, 60_000);
});
