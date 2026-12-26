import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { csvText, loadTestRows } from '../../apps/api/src/services/examples.ts';
import { TEMPLATE_HEADERS } from '@pos/domain';
import { Database } from '../support/database.ts';
import { Client, PASSWORD, ROOT, Server, tempDir, uid } from '../support/server.ts';

/** Stores kept in a Turso database. The host may run several copies of the server at once and stop any of them at any time. */
const FILE = 'product_code,product_name,sku,price,cost,opening_qty\nBOX,Box,BOX,100,40,10\nCUP,Cup,CUP,50,20,30\nLAST,Last one,LAST,900,300,1';
const COMMIT = /INSERT INTO pos_commits/;
const copy = (db: Database, env: Record<string, string> = {}) => { const s = new Server(tempDir('copy'), env); s.database = db; return s; };
/** The same signed-in browser, whose next request happens to reach another copy of the server. */
const via = (c: Client, s: Server) => { const x = new Client(s.base); x.cookie = c.cookie; x.csrf = c.csrf; x.me = c.me; return x; };
const world = async (n = 2) => {
  const db = await new Database().start(); const s = Array.from({ length: n }, () => copy(db)); await s[0]!.start(); const a = await s[0]!.setup(); await a.import('b.csv', FILE); const sh = await a.openShift(); a.me = await a.ok(a.get('/auth/me')); for (const x of s.slice(1)) await x.start();
  return { db, s, a, sh, all: s.map((x) => via(a, x)), end: async () => { for (const x of s) await x.destroy(); await db.stop(); } };
};
type World = Awaited<ReturnType<typeof world>>;
const cli = (db: Database, args: string[], o: { env?: object; input?: string } = {}) => new Promise<{ code: number | null; text: string }>((done) => {
  const p = spawn(process.execPath, [path.join(ROOT, 'dist/api/cli.mjs'), ...args], { cwd: ROOT, env: { PATH: process.env.PATH!, HOME: process.env.HOME!, POS_DATA_DIR: '/nonexistent/pos', POS_BACKUP_KEY_FILE: '/nonexistent/key', ...db.env, ...o.env } }); let text = ''; p.stdout.on('data', (d) => { text += d; }); p.stderr.on('data', (d) => { text += d; }); p.stdin.end(o.input ?? ''); p.on('close', (code) => done({ code, text }));
});

