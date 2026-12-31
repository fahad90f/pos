import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Database } from './database.ts';

/** Starts the real server as a separate process on a private data folder, and talks to it over HTTP. */
export const ROOT = path.resolve(import.meta.dirname, '../..'); export const PASSWORD = 'Correct-horse-42';
export const tempDir = (name = 'store') => fs.mkdtempSync(path.join(os.tmpdir(), `pos-test-${name}-`));
export interface Res<T = any> { status: number; body: T; code: string; headers: Headers; raw: Buffer }
export class Client {
  cookie = ''; csrf = ''; base: string; me: any = null; constructor(base: string) { this.base = base; }
  async call<T = any>(method: string, url: string, body?: unknown, o: { key?: string; headers?: Record<string, string>; raw?: boolean } = {}): Promise<Res<T>> {
    const bin = Buffer.isBuffer(body); const r = await fetch(`${this.base}${url.startsWith('/health') ? '' : '/api/v1'}${url}`, { method, headers: { ...(body !== undefined ? { 'content-type': bin ? 'application/octet-stream' : 'application/json' } : {}), ...(this.cookie ? { cookie: this.cookie } : {}), ...(this.csrf ? { 'x-csrf-token': this.csrf } : {}), ...(o.key ? { 'idempotency-key': o.key } : {}), ...o.headers }, ...(body !== undefined ? { body: bin ? new Uint8Array(body) : JSON.stringify(body) } : {}) });
    const set = r.headers.get('set-cookie'); if (set) this.cookie = set.split(';')[0]!; const raw = Buffer.from(await r.arrayBuffer()); let parsed: any = null; if ((r.headers.get('content-type') ?? '').includes('json')) parsed = JSON.parse(raw.toString('utf8')); if (parsed?.csrf) { this.csrf = parsed.csrf; this.me = parsed; } return { status: r.status, body: parsed as T, code: parsed?.code ?? '', headers: r.headers, raw };
  }
  get = <T = any>(u: string) => this.call<T>('GET', u); post = <T = any>(u: string, b: unknown = {}, key?: string) => this.call<T>('POST', u, b, key ? { key } : {}); patch = <T = any>(u: string, b: unknown) => this.call<T>('PATCH', u, b);
  async ok<T = any>(p: Promise<Res<T>>): Promise<T> { const r = await p; if (r.status >= 300) throw new Error(`Expected success, got ${r.status} ${JSON.stringify(r.body)}`); return r.body; }
  async login(username: string, password = PASSWORD) { return this.ok(this.post('/auth/login', { username, password })); }

