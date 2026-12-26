import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadTestRows, csvText } from '../../apps/api/src/services/examples.ts';
import { TEMPLATE_HEADERS } from '@pos/domain';
import { IN_DATABASE, ROOT, Server, tempDir, uid, type Client } from '../support/server.ts';

const FILE = 'product_code,product_name,sku,price,cost,opening_qty\nBOX,Box,BOX,100,40,10'; const commits = (dir: string) => fs.readdirSync(path.join(dir, 'commits'), { recursive: true }).map(String).filter((f) => f.endsWith('.json')).sort();
const seeded = async (s: Server) => { await s.start(); const a = await s.setup(); await a.import('b.csv', FILE); const sh = await a.openShift(); return { a, sh }; };

describe('A19 killed at the worst moments', () => {
  for (const point of ['before-publish', 'after-publish', 'before-ack'] as const) {
    it.concurrent(`a sale killed ${point} is either whole or absent, and the retry settles it`, async ({ expect: ex }) => {
      const s = new Server(); try {
        const { sh } = await seeded(s); await s.restart({ POS_FAULT: `${point}/sale` }); let a = await s.admin(); const q = await a.ok(a.quote(a.cart([{ variantId: (await a.scan('BOX')).id, qty: 3 }]))); const key = uid(); await ex(a.post('/sales', a.saleBody(q, sh.id), key)).rejects.toThrow(); await s.start(); a = await s.admin(); const landed = point !== 'before-publish';
        const st = await a.ok(a.get(`/operations/${key}?op=sale`)); ex(st.status).toBe(landed ? 'COMMITTED' : 'NOT_RECORDED'); ex((await a.scan('BOX')).available).toBe(landed ? 7 : 10); ex((await a.ok(a.get('/sales'))).total).toBe(landed ? 1 : 0); ex((await a.ok(a.post('/system/check'))).ok).toBe(true);
        const again = await a.post('/sales', a.saleBody(landed ? q : await a.ok(a.quote(a.cart([{ variantId: (await a.scan('BOX')).id, qty: 3 }]))), sh.id), key); ex(again.status).toBe(200); ex((await a.scan('BOX')).available).toBe(7); ex((await a.ok(a.get('/sales'))).total).toBe(1);
      } finally { await s.destroy(); }
    });
    it.concurrent(`a 10,000-row import killed ${point} never leaves part of a file`, async ({ expect: ex }) => {
      const s = new Server(); try {
        await s.start({ POS_FAULT: `${point}/import.commit` }); let a = await s.setup(); const file = csvText(TEMPLATE_HEADERS, loadTestRows()); const p = await a.ok(a.check('t.csv', file)); ex(p.counts).toMatchObject({ errors: 0, variantsCreated: 10_000, openingUnits: 45_000 }); const key = uid(); const body = { previewId: p.previewId, acknowledgeWarnings: true }; await ex(a.post(`/imports/${p.id}/commit`, body, key)).rejects.toThrow(); await s.start(); a = await s.admin(); const landed = point !== 'before-publish'; const n = (await a.ok(a.post('/variants/query', { filter: {} }))).total; ex(n).toBe(landed ? 10_000 : 0);
        if (!landed) { if (!IN_DATABASE) ex(fs.readdirSync(path.join(s.dir, 'payloads'))).toEqual([]); await a.import('t.csv', file, {}, key); } else { const q = await a.ok(a.check('t.csv', file)); ex(q.prior).not.toBeNull(); } ex((await a.ok(a.post('/variants/query', { filter: {} }))).total).toBe(10_000); const w = await a.scan('BC00010000'); ex(w).toMatchObject({ sku: 'TEST-10000', available: 9, priceMinor: 282_000, optionText: 'Mustard / 5XL / Bamboo / Longline' }); ex((await a.ok(a.post('/system/check'))).ok).toBe(true);
      } finally { await s.destroy(); }
    });
  }
});