describe('Several copies of the server on one database', () => {
  let w: World; let a: Client; let b: Client; const id = async (sku: string) => (await a.scan(sku)).id as string;
  beforeAll(async () => { w = await world(); [a, b] = w.all as [Client, Client]; }); afterAll(() => w.end());

  it('shows at once in one copy what another has recorded, with the same sign-in', async () => {
    const box = await id('BOX'); expect((await b.scan('BOX')).available).toBe(10); const r = await b.ok(b.sell(b.cart([{ variantId: box, qty: 2 }]), w.sh.id)); expect((await a.scan('BOX')).available).toBe(8); expect((await a.ok(a.get(`/sales/${r.receipt.id}/receipt`))).number).toBe(r.receipt.number);
    expect((await a.ok(a.get('/auth/me'))).store).toBe('database'); expect(w.s.map((x) => fs.readdirSync(x.dir))).toEqual([[], []]);
  });
  it('sells the last item once when two tills press Pay together', async () => {
    const last = await id('LAST'); const [qa, qb] = await Promise.all([a.ok(a.quote(a.cart([{ variantId: last }]))), b.ok(b.quote(b.cart([{ variantId: last }])))]); const r = await Promise.all([a.post('/sales', a.saleBody(qa, w.sh.id), uid()), b.post('/sales', b.saleBody(qb, w.sh.id), uid())]);
    expect(r.map((x) => x.status).sort()).toEqual([200, 409]); expect((await a.scan('LAST')).available).toBe(0); expect((await b.scan('LAST')).available).toBe(0);
  });
  it('keeps numbers and stock exact while both copies sell as fast as they can', async () => {
    const cup = await id('CUP'); w.db.delay = 3; const before = (await a.ok(a.get('/sales'))).total; const rs = await Promise.all(Array.from({ length: 40 }, (_, i) => { const c = i % 2 ? a : b; return c.sell(c.cart([{ variantId: cup }]), w.sh.id); })); w.db.delay = 0;
    const won = rs.filter((x) => x.status === 200); expect(won.length).toBe(30); expect(new Set(rs.filter((x) => x.status !== 200).map((x) => x.status))).toEqual(new Set([409])); const numbers = won.map((x) => Number(/(\d+)$/.exec(x.body.receipt.number)![1])).sort((x, y) => x - y); expect(numbers).toEqual(Array.from({ length: 30 }, (_, i) => numbers[0]! + i));
    for (const c of [a, b]) { expect((await c.scan('CUP')).available).toBe(0); expect((await c.ok(c.get('/sales'))).total).toBe(before + 30); expect((await c.ok(c.post('/system/check'))).ok).toBe(true); }
  });
  it('gives one receipt when the same request reaches both copies', async () => {
    const q = await a.ok(a.quote(a.cart([{ variantId: await id('BOX') }]))); const key = uid(); const before = (await a.scan('BOX')).available; const [x, y] = await Promise.all([a.post('/sales', a.saleBody(q, w.sh.id), key), b.post('/sales', b.saleBody(q, w.sh.id), key)]);
    expect([x.status, y.status]).toEqual([200, 200]); expect(x.body.receipt.id).toBe(y.body.receipt.id); expect((await b.scan('BOX')).available).toBe(before - 1);
  });
  it('accepts an approval given through another copy, once', async () => {
    await a.ok(a.post('/registers', { code: '02', name: 'Register 2', locationId: 'MAIN' })); const reg = (await a.ok(a.get('/locations'))).registers[1].id; await w.s[0]!.addCashier(a, 'cash1', [reg]); const c = w.s[0]!.client(); await c.login('cash1'); const shift = await c.openShift(); const d = via(c, w.s[1]!); const cart = c.cart([{ variantId: await id('BOX'), discount: { type: 'PERCENT', value: 3000 } }], { reason: 'Loyal customer' });
    const q = await c.ok(c.quote(cart)); expect(q.needs[0].action).toBe('DISCOUNT'); const ap = await c.ok(c.post('/approvals', { username: 'owner', password: PASSWORD, action: 'DISCOUNT', subject: q.fingerprint, reason: 'Agreed' })); const same = await d.ok(d.quote(cart));
    const both = await Promise.all([c.post('/sales', c.saleBody(q, shift.id, { approvalIds: [ap.id] }), uid()), d.post('/sales', d.saleBody(same, shift.id, { approvalIds: [ap.id] }), uid())]); expect(both.map((x) => x.code || x.status).sort()).toEqual([200, 'APPROVAL_EXPIRED']);
    const q2 = await d.ok(d.quote(cart)); const ap2 = await c.ok(c.post('/approvals', { username: 'owner', password: PASSWORD, action: 'DISCOUNT', subject: q2.fingerprint, reason: 'Agreed' })); expect((await d.post('/sales', d.saleBody(q2, shift.id, { approvalIds: [ap2.id] }), uid())).status).toBe(200); expect((await d.post('/catalog/review-requests', { code: 'X1' })).status).toBeLessThan(300);
  });
  it('keeps previews, selections and images for whichever copy is asked next', async () => {
    const p = await a.ok(a.check('more.csv', 'product_code,product_name,sku,price,cost,opening_qty\nPEN,Pen,PEN,30,10,5')); expect((await b.ok(b.get(`/imports/${p.id}/preview`))).items.length).toBe(1); const r = await b.ok(b.post(`/imports/${p.id}/commit`, { previewId: p.previewId, acknowledgeWarnings: true }, uid())); expect(r.counts.variantsCreated).toBe(1); expect((await a.scan('PEN')).available).toBe(5);
    const sel = await a.ok(a.post('/variant-selections', { filter: {} })); const pre = await b.ok(b.post('/prices/preview', { selectionId: sel.selectionId, change: { price: { type: 'ADD', value: 100 } } })); expect(pre.affected).toBe(sel.count); expect(await a.ok(a.post('/prices/commit', { previewId: pre.previewId }, uid()))).toEqual({ changed: sel.count }); expect((await b.scan('PEN')).priceMinor).toBe(3100);
    const png = await sharp({ create: { width: 700, height: 500, channels: 3, background: '#a03020', noise: { type: 'gaussian', mean: 120, sigma: 60 } } }).png().toBuffer(); const m = await b.ok(b.call('POST', '/media', png)); const get = async (c: Client) => { const x = await c.get(`/media/${m.id}?size=full`); expect(x.status).toBe(200); return x.raw; }; expect((await get(a)).equals(await get(b))).toBe(true); expect((await sharp(await get(a)).metadata()).width).toBe(700);
  });
  it('tells pages what changed, in the answer itself and when they ask', async () => {
    const since = (await a.ok(a.get('/changes'))).seq; const r = await b.sell(b.cart([{ variantId: await id('BOX') }]), w.sh.id); const own = r.headers.get('x-pos-changes')!; expect(own).toMatch(/^\d+-\d+ .*balances/); const c = await a.ok(a.get(`/changes?since=${since}`)); expect(c.topics).toEqual(expect.arrayContaining(['sales', 'balances'])); expect(JSON.stringify(c)).not.toContain('BOX');
    expect(await a.ok(a.get(`/changes?since=${c.seq}`))).toEqual({ seq: c.seq, topics: [] }); expect((await b.ok(b.get('/changes?since=1'))).topics).toBeNull(); expect((await a.ok(a.get(`/changes?since=${c.seq + 50}`))).topics).toBeNull(); expect((await a.get('/events')).code).toBe('ASK_INSTEAD');
    const cash = w.s[1]!.client(); await cash.login('cash1'); expect((await cash.ok(cash.get(`/changes?since=${since}`))).topics).not.toContain('sales');
  });
  it('counts wrong passwords across copies', async () => {
    const [x, y] = w.s.map((s) => s.client()) as [Client, Client]; const codes: string[] = []; for (let i = 0; i < 6; i++) codes.push((await (i % 2 ? x : y).post('/auth/login', { username: 'nobody', password: 'wrong-password' })).code); expect(codes.slice(0, 4)).toEqual(Array(4).fill('BAD_LOGIN')); expect(codes[5]).toBe('TOO_MANY_ATTEMPTS'); expect(JSON.stringify(w.db.all('SELECT * FROM pos_attempts'))).not.toMatch(/nobody|127\.0/); w.db.db.exec('DELETE FROM pos_attempts');
  });
  it('locks an idle till, but not one that was busy on another copy', async () => {
    const t = copy(w.db); try { await t.start(); expect((await via(a, t).get('/auth/me')).body.locked).toBe(false); await t.stop(); w.db.db.exec("UPDATE pos_seen SET seen = seen - 7200000"); await t.start(); expect((await via(a, t).get('/auth/me')).body.locked).toBe(true); } finally { await t.destroy(); }
  });
});

