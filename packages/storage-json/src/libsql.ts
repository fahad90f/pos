/** Text and numbers travel as themselves, bytes as base64. */
export type Cell = string | number | null | Buffer;
export type Stmt = readonly [sql: string, ...args: Cell[]];
export interface Rows { rows: Cell[][]; affected: number }

export class DatabaseError extends Error {
  /** `down`: no answer. `refused`: the address or key is wrong. `sql`: the database ran the statement and said no. */
  kind: 'down' | 'refused' | 'sql';
  /** true when a statement may have been carried out although no answer arrived. */
  uncertain: boolean;
  constructor(kind: DatabaseError['kind'], message: string, uncertain: boolean, cause?: unknown) { super(message, { cause }); this.name = 'DatabaseError'; this.kind = kind; this.uncertain = uncertain; }
}
export interface LibsqlOptions { url: string; token: string; /** Waits between attempts, in milliseconds. */ waits?: number[]; timeoutMs?: number }

const encode = (v: Cell) => (v === null ? { type: 'null' } : typeof v === 'string' ? { type: 'text', value: v } : typeof v === 'number' ? (Number.isInteger(v) ? { type: 'integer', value: String(v) } : { type: 'float', value: v }) : { type: 'blob', base64: v.toString('base64') });
const decode = (c: { type: string; value?: string | number; base64?: string }): Cell => (c.type === 'null' ? null : c.type === 'integer' ? Number(c.value) : c.type === 'blob' ? Buffer.from(c.base64!, 'base64') : (c.value as string | number));

/** `libsql://` is Turso's own name for HTTPS. Plain HTTP is accepted only for a database on this machine. */
export function databaseUrl(raw: string): string {
  const u = new URL(raw.trim().replace(/^(libsql|turso|wss):\/\//, 'https://')); const local = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) throw new Error('The database address must start with libsql:// or https://.');
  return `${u.origin}/v2/pipeline`;
}

/**
 * Turso's SQL over HTTP. Each call is one request that runs its statements in order. A call that gets no answer is
 * sent again, so every statement given to it must be harmless when it runs twice.
 */
export class Libsql {
  private url: string; private token: string; private waits: number[]; private timeoutMs: number;
  constructor(o: LibsqlOptions) { this.url = databaseUrl(o.url); this.token = o.token; this.waits = o.waits ?? [100, 400, 1200]; this.timeoutMs = o.timeoutMs ?? 10_000; }
  async run(stmts: Stmt[]): Promise<Rows[]> {
    const body = JSON.stringify({ requests: [...stmts.map(([sql, ...args]) => ({ type: 'execute', stmt: { sql, args: args.map(encode) } })), { type: 'close' }] }); let uncertain = false;
    for (let i = 0; ; i++) {
      let res: Response; let answer: { results: { type: string; error?: { message: string; code?: string }; response?: { result: { rows: Parameters<typeof decode>[0][][]; affected_row_count: number } } }[] };
      try {
        res = await fetch(this.url, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${this.token}` }, body, signal: AbortSignal.timeout(this.timeoutMs) });
        if (res.status === 429 || res.status >= 500) throw new Error(`HTTP ${res.status}`);
        if (!res.ok) { await res.body?.cancel(); throw new DatabaseError('refused', res.status === 401 || res.status === 403 ? 'The database did not accept the access token.' : `The database refused the request (HTTP ${res.status}). Check its address.`, uncertain); }
        answer = await res.json() as typeof answer;
      } catch (e) {
        if (e instanceof DatabaseError) throw e; uncertain = true;
        if (i >= this.waits.length) throw new DatabaseError('down', 'The database did not answer.', true, e);
        await new Promise((r) => setTimeout(r, this.waits[i]! * (0.75 + Math.random() / 2))); continue;
      }
      const bad = answer.results.findIndex((r) => r.type === 'error'); if (bad >= 0) throw new DatabaseError('sql', answer.results[bad]!.error?.message ?? 'The database reported an error.', uncertain || bad > 0);
      return answer.results.slice(0, stmts.length).map((r) => ({ rows: r.response!.result.rows.map((x) => x.map(decode)), affected: r.response!.result.affected_row_count }));
    }
  }
}
