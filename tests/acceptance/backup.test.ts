import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IN_DATABASE, PASSWORD, ROOT, Server, tempDir, uid, type Client } from '../support/server.ts';

describe.skipIf(IN_DATABASE)('Backups, restore and the command line (A21, A24)', () => {
  const s = new Server(); let a: Client; let sale: any; const out = tempDir('restored'); fs.rmSync(out, { recursive: true });
  const cli = (args: string[], o: { env?: object; input?: string } = {}) => { const r = spawnSync(process.execPath, [path.join(ROOT, 'dist/api/cli.mjs'), ...args], { cwd: ROOT, input: o.input ?? '', encoding: 'utf8', env: { PATH: process.env.PATH!, HOME: process.env.HOME!, POS_DATA_DIR: s.dir, POS_BACKUP_KEY_FILE: s.keyFile, ...o.env } }); return { code: r.status, text: `${r.stdout}${r.stderr}` }; };
  beforeAll(async () => { await s.start(); a = await s.setup(); await a.import('b.xlsx', fs.readFileSync('templates/POS-Product-Import.xlsx'), { sheet: 'Examples' }); const sh = await a.openShift(); const v = await a.scan('TEE-BLK-M'); sale = (await a.ok(a.sell(a.cart([{ variantId: v.id, qty: 2 }]), sh.id))).receipt; await a.ok(a.post('/returns', { saleId: sale.id, lines: [{ saleLineId: sale.lines[0].id, qty: 1, disposition: 'damaged' }], reason: 'Torn seam', registerId: 'reg_01', shiftId: sh.id, approvalIds: [] }, uid())); }); afterAll(async () => { await s.destroy(); fs.rmSync(out, { recursive: true, force: true }); });

  it('A21 restores a live backup into an empty folder with the same totals', async () => {
    const b = await a.ok(a.post('/backups')); const drill = await a.ok(a.post(`/backups/${b.name}/verify`)); expect(drill).toMatchObject({ problems: [], units: 43, sales: 1, returns: 1, variants: 7 }); const file = path.join(s.dir, 'backups', b.name); const raw = fs.readFileSync(file); expect(raw.includes(Buffer.from('TEE-BLK-M'))).toBe(false); expect(raw.includes(Buffer.from('commits/'))).toBe(false);
    const r = cli(['restore', file, '--to', out]); expect(r.code).toBe(0); expect(r.text).toContain(drill.lastChecksum); const t = new Server(out); t.keyFile = s.keyFile;
    try { await t.start(); expect((await fetch(`${t.base}/api/v1/auth/me`, { headers: { cookie: a.cookie } })).status).toBe(401); const c = await t.admin(); for (const u of ['/reports/stock-value?pageSize=200', '/reports/sales', '/reports/movements', `/sales/${sale.id}/receipt`]) expect(await c.ok(c.get(u))).toEqual(await a.ok(a.get(u))); expect((await c.ok(c.post('/system/check'))).ok).toBe(true); } finally { await t.stop(); }
    expect(cli(['restore', file, '--to', out]).text).toMatch(/not empty/); expect(cli(['restore', file, '--to', s.dir]).code).toBe(1);
  });
  it('A21 refuses a damaged backup, a wrong key and an unsafe name', async () => {
    const list = await a.ok(a.get('/backups')); const file = path.join(s.dir, 'backups', list.backups[0].name); const bad = `${s.dir}-bad.rposbak`; const raw = fs.readFileSync(file); raw[Math.floor(raw.length / 2)]! ^= 1; fs.writeFileSync(bad, raw); const to = `${out}-x`; const r = cli(['restore', bad, '--to', to]); expect(r.code).toBe(1); expect(r.text).toMatch(/damaged/); expect(fs.existsSync(to)).toBe(false); fs.rmSync(bad); const key = `${s.dir}-wrong.key`; fs.writeFileSync(key, 'ab'.repeat(32)); expect(cli(['restore', file, '--to', to], { env: { POS_BACKUP_KEY_FILE: key } }).code).toBe(1); fs.rmSync(key); expect((await a.get('/backups/..%2f..%2fetc%2fpasswd/file')).status).toBe(404);
  });
  it('verifies and backs up from the command line while the server runs', () => { const v = cli(['verify']); expect(v.code).toBe(0); expect(v.text).toContain('all stock balances agree'); const b = cli(['backup', '--to', `${out}-b`]); expect(b.code).toBe(0); fs.rmSync(`${out}-b`, { recursive: true }); expect(cli(['create-admin', '--username', 'two'], { input: PASSWORD }).text).toMatch(/already owns/); });
  it('never shows the password on the screen, and asks for it twice', async () => {
    // "script" gives the command a real terminal, as when a person types.
    const typed = (dir: string, second: string) => new Promise<{ code: number | null; text: string }>((done) => { const p = spawn('script', ['-qefc', `"${process.execPath}" dist/api/cli.mjs create-admin --username boss --dir "${dir}"`, '/dev/null'], { cwd: ROOT, env: { PATH: process.env.PATH!, HOME: process.env.HOME!, POS_DATA_DIR: dir, POS_BACKUP_KEY_FILE: `${dir}.key` } }); let text = ''; let step = 0; p.stdout.on('data', (d) => { text += d; if (step === 0 && text.includes('Password:')) { step = 1; p.stdin.write(`${PASSWORD}\r`); } if (step === 1 && text.includes('The same again:')) { step = 2; p.stdin.write(`${second}\r`); } }); p.on('close', (code) => done({ code, text })); });
    const dir = tempDir('typed'); try { const wrong = await typed(dir, `${PASSWORD}x`); expect(wrong.text).toContain('not the same'); expect(wrong.code).toBe(1); const right = await typed(dir, PASSWORD); expect(right.text).toContain('Admin boss created'); expect(right.code).toBe(0); expect(wrong.text + right.text).not.toContain(PASSWORD); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
  it('creates the first admin from the command line and keeps demo data away from live data', async () => {
    const dir = tempDir('cli'); fs.rmSync(dir, { recursive: true }); expect(cli(['create-admin', '--username', 'boss'], { input: 'short', env: { POS_DATA_DIR: dir } }).code).toBe(1); expect(cli(['create-admin', '--username', 'boss', '--name', 'Boss'], { input: PASSWORD, env: { POS_DATA_DIR: dir } }).code).toBe(0); const t = new Server(dir); try { await t.start(); expect(t.code).toBe(''); const c = t.client(); await c.login('boss'); expect(c.me.pendingTax).toBe(true); } finally { await t.stop(); }
    expect(cli(['seed-demo']).code).toBe(1); expect(cli(['seed-demo', '--dir', s.dir]).code).toBe(1); expect(cli(['seed-demo', '--dir', dir]).text).toMatch(/not empty/); const demo = `${dir}-demo`; const d = cli(['seed-demo', '--dir', demo]); expect(d.code).toBe(0); expect(d.text).toMatch(/variants\s+7/); fs.rmSync(dir, { recursive: true }); fs.rmSync(demo, { recursive: true });
  });
  it('keeps the backup and clears old ones when the second folder cannot be written', async () => {
    const t = new Server(); const wall = `${t.dir}-not-a-folder`; fs.writeFileSync(wall, ''); const files = () => fs.readdirSync(path.join(t.dir, 'backups'));
    try {
      await t.start({ POS_BACKUP_COPY_DIR: path.join(wall, 'copy') }); const c = await t.setup(); const st = await c.ok(c.get('/settings')); await c.ok(c.patch('/settings', { backups: { ...st.backups, keep: 1 }, expectedVersion: st.version }));
      const one = await c.ok(c.post('/backups')); expect(one).toMatchObject({ copied: false, problem: expect.stringMatching(/could not be copied/) }); const two = await c.ok(c.post('/backups')); expect(files()).toEqual([two.name]); expect((await c.ok(c.get('/backups'))).last).toMatchObject({ ok: false, at: two.at });
      const copies = `${t.dir}-copies`; await t.restart({ POS_BACKUP_COPY_DIR: copies }); const d = await t.admin(); const ok = await d.ok(d.post('/backups')); expect(ok).toMatchObject({ copied: true, problem: null }); expect(fs.readFileSync(path.join(copies, ok.name)).equals(fs.readFileSync(path.join(t.dir, 'backups', ok.name)))).toBe(true); expect((await d.ok(d.get('/backups'))).last.ok).toBe(true); fs.rmSync(copies, { recursive: true });
    } finally { await t.destroy(); fs.rmSync(wall, { force: true }); }
  });
  it('sends live change notices without business data', async () => {
    const r = await fetch(`${s.base}/api/v1/events`, { headers: { cookie: a.cookie } }); const rd = r.body!.getReader(); const text = async () => new TextDecoder().decode((await rd.read()).value); expect(await text()).toContain('event: hello'); const v = await a.scan('TOTE-STD'); const w = await a.ok(a.get(`/variants/${v.id}`)); await a.ok(a.patch(`/variants/${v.id}`, { priceMinor: 46_000, expectedVersion: w.version })); const t = await text(); expect(t).toContain('variants'); expect(t).not.toContain('TOTE'); await rd.cancel();
  });
});