describe('Trouble with the database', () => {
  let w: World; let a: Client; let box = ''; beforeAll(async () => { w = await world(1); a = w.all[0]!; box = (await a.scan('BOX')).id; }); afterAll(() => w.end()); const left = async () => (await a.scan('BOX')).available as number; const bodyFor = async () => a.saleBody(await a.ok(a.quote(a.cart([{ variantId: box }]))), w.sh.id);

  it('records a sale once when the answer is lost on the way', async () => { const n = await left(); const body = await bodyFor(); w.db.trouble('lose-answer', COMMIT, 2); const r = await a.post('/sales', body, uid()); expect(r.status).toBe(200); expect(await left()).toBe(n - 1); });
  it('says that it does not know, and finds the sale when asked again', async () => {
    const n = await left(); const body = await bodyFor(); const key = uid(); w.db.trouble('lose-answer', COMMIT, 4); const r = await a.post('/sales', body, key); expect([r.status, r.code]).toEqual([503, 'UNCERTAIN']); expect((await a.ok(a.get(`/operations/${key}?op=sale`))).status).toBe('COMMITTED'); const again = await a.ok(a.post('/sales', body, key)); expect(again.receipt.number).toBeTruthy(); expect(await left()).toBe(n - 1);
  });
  it('can settle a request for good, so one that arrives late is never recorded', async () => {
    const n = await left(); const body = await bodyFor(); const key = uid(); w.db.trouble('late', COMMIT, 4); expect((await a.post('/sales', body, key)).code).toBe('UNCERTAIN'); expect((await a.ok(a.get(`/operations/${key}?op=sale`))).status).toBe('NOT_RECORDED'); expect((await a.ok(a.post(`/operations/${key}/close`, { op: 'sale' }))).status).toBe('CLOSED');
    await new Promise((r) => setTimeout(r, 700)); expect(await left()).toBe(n); expect((await a.post('/sales', body, key)).code).toBe('IDEMPOTENCY_REUSE'); const done = await a.ok(a.post('/sales', await bodyFor(), uid())); expect(done.receipt.number).toBeTruthy(); expect(await left()).toBe(n - 1);
    const kept = uid(); const sale = await a.ok(a.post('/sales', await bodyFor(), kept)); expect(await a.ok(a.post(`/operations/${kept}/close`, { op: 'sale' }))).toMatchObject({ status: 'COMMITTED', receipt: { number: sale.receipt.number } });
  });
  it('refuses work while the database is away and carries on by itself afterwards', async () => {
    const n = await left(); const body = await bodyFor(); w.db.trouble('lose-request', /./, 1000); expect(await a.post('/sales', body, uid())).toMatchObject({ status: 503, code: 'DATABASE' }); expect((await a.get('/catalog/resolve?code=BOX')).status).toBe(503); expect((await a.get('/health/live')).status).toBe(200); w.db.calm(); expect(await left()).toBe(n); await a.ok(a.post('/sales', body, uid())); expect(await left()).toBe(n - 1);
  });
  it('starts while the database is away, says so, and opens when it is back', async () => {
    const t = copy(w.db); try { w.db.trouble('lose-request', /./, 1000); await t.start(); const c = via(a, t); expect(await c.get('/health/ready')).toMatchObject({ status: 503, body: { status: 'database-down' } }); expect((await c.get('/auth/me')).code).toBe('DATABASE'); w.db.calm(); await expect.poll(async () => (await c.get('/health/ready')).status, { timeout: 8000, interval: 300 }).toBe(200); expect((await c.scan('BOX')).available).toBe(await left()); } finally { w.db.calm(); await t.destroy(); }
  });
  it('names a wrong access key without showing it', async () => { const t = copy(w.db, { TURSO_AUTH_TOKEN: 'wrong-secret-key' }); try { await t.start(); const h = await t.client().get('/setup/status'); expect(h).toMatchObject({ status: 503, code: 'DATABASE' }); expect(h.body.message).toMatch(/access token.*TURSO_AUTH_TOKEN/); expect(JSON.stringify([h.body, t.log])).not.toContain('wrong-secret-key'); } finally { await t.destroy(); } });
  it('changes nothing when the database refuses writes, and still shows what is there', async () => { const n = await left(); const body = await bodyFor(); w.db.trouble('blocked', COMMIT, 1); const r = await a.post('/sales', body, uid()); expect([r.status, r.code]).toEqual([503, 'WRITE_FAILED']); expect(r.body.message).toMatch(/Nothing was changed/); expect(await left()).toBe(n); });
  it('stays closed on a preview site and writes nothing there', async () => {
    const empty = await new Database().start(); const t = copy(empty, { VERCEL: '1', VERCEL_ENV: 'preview' }); try { await t.start(); expect((await t.client().get('/setup/status')).code).toBe('PREVIEW_SITE'); expect((await t.client().get('/health/ready')).body.status).toBe('preview-site'); expect(empty.requests).toBe(0); await t.restart({ VERCEL_ENV: 'production' }); expect((await t.client().get('/setup/status')).body).toMatchObject({ needsSetup: true, temporary: false, store: 'database' }); await t.restart({ POS_PREVIEW_DATABASE: '1' }); expect((await t.client().get('/setup/status')).status).toBe(200); } finally { await t.destroy(); await empty.stop(); }
  });
  it('refuses half a configuration', async () => { const t = new Server(tempDir('half'), { TURSO_DATABASE_URL: 'libsql://example.invalid' }); await expect(t.start()).rejects.toThrow(/TURSO_AUTH_TOKEN is missing/); await t.destroy(); });
});

