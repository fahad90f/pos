import fs from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { LinkStatus } from '@pos/contracts';
import { Pc, Wire, differences, settled } from '../support/pair.ts';
import { Client, Server } from '../support/server.ts';

/** The harder cases of a Windows PC with its own copy: a large shop, several PCs, and copies that were put back. */
const link = (c: Client): Promise<LinkStatus> => c.ok(c.get('/link'));
const items = (letter: string, n: number) => ['product_code,product_name,sku,price,cost,opening_qty', ...Array.from({ length: n }, (_, i) => `${letter}${i},Thread ${letter} ${i},${letter}-${i},${10 + (i % 90)},5,${i % 40}`)].join('\n');
const idOf = async (c: Client, sku: string) => (await c.scan(sku)).id as string;

describe('A large shop', () => {
  let site: Server; let owner: Client; let wire: Wire; let pc: Pc; let till: Client;
  beforeAll(async () => { site = new Server(); await site.start(); owner = await site.setup(); for (const l of ['A', 'B']) await owner.import(`${l}.csv`, items(l, 7000)); wire = await new Wire(site).start(); pc = new Pc(wire); await pc.start(); }, 120_000);
  afterAll(async () => { await pc.destroy(); await wire.stop(); await site.destroy(); fs.rmSync(`${pc.dir}.link`, { force: true }); });

  it('arrives on the PC in several parts, while the shop keeps changing', async () => {
    const shift = await owner.openShift(); const a1 = await idOf(owner, 'A-1'); let selling = true; const busy = (async () => { while (selling) { await owner.ok(owner.sell(owner.cart([{ variantId: a1 }]), shift.id)); await owner.ok(owner.post('/stock/adjustments', { locationId: 'MAIN', lines: [{ variantId: a1, kind: 'ADJUST', qty: 1 }], reason: 'More' }, crypto.randomUUID())); } })();
    till = await pc.connect(owner); selling = false; await busy; await settled(till); expect(wire.requests.filter((x) => x.endsWith('/sync')).length).toBeGreaterThan(2); expect(await differences(site, pc)).toEqual([]);
  }, 120_000);
  it('sends one very large entry in parts, though answers get lost and the PC is switched off in between', async () => {
    wire.down = true; await till.import('c.csv', items('C', 6000)); const shift = await till.openShift(); await till.ok(till.sell(till.cart([{ variantId: await idOf(till, 'C-7') }]), shift.id)); wire.requests.length = 0; wire.down = false;
    wire.loseAnswers = 2; await till.post('/link/now'); await till.post('/link/now'); await pc.restart({}, 'SIGKILL'); till.base = pc.base; await settled(till); expect(wire.requests.filter((x) => x.endsWith('/sync')).length).toBeGreaterThan(4);
    expect((await owner.scan('C-5999')).id).toBeTruthy(); expect(await differences(site, pc)).toEqual([]);
  }, 120_000);
});

describe('Two PCs and the website', () => {
  it('all end up with the same shop', async () => {
    const site = new Server(); await site.start(); const owner = await site.setup(); await owner.import('b.csv', items('A', 20)); const wires = [await new Wire(site).start(), await new Wire(site).start()]; const pcs = wires.map((w) => new Pc(w)); await Promise.all(pcs.map((p) => p.start())); const tills: Client[] = []; for (const [i, p] of pcs.entries()) tills.push(await p.connect(owner, `Counter ${i + 1}`));
    const all = [owner, ...tills]; const shifts: { id: string }[] = []; for (const c of all) shifts.push(await c.openShift()); const v = await idOf(owner, 'A-3'); for (const w of wires) w.down = true;
    await Promise.all(all.map(async (c, i) => { for (let n = 0; n < 6; n++) await c.ok(c.sell(c.cart([{ variantId: v, qty: 1 }]), shifts[i]!.id)).catch(() => undefined); }));
    for (const w of wires) w.down = false; await Promise.all(tills.map((c) => settled(c))); for (const c of tills) await settled(c);
    expect(await differences(site, pcs[0]!)).toEqual([]); expect(await differences(site, pcs[1]!)).toEqual([]); const numbers = ((await owner.ok(owner.get('/sales'))).items as { number: string }[]).map((x) => x.number); expect(new Set(numbers).size).toBe(numbers.length); expect(numbers.some((x) => x.startsWith('MAIN-W1-')) && numbers.some((x) => x.startsWith('MAIN-W2-'))).toBe(true);
    for (const p of pcs) await p.destroy(); for (const w of wires) await w.stop(); await site.destroy();
  }, 60_000);
});

describe('A copy that was put back', () => {
  const start = async () => { const site = new Server(); await site.start(); const owner = await site.setup(); await owner.import('b.csv', items('A', 20)); const wire = await new Wire(site).start(); const pc = new Pc(wire); await pc.start(); const till = await pc.connect(owner); const shift = await till.openShift(); await settled(till); const sell = async () => till.ok(till.sell(till.cart([{ variantId: await idOf(till, 'A-9') }]), shift.id)); return { site, owner, wire, pc, till, sell, end: async () => { await pc.destroy(); await wire.stop(); await site.destroy(); } }; };
  it('on the PC is noticed before anything is mixed up', async () => {
    const w = await start(); await w.pc.stop(); const old = `${w.pc.dir}-old`; fs.cpSync(w.pc.dir, old, { recursive: true }); await w.pc.start(); w.till.base = w.pc.base; await w.sell(); await settled(w.till); const before = (await w.owner.ok(w.owner.get('/sales'))).total;
    await w.pc.stop(); fs.rmSync(w.pc.dir, { recursive: true }); fs.renameSync(old, w.pc.dir); await w.pc.start(); w.till.base = w.pc.base; await w.sell(); await w.sell(); await w.till.post('/link/now'); expect(await link(w.till)).toMatchObject({ phase: 'stopped', message: expect.stringContaining('Connect it again') }); expect((await w.owner.ok(w.owner.get('/sales'))).total).toBe(before); await w.end();
  }, 60_000);
  it('on the website is noticed too', async () => {
    const w = await start(); if (w.site.database) return void (await w.end()); await w.site.stop(); const old = `${w.site.dir}-old`; fs.cpSync(w.site.dir, old, { recursive: true }); await w.site.start(); w.owner.base = w.site.base; await w.sell(); await settled(w.till);
    await w.site.stop(); fs.rmSync(w.site.dir, { recursive: true }); fs.renameSync(old, w.site.dir); await w.site.start(); w.owner.base = w.site.base; await w.sell(); await w.till.post('/link/now'); expect(await link(w.till)).toMatchObject({ phase: 'stopped', message: expect.stringContaining('taken back to an earlier state') }); await w.end();
  }, 60_000);
});
