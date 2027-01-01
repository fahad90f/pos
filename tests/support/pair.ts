import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { LinkStatus, TableName } from '@pos/contracts';
import { isShared, reconcileKhata, reconcileStock, same } from '@pos/domain';
import { App } from '../../apps/api/src/app.ts';
import type { Config } from '../../apps/api/src/config.ts';
import { Client, Server, tempDir } from './server.ts';

/** The internet between a PC and the website, which can be cut off or lose things. */
export class Wire {
  port = 0; down = false; /** For so many requests: carried out by the website, but the answer never comes back. */ loseAnswers = 0; loseRequests = 0; match = /\/sync$/; requests: string[] = []; private server: http.Server; private to: Server;
  constructor(to: Server) {
    this.to = to; this.server = http.createServer((req, res) => {
      const parts: Buffer[] = []; req.on('data', (c: Buffer) => parts.push(c)); req.on('end', () => {
        const mine = this.match.test(req.url!); if (this.down || (mine && this.loseRequests > 0 && this.loseRequests--)) return void req.socket.destroy(); this.requests.push(`${req.method} ${req.url}`); const lose = mine && this.loseAnswers > 0 && !!this.loseAnswers--;
        const out = http.request({ host: '127.0.0.1', port: this.to.port, method: req.method, path: req.url, headers: { ...req.headers, host: `127.0.0.1:${this.to.port}` } }, (r) => { const b: Buffer[] = []; r.on('data', (c: Buffer) => b.push(c)); r.on('end', () => { if (lose) return void req.socket.destroy(); res.writeHead(r.statusCode!, r.headers).end(Buffer.concat(b)); }); }); out.on('error', () => req.socket.destroy()); out.end(Buffer.concat(parts));
      });
    });
  }
  async start() { await new Promise<void>((ok) => this.server.listen(0, '127.0.0.1', ok)); this.port = (this.server.address() as AddressInfo).port; return this; }
  get url() { return `http://127.0.0.1:${this.port}`; }
  async stop() { this.server.closeAllConnections(); await new Promise((ok) => this.server.close(ok)); }
}
/** A PC as the Windows program runs it. It keeps its store in files, whatever the website does. */
export class Pc extends Server {
  wire: Wire; constructor(wire: Wire, env: Record<string, string> = {}) { const dir = tempDir('pc'); super(dir, { POS_DESKTOP: '1', POS_LINK_KEY_FILE: `${dir}.link`, POS_SYNC_SECONDS: '600', ...env }); this.wire = wire; }
  /** The tests of the exchange let it happen by itself. A PC that nobody told to works on its own. */
  async connect(owner: Client, name = 'Counter PC', auto = true) { const { code } = await owner.ok(owner.post('/devices/pairing')); const c = this.client(); await c.ok(c.post('/link/connect', { site: this.wire.url, code, name, auto })); await c.login('owner'); return c; }
}
/** Exchange until nothing is waiting. */
export async function settled(c: Client): Promise<LinkStatus> { let s: LinkStatus = await c.ok(c.post('/link/now')); for (let i = 0; i < 20 && (s.waiting || s.phase !== 'ok'); i++) s = await c.ok(c.post('/link/now')); if (s.waiting || s.phase !== 'ok') throw new Error(`Not settled: ${JSON.stringify(s)}`); return s; }

const read = async (s: Server) => { const app = new App({ dataDir: s.dir, database: s.database ? { url: s.database.env.TURSO_DATABASE_URL, token: s.database.env.TURSO_AUTH_TOKEN } : null, testMode: false, fault: null, minFreeMb: 0 } as Config, () => undefined); await app.open({ readOnly: true }); if (!app.ready) throw new Error(`Could not read the store: ${JSON.stringify(app.incident)}`); return app.state; };
/** Every difference between two copies of a shop, and anything that does not add up in either. */
export async function differences(a: Server, b: Server): Promise<string[]> {
  const [x, y] = await Promise.all([read(a), read(b)]); const out = [...[...reconcileStock(x), ...reconcileKhata(x)].map((p) => `first: ${p}`), ...[...reconcileStock(y), ...reconcileKhata(y)].map((p) => `second: ${p}`)];
  for (const t of (Object.keys(x.tables) as TableName[]).filter(isShared)) { const p = x.tables[t] as Map<string, unknown>; const q = y.tables[t] as Map<string, unknown>; for (const id of new Set([...p.keys(), ...q.keys()])) if (!same(p.get(id), q.get(id))) out.push(`${t}/${id}: ${JSON.stringify(p.get(id))} <> ${JSON.stringify(q.get(id))}`); }
  return out;
}
export { read as readStore };