describe.skipIf(IN_DATABASE)('A20 storage trouble', () => {
  const s = new Server(); let a: Client; let sh: any; beforeAll(async () => { ({ a, sh } = await seeded(s)); }); afterAll(() => s.destroy());
  it('refuses a second server on the same data', async () => { const other = new Server(s.dir); await expect(other.start()).rejects.toMatchObject({ exitCode: 3 }); expect(JSON.stringify(other.log)).toMatch(/already owns/); expect((await a.get('/health/ready')).status).toBe(200); });
  it('falls back from a damaged checkpoint and replays the journal', async () => {
    await a.ok(a.sell(a.cart([{ variantId: (await a.scan('BOX')).id }]), sh.id)); await s.stop(); const dir = path.join(s.dir, 'snapshots'); const newest = fs.readdirSync(dir).sort().at(-1)!; const f = path.join(dir, newest, fs.readdirSync(path.join(dir, newest)).find((x) => x.startsWith('sales'))!); fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('BOX', 'BAX')); await s.start(); expect(JSON.stringify(s.log)).toMatch(/was not usable/); a = await s.admin(); expect((await a.scan('BOX')).available).toBe(9); expect((await a.ok(a.post('/system/check'))).ok).toBe(true);
  });
  it('stops, keeps the evidence and names the file when history is damaged or missing', async () => {
    const base = tempDir('dmg'); fs.rmSync(base, { recursive: true }); await s.stop(); fs.cpSync(s.dir, base, { recursive: true }); await s.start(); a = await s.admin(); const list = commits(base); const broken: [string, () => void][] = [
      ['altered commit', () => { const f = path.join(base, 'commits', list[list.length - 2]!); fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('"op":"', '"op":"x')); }], ['missing commit', () => fs.rmSync(path.join(base, 'commits', list[3]!))], ['missing payload', () => fs.rmSync(path.join(base, 'payloads', fs.readdirSync(path.join(base, 'payloads'))[0]!), { recursive: true })], ['no history at all', () => fs.rmSync(path.join(base, 'commits'), { recursive: true })]];
    for (const [what, harm] of broken) {
      fs.rmSync(base, { recursive: true, force: true }); await a.get('/health/live'); fs.cpSync(s.dir, base, { recursive: true, filter: (x) => !x.includes('/snapshots/') }); harm(); const t = new Server(base); try { await t.start(); const c = t.client(); const h = await c.get('/health/ready'); expect([what, h.status, h.body.status]).toEqual([what, 503, 'recovery-incident']); const r = await c.get('/setup/status'); expect(r.code).toBe('RECOVERY_INCIDENT'); expect(r.body.details.file.length).toBeGreaterThan(3); expect(r.body.details.fix).toMatch(/[Rr]estore/); expect((await c.post('/setup', {})).status).toBe(503); } finally { await t.stop('SIGKILL'); }
    } fs.rmSync(base, { recursive: true, force: true });
  });
  it('reports a write that the system denies and changes nothing', async () => {
    const box = (await a.scan('BOX')).id; const q = await a.ok(a.quote(a.cart([{ variantId: box }]))); const before = (await a.scan('BOX')).available; const last = path.join(s.dir, 'commits', path.dirname(commits(s.dir).at(-1)!)); const locked = spawnSync('chattr', ['+i', last]).status === 0; if (!locked) { fs.renameSync(last, `${last}.away`); fs.writeFileSync(last, ''); }
    try { const r = await a.post('/sales', a.saleBody(q, sh.id), uid()); expect(r.status).toBe(503); expect(r.body.message).toMatch(/Nothing was changed/); expect((await a.scan('BOX')).available).toBe(before); } finally { if (locked) execFileSync('chattr', ['-i', last]); else { fs.rmSync(last); fs.renameSync(`${last}.away`, last); } } await a.ok(a.sell(a.cart([{ variantId: box }]), sh.id)); expect((await a.scan('BOX')).available).toBe(before - 1);
  });
  it('a really full disk stops writing, says so, and recovers when space returns', async (ctx) => {
    const mnt = tempDir('small'); if (spawnSync('mount', ['-t', 'tmpfs', '-o', 'size=24m', 'tmpfs', mnt]).status !== 0) return ctx.skip(); const t = new Server(path.join(mnt, 'store')); t.keyFile = path.join(tempDir('key'), 'k');
    try { const { a: b, sh: x } = await seeded(t); const box = (await b.scan('BOX')).id; await b.ok(b.sell(b.cart([{ variantId: box }]), x.id)); spawnSync('sh', ['-c', `head -c 40m /dev/zero > ${mnt}/filler`]); const r = await b.sell(b.cart([{ variantId: box }]), x.id); expect([r.status, r.code]).toEqual([503, 'DISK_FULL']); expect((await b.get('/health/ready')).body.status).toBe('disk-full'); expect((await b.scan('BOX')).available).toBe(9); fs.rmSync(`${mnt}/filler`); await b.ok(b.sell(b.cart([{ variantId: box }]), x.id)); await t.restart({}, 'SIGKILL'); const c = await t.admin(); expect((await c.scan('BOX')).available).toBe(8); expect((await c.ok(c.post('/system/check'))).ok).toBe(true); } finally { await t.stop('SIGKILL'); spawnSync('umount', [mnt]); fs.rmSync(mnt, { recursive: true, force: true }); }
  });
  it('keeps data files private', () => { expect(fs.statSync(s.dir).mode & 0o077).toBe(0); const f = path.join(s.dir, 'commits', commits(s.dir)[0]!); expect(fs.statSync(f).mode & 0o077).toBe(0); expect(ROOT).not.toContain(s.dir); });
});