describe('Starting again, and history that is damaged', () => {
  let w: World; let a: Client; const s = () => w.s[0]!; beforeAll(async () => { w = await world(1); a = w.all[0]!; }); afterAll(() => w.end());
  const health = async (c: Client) => { const h = await c.get('/health/ready'); return [h.status, h.body.status]; }; const snapshotOf = () => { const f = path.join(tempDir('dbfile'), 'x.db'); w.db.db.exec(`VACUUM INTO '${f}'`); return f; };
  const fromFile = async (f: string) => { const d = await new Database().start(); d.db.exec(`ATTACH '${f}' AS x`); for (const t of d.all("SELECT name, sql FROM x.sqlite_master WHERE type = 'table'")) { d.db.exec(String(t.sql)); d.db.exec(`INSERT INTO main.${t.name} SELECT * FROM x.${t.name}`); } d.db.exec('DETACH x'); return d; };

  it('finds everything again after being killed, from a checkpoint and the entries after it', async () => {
    const opened = () => s().log.find((x) => x.msg === 'Store opened'); const same = async () => { a = via(a, s()); expect((await a.scan('BC00010000')).available).toBe(9); expect((await a.scan('BOX')).available).toBe(9); expect((await a.ok(a.post('/system/check'))).ok).toBe(true); };
    await a.import('t.csv', csvText(TEMPLATE_HEADERS, loadTestRows())); expect(w.db.all('SELECT count(*) AS n FROM pos_checkpoints')[0]!.n).toBe(0); await s().restart({}, 'SIGKILL'); expect(opened()).toMatchObject({ snapshot: 0 }); a = via(a, s());
    await a.ok(a.get('/changes')); expect(w.db.all('SELECT count(*) AS n FROM pos_checkpoints')[0]!.n).toBe(1); await a.ok(a.sell(a.cart([{ variantId: (await a.scan('BOX')).id }]), w.sh.id)); await s().restart({}, 'SIGKILL'); expect(opened().snapshot).toBeGreaterThan(3); expect(opened().replayed).toBe(1); await same();
    w.db.db.exec("UPDATE pos_blobs SET body = zeroblob(length(body)) WHERE kind = 'checkpoint' AND id LIKE '%/variants-1'"); await s().restart({}, 'SIGKILL'); expect(JSON.stringify(s().log)).toMatch(/was not usable/); expect(opened()).toMatchObject({ snapshot: 0 }); await same();
  });
  it('closes the store and creates nothing new when history is altered or missing', async () => {
    const f = snapshotOf(); const n = Number(w.db.all('SELECT max(seq) AS n FROM pos_commits')[0]!.n);
    const broken: [string, string][] = [['altered', "UPDATE pos_commits SET body = replace(body, '\"op\":\"', '\"op\":\"x') WHERE seq = 3"], ['gap', 'DELETE FROM pos_commits WHERE seq = 4'], ['start missing', 'DELETE FROM pos_commits WHERE seq <= 2'], ['payload', "DELETE FROM pos_blobs WHERE kind = 'payload' AND id = (SELECT min(id) FROM pos_blobs WHERE kind = 'payload')"], ['no commits', 'DELETE FROM pos_commits'], ['no table', 'DROP TABLE pos_commits']];
    await Promise.all(broken.map(async ([what, sql]) => { const d = await fromFile(f); d.db.exec('DELETE FROM pos_checkpoints'); d.db.exec(sql); const before = d.all('SELECT count(*) AS n FROM pos_blobs')[0]!.n; const t = copy(d); try { await t.start(); const c = t.client(); expect([what, ...(await health(c))]).toEqual([what, 503, 'recovery-incident']); const r = await c.get('/setup/status'); expect(r.code).toBe('RECOVERY_INCIDENT'); expect(r.body.details.fix).toMatch(/earlier state|backup/); expect((await c.post('/setup', {})).status).toBe(503); expect(d.all('SELECT count(*) AS n FROM pos_blobs')[0]!.n).toBe(before); if (what === 'no commits') expect(d.all('SELECT count(*) AS n FROM pos_commits')[0]!.n).toBe(0); } finally { await t.destroy(); await d.stop(); } }));
    expect(n).toBeGreaterThan(5);
  });
  it('follows when the database is taken back to an earlier state, even if others have already sold more', async () => {
    const d = await fromFile(snapshotOf()); const x = copy(d); const y = copy(d); try {
      await x.start(); const c = via(a, x); const box = (await c.scan('BOX')).id; const n = (await c.scan('BOX')).available; const at = (await c.ok(c.get('/changes'))).seq; for (let i = 0; i < 3; i++) await c.ok(c.sell(c.cart([{ variantId: box }]), w.sh.id)); const seen = (await c.ok(c.get('/changes'))).seq;
      d.db.prepare('DELETE FROM pos_commits WHERE seq > ?').run(at); expect((await c.scan('BOX')).available).toBe(n); expect((await c.ok(c.get(`/changes?since=${seen}`))).topics).toBeNull(); await c.ok(c.sell(c.cart([{ variantId: box }]), w.sh.id)); expect((await c.scan('BOX')).available).toBe(n - 1);
      const now = (await c.ok(c.get('/changes'))).seq; d.db.prepare('DELETE FROM pos_commits WHERE seq > ?').run(now - 1); await y.start(); const e = via(a, y); const cup = (await e.scan('CUP')).id; await e.ok(e.sell(e.cart([{ variantId: cup, qty: 2 }]), w.sh.id)); await e.ok(e.sell(e.cart([{ variantId: cup, qty: 2 }]), w.sh.id)); expect([(await c.scan('BOX')).available, (await c.scan('CUP')).available]).toEqual([n, (await e.scan('CUP')).available]); expect((await c.ok(c.post('/system/check'))).ok).toBe(true);
    } finally { await x.destroy(); await y.destroy(); await d.stop(); }
  });
  it('does not start a new store when the database is emptied under a running server', async () => {
    const d = await fromFile(snapshotOf()); const t = copy(d); try { await t.start(); const c = via(a, t); await c.scan('BOX'); for (const x of ['commits', 'checkpoints', 'blobs', 'attempts', 'seen']) d.db.exec(`DROP TABLE pos_${x}`); expect((await c.get('/auth/me')).code).toBe('RECOVERY_INCIDENT'); expect(await health(c)).toEqual([503, 'recovery-incident']); expect(Number(d.all('SELECT count(*) AS n FROM pos_commits')[0]!.n)).toBe(0); } finally { await t.destroy(); await d.stop(); }
  });
  it('lets only one of two copies set the store up, with a code from either log', async () => {
    const d = await new Database().start(); const x = copy(d); const y = copy(d); try {
      await Promise.all([x.start(), y.start()]); expect(d.all('SELECT count(*) AS n FROM pos_commits')[0]!.n).toBe(1); expect(x.code).not.toBe(y.code); const body = (code: string, username: string) => ({ code, name: 'Owner', username, password: PASSWORD, storeName: 'Shop', tax: { mode: 'NONE' } });
      expect((await y.client().post('/setup', body('AAAA-BBBB-CCCC', 'nobody'))).code).toBe('SETUP_CODE'); const r = await Promise.all([y.client().post('/setup', body(x.code, 'first')), x.client().post('/setup', body(y.code, 'second'))]); expect(r.filter((k) => k.status < 300).length).toBe(1); expect((await x.client().get('/setup/status')).body.needsSetup).toBe(false); expect((await x.client().post('/setup', body(x.code, 'third'))).status).toBe(409);
      const own = await new Database().start(); const z = copy(own, { POS_SETUP_CODE: 'a-code-chosen-by-the-owner' }); try { await z.start(); expect(z.code).toBe(''); expect((await z.client().post('/setup', body('a-code-chosen-by-the-owner', 'first'))).status).toBeLessThan(300); expect(JSON.stringify(z.log)).not.toContain('chosen-by-the-owner'); } finally { await z.destroy(); await own.stop(); }
    } finally { await x.destroy(); await y.destroy(); await d.stop(); }
  });
});