  /* Shortcuts used by many tests */
  async upload(name: string, data: Buffer | string) { return this.call('POST', '/imports', Buffer.isBuffer(data) ? data : Buffer.from(data), { headers: { 'x-filename': encodeURIComponent(name) } }); }
  /** Upload, map with the suggestions, check. Returns the preview. */
  async check(name: string, data: Buffer | string, o: { mode?: string; sheet?: string; mapping?: string[]; allowRerun?: boolean; idPrefix?: string } = {}) { let u = await this.ok(this.upload(name, data)); if (o.sheet) u = await this.ok(this.get(`/imports/${u.id}/source?sheet=${o.sheet}`)); return this.post(`/imports/${u.id}/validate`, { sheet: u.sheet, headerRow: u.headerRow ?? 1, mapping: o.mapping ?? u.columns.map((c: any) => c.field || 'ignore'), mode: o.mode ?? 'CREATE', locationId: 'MAIN', allowRerun: o.allowRerun ?? false, idPrefix: o.idPrefix ?? '' }); }
  async import(name: string, data: Buffer | string, o: Parameters<Client['check']>[2] = {}, key: string = randomUUID()) { const p = await this.ok(this.check(name, data, o)); if (p.counts.errors) throw new Error(`Import has ${p.counts.errors} errors: ${JSON.stringify((await this.get(`/imports/${p.id}/errors`)).body.items.slice(0, 3))}`); return this.ok(this.post(`/imports/${p.id}/commit`, { previewId: p.previewId, acknowledgeWarnings: true }, key)); }
  async scan(code: string) { return this.ok(this.get(`/catalog/resolve?code=${encodeURIComponent(code)}`)); }
  async openShift(openingMinor = 500000) { return this.ok(this.post('/shifts/open', { registerId: this.me.register.id, openingMinor, denominations: [] }, randomUUID())); }
  cart(lines: { variantId: string; qty?: number; [k: string]: unknown }[], extra: object = {}) { return { lines: lines.map((l, i) => ({ lineId: `l${i + 1}`, qty: 1, ...l })), ...extra }; }
  async quote(cart: unknown) { return this.post('/quotes', { cart }); }
  saleBody(q: any, shiftId: string, o: object = {}) { return { quoteId: q.quoteId, registerId: this.me.register.id, shiftId, cashReceivedMinor: null, approvalIds: [], ...o }; }
  async sell(cart: unknown, shiftId: string, o: object = {}, key: string = randomUUID()) { const q = await this.ok(this.quote(cart)); return this.post('/sales', this.saleBody(q, shiftId, o), key); }
}
export class Server {
  dir: string; port = 0; proc: ChildProcess | null = null; log: any[] = []; code = ''; exit: number | null = null; env: Record<string, string>; keyFile: string; /** Set when this store is kept in a database. */ database: Database | null = null; private ownDatabase = false;
  constructor(dir = tempDir(), env: Record<string, string> = {}) { this.dir = dir; this.env = env; this.keyFile = `${dir}.key`; }
  get base() { return `http://127.0.0.1:${this.port}`; }
  client() { return new Client(this.base); }
  async start(extra: Record<string, string> = {}): Promise<this> {
    // POS_TEST_STORE=database runs the same tests against a store in a database.
    if (process.env.POS_TEST_STORE === 'database' && !this.database && !['POS_TEMPORARY_DISK', 'VERCEL', 'TURSO_DATABASE_URL', 'POS_DESKTOP'].some((k) => this.env[k])) { this.database = await new Database().start(); this.ownDatabase = true; }
    this.exit = null; this.log = []; this.code = ''; // POS_TEST_PC names a program that starts the server of a Windows PC some other way, for example with the Node for Windows.
    const other = this.env['POS_DESKTOP'] ? process.env.POS_TEST_PC : undefined; const p = spawn(other ?? process.execPath, other ? [] : ['--enable-source-maps', ...(process.env.POS_NODE_FLAGS ? process.env.POS_NODE_FLAGS.split(' ') : []), path.join(ROOT, 'dist/api/server.mjs')], { cwd: ROOT, env: { PATH: process.env.PATH!, HOME: process.env.HOME ?? '', ...(process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP } : {}), POS_DATA_DIR: this.dir, POS_PORT: '0', POS_ALLOW_HTTP: '1', POS_TEST_MODE: '1', POS_BACKUP_KEY_FILE: this.keyFile, POS_LOG_LEVEL: 'info', ...this.database?.env, ...this.env, ...extra }, stdio: ['ignore', 'pipe', 'pipe'] }); this.proc = p; let buf = '';
    await new Promise<void>((ok, no) => {
      const t = setTimeout(() => no(new Error(`Server did not start: ${JSON.stringify(this.log.slice(-5))}`)), 60_000); let up = false; const finish = () => { clearTimeout(t); ok(); };
      p.stdout!.on('data', (d: Buffer) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); const m = /^\s+([A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4})\s*$/.exec(line); if (m) { this.code = m[1]!; finish(); continue; } if (!line.startsWith('{')) continue; const j = JSON.parse(line); if (j.msg !== 'request') this.log.push(j); if (this.log.length > 500) this.log.shift(); if (j.msg === 'Listening') { this.port = j.port; up = true; setTimeout(finish, 150); } } });
      p.stderr!.on('data', (d: Buffer) => this.log.push({ stderr: d.toString() })); p.on('exit', (c, sig) => { this.exit = c ?? (sig ? 128 : 0); if (!up) { clearTimeout(t); no(Object.assign(new Error(`Server exited with ${c ?? sig}: ${JSON.stringify(this.log.slice(-3))}`), { exitCode: c })); } });
    }); return this;
  }
  async stop(signal: NodeJS.Signals = 'SIGTERM') { const p = this.proc; if (!p || p.exitCode !== null || p.signalCode) return; const done = new Promise((r) => p.once('exit', r)); p.kill(signal); await done; }
  async restart(extra: Record<string, string> = {}, signal: NodeJS.Signals = 'SIGTERM') { await this.stop(signal); return this.start(extra); }
  /** First-run setup through the real installation code. Returns a signed-in admin on register 1. */
  async setup(tax: object = { mode: 'NONE' }) { for (const end = Date.now() + 10_000; !this.code && Date.now() < end; ) await new Promise((ok) => setTimeout(ok, 20)); /* A busy database may take a moment before the code is printed. */ const c = this.client(); await c.ok(c.post('/setup', { code: this.code, name: 'Olive Owner', username: 'owner', password: PASSWORD, storeName: 'Field & Co', address: '12 Test Lane, Karachi', phone: '021 000 0000', tax })); return c; }
  async admin() { const c = this.client(); await c.login('owner'); if (!c.me.register) await c.ok(c.post('/auth/register', { registerId: 'reg_01', takeOver: true })); return c; }
  async addCashier(admin: Client, username = 'cash1', registerIds = ['reg_01'], locationIds = ['MAIN']) { return admin.ok(admin.post('/users', { username, name: `Cashier ${username}`, role: 'CASHIER', registerIds, locationIds, password: PASSWORD })); }
  async destroy() { await this.stop('SIGKILL'); if (this.ownDatabase) await this.database!.stop(); fs.rmSync(this.dir, { recursive: true, force: true }); fs.rmSync(this.keyFile, { force: true }); }
}
export const uid = () => randomUUID();
/** The run in which every ordinary store is kept in a database. Checks of files and folders do not apply there; tests/acceptance/database.test.ts has their counterparts. */
export const IN_DATABASE = process.env.POS_TEST_STORE === 'database';
