import http from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * A stand-in for Turso: the same SQL-over-HTTP requests, answered by the SQLite inside Node. It can also misbehave the
 * way a network does. A real Turso database was tried separately, see docs/TEST-REPORT.md.
 */
const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
type Cell = { type: string; value?: string | number; base64?: string };
export type Trouble = /** carried out, but the answer is lost */ 'lose-answer' | /** never arrives */ 'lose-request' | /** arrives, waits, and is carried out after the sender gave up */ 'late' | 'error-500' | 'blocked' | 'bad-key';
export class Database {
  readonly db = new DatabaseSync(':memory:'); readonly token = 'test-token'; port = 0; requests = 0; /** Extra time per request, in milliseconds. */ delay = 0; private server: http.Server; private troubles: { match: RegExp; what: Trouble; times: number }[] = [];
  constructor() {
    this.server = http.createServer((req, res) => {
      const parts: Buffer[] = []; req.on('data', (c: Buffer) => parts.push(c)); req.on('end', () => { void this.answer(req, res, Buffer.concat(parts).toString('utf8')); });
    });
  }
  async start() { await new Promise<void>((ok) => this.server.listen(0, '127.0.0.1', ok)); this.port = (this.server.address() as AddressInfo).port; return this; }
  async stop() { this.server.closeAllConnections(); await new Promise((ok) => this.server.close(ok)); this.db.close(); }
  get env() { return { TURSO_DATABASE_URL: `http://127.0.0.1:${this.port}`, TURSO_AUTH_TOKEN: this.token, POS_DATABASE_WAITS: '20,50,100' }; }
  /** Misbehave for the next requests whose SQL matches. */
  trouble(what: Trouble, match = /./, times = 1) { this.troubles.push({ what, match, times }); }
  calm() { this.troubles = []; }
  all(sql: string, ...args: (string | number | null)[]) { return this.db.prepare(sql).all(...args) as Record<string, unknown>[]; }
  private run(body: { requests: { type: string; stmt?: { sql: string; args?: Cell[] } }[] }) {
    return body.requests.map((r) => {
      if (r.type !== 'execute') return { type: 'ok', response: { type: r.type } };
      try {
        const s = this.db.prepare(r.stmt!.sql); const args = (r.stmt!.args ?? []).map((a) => (a.type === 'null' ? null : a.type === 'integer' ? Number(a.value) : a.type === 'blob' ? new Uint8Array(Buffer.from(a.base64!, 'base64')) : a.value!)); const cols = s.columns().map((c) => c.name);
        if (!cols.length) { const x = s.run(...args); return { type: 'ok', response: { type: 'execute', result: { cols: [], rows: [], affected_row_count: Number(x.changes), last_insert_rowid: null } } }; }
        const out = (v: unknown): Cell => (v === null ? { type: 'null' } : typeof v === 'number' ? (Number.isInteger(v) ? { type: 'integer', value: String(v) } : { type: 'float', value: v }) : v instanceof Uint8Array ? { type: 'blob', base64: Buffer.from(v).toString('base64').replace(/=+$/, '') } : { type: 'text', value: String(v) });
        return { type: 'ok', response: { type: 'execute', result: { cols: cols.map((name) => ({ name })), rows: (s.all(...args) as Record<string, unknown>[]).map((row) => cols.map((c) => out(row[c]))), affected_row_count: 0, last_insert_rowid: null } } };
      } catch (e) { return { type: 'error', error: { message: `SQLite error: ${(e as Error).message}`, code: 'SQLITE_ERROR' } }; }
    });
  }
  private async answer(req: http.IncomingMessage, res: http.ServerResponse, raw: string) {
    this.requests++; const send = (status: number, x: unknown) => { const b = JSON.stringify(x); if (b.length > 10_000_000) { res.writeHead(200).end(JSON.stringify({ results: [{ type: 'error', error: { message: 'Response is too large', code: 'RESPONSE_TOO_LARGE' } }] })); return; } res.writeHead(status, { 'content-type': 'application/json' }).end(b); };
    if (req.url !== '/v2/pipeline' || req.headers.authorization !== `Bearer ${this.token}`) return send(401, { error: 'Unauthorized' });
    const body = JSON.parse(raw) as Parameters<Database['run']>[0]; const sql = body.requests.map((r) => r.stmt?.sql ?? '').join(';'); const t = this.troubles.find((x) => x.times > 0 && x.match.test(sql)); if (t) t.times--; if (this.delay) await new Promise((r) => setTimeout(r, this.delay));
    if (t?.what === 'lose-request') return void req.socket.destroy(); if (t?.what === 'error-500') return send(500, { error: 'internal' }); if (t?.what === 'bad-key') return send(401, { error: 'Unauthorized' });
    if (t?.what === 'blocked') return send(200, { results: [{ type: 'error', error: { message: 'SQL write operations are forbidden (writes are blocked, do you need to upgrade your plan?)', code: 'BLOCKED' } }] });
    if (t?.what === 'late') { req.socket.destroy(); setTimeout(() => this.run(body), 400); return; }
    const results = this.run(body); if (t?.what === 'lose-answer') return void req.socket.destroy(); send(200, { baton: null, base_url: null, results });
  }
}