describe('Backups of a store in a database', () => {
  let w: World; let a: Client; const dir = tempDir('download'); const file = path.join(dir, 'b.rposbak'); const secret = 'a long backup password'; const cleanup: Database[] = []; beforeAll(async () => { w = await world(1); a = w.all[0]!; await a.ok(a.sell(a.cart([{ variantId: (await a.scan('BOX')).id, qty: 3 }]), w.sh.id)); }); afterAll(async () => { await w.end(); for (const d of cleanup) await d.stop(); fs.rmSync(dir, { recursive: true, force: true }); });

  it('makes a tested, encrypted file for the admin and notes when', async () => {
    expect(await a.ok(a.get('/backups'))).toMatchObject({ kind: 'database', backups: [], last: { at: null } }); expect((await a.post('/backups')).code).toBe('NO_BACKUP_FOLDER'); expect((await a.post('/backups/download', { password: 'short' })).status).toBe(422);
    const r = await a.post('/backups/download', { password: secret }); expect(r.status).toBe(200); expect(r.headers.get('content-disposition')).toMatch(/backup-.*\.rposbak/); expect(r.raw.subarray(0, 8).toString()).toBe('RPOSBK02'); expect(r.raw.includes(Buffer.from('BOX'))).toBe(false); fs.writeFileSync(file, r.raw); expect((await a.ok(a.get('/backups'))).last).toMatchObject({ ok: true, at: expect.any(String) }); expect((await a.ok(a.get('/dashboard'))).backup.at).toBeTruthy();
    expect(JSON.stringify([w.db.all('SELECT body FROM pos_commits'), w.s[0]!.log])).not.toContain(secret);
    const c = w.s[0]!.client(); await w.s[0]!.addCashier(a, 'cash9'); await c.login('cash9'); expect((await c.post('/backups/download', { password: secret })).status).toBe(403);
  });
  it('restores into a folder and into a new database, the same to the last entry', async () => {
    const to = path.join(dir, 'store'); const bad = await cli(w.db, ['restore', file, '--to', to], { input: 'not the password' }); expect(bad.code).toBe(1); expect(bad.text).toMatch(/password is wrong/); const good = await cli(w.db, ['restore', file, '--to', to], { input: secret }); expect(good.text).toMatch(/Restored and checked/); expect(good.code).toBe(0); expect(fs.existsSync(path.join(to, 'commits'))).toBe(true);
    const full = await cli(w.db, ['restore', file, '--to-database'], { input: secret }); expect(full.code).toBe(1); expect(full.text).toMatch(/already holds a store/); const fresh = await new Database().start(); cleanup.push(fresh); const r = await cli(fresh, ['restore', file, '--to-database'], { input: secret }); expect(r.text).toMatch(/the same as the backup/); expect(r.code).toBe(0);
    const n = Number(fresh.all('SELECT count(*) AS n FROM pos_commits')[0]!.n) - 1; expect(fresh.all('SELECT seq, checksum FROM pos_commits WHERE seq <= ?', n)).toEqual(w.db.all('SELECT seq, checksum FROM pos_commits WHERE seq <= ?', n)); const t = copy(fresh); try { await t.start(); expect((await via(a, t).get('/auth/me')).status).toBe(401); const c = await t.admin(); expect((await c.scan('BOX')).available).toBe(7); expect((await c.ok(c.post('/system/check'))).ok).toBe(true); expect(await c.ok(c.get('/reports/sales'))).toEqual(await a.ok(a.get('/reports/sales'))); } finally { await t.destroy(); }
  });
  it('checks, backs up and creates an admin from the command line', async () => {
    const v = await cli(w.db, ['verify']); expect(v.text).toMatch(/the database 127\.0\.0\.1/); expect(v.text).toContain('all stock balances agree'); expect(v.code).toBe(0); const b = await cli(w.db, ['backup', '--to', path.join(dir, 'k')], { env: { POS_BACKUP_KEY_FILE: path.join(dir, 'key') } }); expect(b.code).toBe(0); const made = path.join(dir, 'k', fs.readdirSync(path.join(dir, 'k'))[0]!); expect((await cli(w.db, ['restore', made, '--to', path.join(dir, 'k2')], { env: { POS_BACKUP_KEY_FILE: path.join(dir, 'key') } })).code).toBe(0);
    const d = await new Database().start(); cleanup.push(d); const made2 = await cli(d, ['create-admin', '--username', 'boss', '--name', 'Boss'], { input: PASSWORD }); expect(made2.code).toBe(0); const t = copy(d); try { await t.start(); expect(t.code).toBe(''); const c = t.client(); await c.login('boss'); expect(c.me.user.username).toBe('boss'); } finally { await t.destroy(); } expect((await cli(d, ['seed-demo'])).code).toBe(1);
  });
});
