import fs from 'node:fs';
import path from 'node:path';
import { APPEND_ONLY, AppError, SYNC_PROTOCOL, conflict, invalid, type LinkAnswer, type LinkPhase, type LinkStatus, type PageMark, type PlaceRec, type Rec, type SyncAnswer, type SyncAsk, type TableName } from '@pos/contracts';
import { SYSTEM, isShared, rebase, same, sharedTables, type Change, type Step } from '@pos/domain';
import { patiently, sha256, writeNew } from '@pos/storage-json';
import type { App } from '../app.ts';
import type { Auth } from '../auth.ts';
import type { Shell } from '../shell.ts';
import { endSessions, unzip, zip } from './devices.ts';

/** Entries that only take over what the website has. They are never sent back. */
const TAKING = new Set(['link.start', 'sync.take', 'sync.place']);
/** One request carries at most this many changes, and stops growing at this size, which is far below what the website's host lets through. */
const STEPS = 4000; const CHARS = 3_000_000;
/** Goes up when records get new fields. A program that is older than the website drops fields it does not know, so the newer one fetches everything once more. */
const SHAPE = 2;
interface Waiting { seq: number; sum: string; at: string; steps: Step[] }
/** When it was recorded, or null for an entry that only says who signed in: that goes along with the rest, but nobody waits for it. */
const said = (w: Waiting): string | null => { if (!w.steps.some((x) => x.t !== 'audit')) return null; const s = w.steps.find((x) => typeof (x.r as { at?: unknown } | null)?.at === 'string'); return s ? (s.r as { at: string }).at : w.at; };
class Refused extends Error { status: number; code: string; constructor(status: number, code: string, message: string) { super(message); this.status = status; this.code = code; } }

/**
 * The PC's side. Everything is recorded here first, so the till never waits for the internet. An exchange sends the new entries to the
 * website, takes over what is new there, and does this PC's unsent changes again on top. The PC works on its own: there is an exchange
 * only when somebody asks for one, unless an admin has switched on that it happens by itself.
 */
export class LinkService {
  private app: App; private auth: Auth; private shell: Shell;
  private outbox: Waiting[] = []; private taken: PlaceRec = { seq: 0, part: 0, sum: '' }; private known = { seq: 0, sum: '' };
  /** The website has told in this run how far it got. Until then nothing is sent. */ private sure = false;
  private phase: LinkPhase = 'offline'; private message = 'Not asked yet.'; private lastAt: string | null = null; private clockMinutes = 0; private misses = 0;
  private timer: NodeJS.Timeout | null = null; private running: Promise<void> | null = null; private again = false; private stopped = false; private shown = ''; private half: { site: string; code: string; a: LinkAnswer } | null = null; private order: Map<TableName, number> | null = null;
  constructor(app: App, auth: Auth, shell: Shell) { this.app = app; this.auth = auth; this.shell = shell; }
  get record(): Rec<'link'> | undefined { return this.app.state.get('link', 'link'); }
  /** Whether this PC may ask the website without being told to. */
  get auto(): boolean { return this.record?.auto === true; }
  async setAuto(on: boolean) {
    if (!this.record) throw conflict('NOT_LINKED', 'This PC is not connected to a website.');
    await this.app.mutate({ op: 'sync.place', actor: SYSTEM, requestId: '' }, (tx) => tx.put('link', { ...tx.state.get('link', 'link')!, auto: on })); if (on) this.plan(50); else { if (this.timer) clearTimeout(this.timer); this.timer = null; if (!this.running) this.release(); } this.tell();
  }

  async start() {
    const l = this.record; if (!l || !this.app.ready) return; this.taken = l.taken; this.known = { seq: l.seq, sum: l.sum }; this.listen();
    if (this.auto) { await this.hold(); this.plan(200); } else void this.recount().catch((e: unknown) => this.app.log('warn', 'The entries of this PC could not be counted', { message: (e as Error).message }));
  }
  private listen() { this.app.recorded = (e) => { const w = this.entry(e); if (!w) return; if (this.held) this.outbox.push(w); if (!this.full) this.tally(w); this.busyAt = Date.now(); if (this.phase === 'ok') this.plan(800); this.tell(); }; }

  /*
   * What the website does not have yet. During an exchange, and on a PC that exchanges by itself, it is held in `outbox`. Otherwise it is
   * only counted, because a PC can work on its own for months, and the entries are safe in its journal anyway.
   */
  private held = false; /** `outbox` is complete. */ private full = false; private count = { n: 0, first: null as string | null }; private counting = 0;
  private tally(w: Waiting) { const at = said(w); if (!at) return; this.count.n++; if (!this.count.first || at < this.count.first) this.count.first = at; }
  private async *older(): AsyncGenerator<Waiting> { for await (const e of this.app.journal.since(this.taken.seq, this.app.state.seq)) { const w = this.entry({ ...e, changes: e.changes as Change[] }); if (w) yield w; } }
  private async hold() {
    if (this.held) return; this.held = true; this.outbox = []; const old: Waiting[] = [];
    try { for await (const w of this.older()) old.push(w); } catch (e) { this.held = false; this.outbox = []; throw e; } this.outbox = [...old, ...this.outbox]; this.full = true;
  }
  private release() { if (!this.held) return; this.counting++; this.count = { n: 0, first: null }; for (const w of this.waiting) this.tally(w); this.held = this.full = false; this.outbox = []; }
  private async recount() { const run = ++this.counting; for await (const w of this.older()) { if (run !== this.counting || this.stopped) return; this.tally(w); } this.tell(); }
  async stop() { this.stopped = true; if (this.timer) clearTimeout(this.timer); this.abort.abort(); await this.running?.catch(() => undefined); }
  private abort = new AbortController();

  /** When something last changed on either side. A shop that is closed for the night is asked less often. */ private busyAt = Date.now();
  private get pause() { const s = Math.max(this.app.cfg.syncSeconds, 0.05); return Date.now() - this.busyAt > 600_000 ? s * 4 : s; }
  private entry(e: { seq: number; checksum: string; op: string; changes: Change[] }): Waiting | null {
    if (TAKING.has(e.op)) return null; const steps: Step[] = e.changes.filter((c) => isShared(c.t) && c.r !== null).map((c) => ({ t: c.t, id: c.id, b: c.b ?? null, r: c.r })); if (!steps.length) return null;
    // An entry that needs several requests is sent in an order in which nothing refers to something that is still to come.
    if (steps.length > STEPS) { this.order ??= new Map(sharedTables(this.app.state).map((t, i) => [t, i])); steps.sort((a, b) => this.order!.get(a.t)! - this.order!.get(b.t)!); }
    return { seq: e.seq, sum: e.checksum, at: new Date().toISOString(), steps };
  }
  private get waiting() { return this.outbox.filter((e) => e.seq > this.taken.seq); }
  private get open() { if (!this.full) return this.count; const at = this.waiting.map(said).filter((x) => x !== null); return { n: at.length, first: at[0] ?? null }; }

  status(): LinkStatus | null {
    const l = this.record; if (!l) return null; const w = this.open;
    return { site: l.site, code: l.code, name: l.name, registerName: this.app.state.get('registers', l.registerId)?.name ?? l.name, phase: this.phase, auto: this.auto, message: this.message, waiting: w.n, waitingSince: w.first, lastAt: this.lastAt, clockMinutes: this.clockMinutes };
  }
  /** Pages hear about it over the connection they already keep open. */
  private tell() { const { lastAt: _, ...s } = this.status() ?? { lastAt: null }; const now = JSON.stringify(s); if (now === this.shown) return; this.shown = now; this.app.events.emit('commit', { seq: this.app.state.seq, topics: ['link'], op: 'link' }); }
  private set(phase: LinkPhase, message = '') { if (phase !== this.phase) this.app.log(phase === 'ok' ? 'info' : 'warn', `Link with the website: ${phase}`, message ? { message } : {}); this.phase = phase; this.message = message; this.tell(); }

  /** Ask the website after a while. Without `asked` this happens only on a PC that exchanges by itself. */
  private plan(ms: number, asked = false) { if (this.stopped || !(asked || this.auto)) return; if (this.timer) clearTimeout(this.timer); this.timer = setTimeout(() => { this.timer = null; void this.now(); }, ms); }
  /** Ask the website now. Calls made while it is being asked share the next round. */
  now(): Promise<void> {
    if (this.running) { this.again = true; return this.running; } if (!this.record || this.stopped) return Promise.resolve();
    return (this.running = this.hold().then(() => this.rounds()).catch((e: unknown) => this.missed(e)).finally(() => { this.running = null; if (!this.auto) { this.release(); this.tell(); } if (this.again && !this.misses) { this.again = false; this.plan(50, true); } else { this.again = false; this.plan(this.phase === 'stopped' ? 300_000 : this.misses ? Math.min(30, 2 ** Math.min(this.misses, 5)) * 1000 : this.pause * 1000); } }));
  }
  private missed(e: unknown) {
    if (this.stopped) return; this.misses++; if (!(e instanceof Refused)) { const own = e instanceof AppError; if (!own && !(e as { cause?: unknown }).cause && (e as Error).name !== 'TimeoutError' && !/fetch|net::|network|socket/i.test((e as Error).message)) this.app.log('error', 'Working with the website failed', { message: (e as Error).message, stack: (e as Error).stack }); return this.set('offline', 'The website cannot be reached. Everything is saved on this PC and will be sent later.'); }
    if (['DEVICE_UNKNOWN', 'DEVICE_OFF', 'DIVERGED', 'VERSION', 'SYNC_RECORD'].includes(e.code)) return this.set('stopped', e.message); this.set('offline', e.message);
  }
  private async rounds() {
    for (let n = 0; n < 500 && !this.stopped; n++) { const send = this.sure ? this.build() : null; if (send) await this.sendMedia(send.steps); await this.round(send); this.misses = 0; this.sure = true; if (!this.waiting.length) break; }
    this.lastAt = new Date().toISOString(); this.set('ok'); await this.getMedia();
  }
  private build(): NonNullable<SyncAsk['send']> | null {
    const list = this.waiting; if (!list.length) return null; const from = this.taken; let to: PlaceRec = from; const steps: Step[] = []; let chars = 0;
    for (const [i, e] of list.entries()) {
      const skip = i === 0 ? from.part : 0; let k = skip; for (; k < e.steps.length && steps.length < STEPS && chars < CHARS; k++) { const s = e.steps[k]!; steps.push(s); chars += JSON.stringify(s).length; }
      if (k < e.steps.length) { if (k > skip || i === 0) to = { ...to, part: k }; break; } to = { seq: e.seq, part: 0, sum: e.sum }; if (steps.length >= STEPS || chars >= CHARS) break;
    }
    return { from, to, steps };
  }
  private async round(send: SyncAsk['send']) {
    let page: PageMark | null = null; const got: SyncAnswer['records'] = []; let first: SyncAnswer | null = null;
    for (let tries = 0; ; ) {
      const began = Date.now(); let a: SyncAnswer;
      try { a = await this.ask({ protocol: SYNC_PROTOCOL, app: this.app.cfg.version, known: this.record!.shape === SHAPE ? this.known : { seq: 0, sum: '' }, page, send: page ? null : send }); } catch (e) { if (e instanceof Refused && e.code === 'START_OVER' && tries++ < 3) { page = null; first = null; got.length = 0; send = null; continue; } throw e; }
      this.look(a.at, began); if (first && !same(first.taken, a.taken)) { if (tries++ > 3) throw new Refused(409, 'BUSY', 'The website is busy. This is tried again.'); page = null; first = null; got.length = 0; send = null; continue; }
      first = a; for (const r of a.records) got.push(r); if (!a.next) { await this.fits(a.taken); await this.takeOver(got, { seq: a.to, sum: a.sum }, a.taken); return; } page = a.next;
    }
  }
  private look(at: string, began: number) { const off = (began + Date.now()) / 2 - Date.parse(at); this.clockMinutes = Math.abs(off) > 5 * 60_000 ? Math.round(off / 60_000) : 0; }
  /** What the website has from this PC must be what this PC has recorded. After an old copy of the data folder was put back, it is not. */
  private async fits(taken: PlaceRec) { if (taken.seq && (same(taken, this.taken) ? false : (await this.app.journal.checksumAt(taken.seq)) !== taken.sum)) throw new Refused(409, 'DIVERGED', 'This PC was taken back to an earlier state, so the two copies no longer fit together. Connect it again.'); }

  private async takeOver(records: SyncAnswer['records'], known: { seq: number; sum: string }, taken: PlaceRec) {
    const l = this.record!; const far = known.seq - l.seq > 300 || !same(taken, l.taken) || l.shape !== SHAPE;
    await this.app.mutate({ op: records.length ? 'sync.take' : 'sync.place', actor: SYSTEM, requestId: '' }, (tx) => {
      tx.taking = true; const later = new Map<string, Step[]>(); for (const [i, e] of this.outbox.filter((x) => x.seq > taken.seq).entries()) for (const s of i === 0 ? e.steps.slice(taken.part) : e.steps) { const k = `${s.t}/${s.id}`; const a = later.get(k); if (a) a.push(s); else later.set(k, [s]); }
      for (const { t, id, r } of records) {
        if (!isShared(t) || r === null) continue; const now = tx.state.get(t, id); if (APPEND_ONLY.has(t)) { if (!now) tx.take(t, id, r); continue; }
        let x: unknown = r; for (const s of later.get(`${t}/${id}`) ?? []) x = rebase(s, x); if (!same(now, x)) tx.take(t, id, x);
      }
      endSessions(tx); if (tx.changes.size || far) tx.put('link', { ...tx.state.get('link', 'link')!, ...known, taken, shape: SHAPE, at: tx.stamp.at });
    }, () => { if (records.length) this.busyAt = Date.now(); this.known = known; this.taken = taken; this.outbox = this.outbox.filter((e) => e.seq > taken.seq); });
  }

  /* ---------- Requests ---------- */
  private async send(site: string, url: string, o: { body?: Buffer | string; key?: string; type?: string; ms?: number }): Promise<Buffer> {
    const r = await this.shell.fetch(`${site}/api/v1${url}`, { method: o.body === undefined ? 'GET' : 'POST', redirect: 'manual', signal: AbortSignal.any([this.abort.signal, AbortSignal.timeout(o.ms ?? 90_000)]), headers: { ...(o.key ? { authorization: `Bearer ${o.key}` } : {}), ...(o.body !== undefined ? { 'content-type': o.type ?? 'application/octet-stream' } : {}) }, ...(o.body !== undefined ? { body: typeof o.body === 'string' ? o.body : new Uint8Array(o.body) } : {}) });
    const b = Buffer.from(await r.arrayBuffer()); if (r.status >= 200 && r.status < 300) { if (/html/.test(r.headers.get('content-type') ?? '')) throw new Refused(502, 'NOT_THE_SHOP', 'That address does not answer like your shop.'); return b; }
    let j: { code?: string; message?: string } = {}; try { j = JSON.parse(b.toString('utf8')) as typeof j; } catch { /* not from the shop */ } if (j.code && j.message) throw new Refused(r.status, j.code, j.message);
    throw new Refused(r.status, 'NOT_THE_SHOP', r.status >= 300 && r.status < 400 ? 'That address leads somewhere else. Enter the address you see in the browser when your shop is open.' : r.status >= 500 ? 'The website has a problem at the moment. Everything is saved on this PC and will be sent later.' : 'That address does not answer like your shop.');
  }
  private get key() { const k = this.shell.readKey(); if (!k) throw new Refused(401, 'DEVICE_UNKNOWN', 'This PC has lost its key for the website. Connect it again.'); return `${this.record!.deviceId}.${k}`; }
  private async ask(q: SyncAsk): Promise<SyncAnswer> { return (await unzip(await this.send(this.record!.site, '/sync', { body: await zip(JSON.stringify(q)), key: this.key }), 400 * 1024 * 1024)) as SyncAnswer; }

  /* ---------- Pictures ---------- */
  private file(name: string) { return path.join(this.app.cfg.dataDir, 'private-media', name); }
  private readonly names = (id: string) => [id, `${id}.thumb`];
  private async sendMedia(steps: { t: TableName; id: string }[]) { for (const s of steps) if (s.t === 'media') for (const n of this.names(s.id)) { const b = await fs.promises.readFile(this.file(n)).catch(() => null); if (b) await this.send(this.record!.site, `/sync/media/${n}`, { body: b, key: this.key }); } }
  private async getMedia() { for (const m of this.app.state.all('media')) { if (this.stopped) return; if (this.names(m.id).some((n) => !fs.existsSync(this.file(n)))) await this.bringMedia(m.id).catch((e: unknown) => { if (!(e instanceof Refused)) throw e; }); } }
  /** Fetch one picture from the website. Also used when a page wants one that is not here yet. */
  async bringMedia(id: string): Promise<void> {
    const l = this.record; const m = this.app.state.get('media', id); if (!l || !m) return;
    for (const n of this.names(id)) { if (fs.existsSync(this.file(n))) continue; const b = await this.send(l.site, `/sync/media/${n}`, { key: this.key, ms: 30_000 }); if (n === id && sha256(b) !== m.sha256) throw new Refused(502, 'MEDIA', 'A picture did not arrive complete.'); const tmp = this.file(`.tmp-${n}-${process.pid}`); await fs.promises.rm(tmp, { force: true }); await writeNew(tmp, b); await patiently(() => fs.promises.rename(tmp, this.file(n))); }
  }

  /* ---------- Connecting ---------- */
  /** Only for a PC that is still empty: fetch the whole shop, then record it here in one entry, so a copy is never half there. */
  async connect(i: { site: string; code: string; name: string; auto: boolean }) {
    if (this.record || !this.auth.needsSetup || this.app.state.tables.products.size || this.app.state.tables.sales.size) throw conflict('NOT_EMPTY', 'This PC already has a shop.'); const site = address(i.site, this.app.cfg.testMode);
    try {
      const { journal } = this.app; if (this.half?.site !== site || this.half.code !== i.code) { const start: PlaceRec = { seq: journal.seq, part: 0, sum: journal.lastChecksum }; this.half = { site, code: i.code, a: JSON.parse((await this.send(site, '/devices/link', { body: JSON.stringify({ protocol: SYNC_PROTOCOL, app: this.app.cfg.version, code: i.code, name: i.name, start }), type: 'application/json', ms: 30_000 })).toString('utf8')) as LinkAnswer }; }
      const { a } = this.half; const key = `${a.deviceId}.${a.key}`; const records: SyncAnswer['records'] = []; let page: PageMark | null = null; let last: SyncAnswer;
      do { last = (await unzip(await this.send(site, '/sync', { body: await zip(JSON.stringify({ protocol: SYNC_PROTOCOL, app: this.app.cfg.version, known: { seq: 0, sum: '' }, page, send: null } satisfies SyncAsk)), key }), 400 * 1024 * 1024)) as SyncAnswer; for (const r of last.records) records.push(r); page = last.next; } while (page);
      this.shell.writeKey(a.key); const known = { seq: last.to, sum: last.sum }; const { taken } = last;
      await this.app.mutate({ op: 'link.start', actor: SYSTEM, requestId: '' }, (tx) => { tx.taking = true; if (!this.auth.needsSetup) throw conflict('NOT_EMPTY', 'This PC already has a shop.'); for (const { t, id, r } of records) if (isShared(t) && r !== null) tx.take(t, id, r); tx.put('link', { id: 'link', site, deviceId: a.deviceId, code: a.code, name: a.name, registerId: a.registerId, ...known, taken, auto: i.auto, shape: SHAPE, at: tx.stamp.at }); });
      this.half = null; this.known = known; this.taken = taken; this.outbox = []; this.sure = true; this.listen(); this.lastAt = new Date().toISOString(); this.look(last.at, Date.now()); this.set('ok'); /* The pictures. */ this.plan(100, true); return { storeName: this.app.state.settings!.store.name };
    } catch (e) {
      if (e instanceof Refused) throw new AppError(e.status >= 500 || e.status < 400 ? 502 : e.status === 401 ? 403 : e.status, e.code, e.status === 404 ? 'That address is a shop, but an older version of it. Update the website first.' : e.message); if (e instanceof AppError) throw e;
      this.app.log('warn', 'The website could not be reached', { message: (e as Error).message }); throw new AppError(502, 'OFFLINE', 'The website cannot be reached. Check the address and the internet connection.');
    }
  }
  /** Tell the website that this PC is leaving, put the copy aside and start again empty. */
  async leave(o: { anyway: boolean }) {
    if (!this.shell.reset) throw conflict('NO_SHELL', 'This can only be done inside the Windows program.');
    if (this.record) { if (this.auto && this.open.n && this.phase !== 'stopped') await this.now(); const { n } = this.open; if (n && !o.anyway) throw conflict('STILL_WAITING', `${n} entries of this PC have not reached the website yet.`, { waiting: n }); await this.send(this.record.site, '/sync/leave', { body: '{}', type: 'application/json', key: this.key, ms: 15_000 }).catch(() => undefined); }
    await this.stop(); this.shell.writeKey(null); this.shell.reset();
  }
}
/** The address of the shop, however it was typed. Passwords and records travel over it, so it has to be encrypted. */
export function address(typed: string, test = false): string {
  const t = typed.trim(); let u: URL; try { u = new URL(/^[a-z]+:\/\//i.test(t) ? t : `https://${t}`); } catch { throw invalid('site', 'Enter the address of your website, such as shop.example.com.'); }
  if (!/^https?:$/.test(u.protocol) || !u.hostname || u.username) throw invalid('site', 'Enter the address of your website, such as shop.example.com.'); if (u.protocol === 'http:' && !test) u.protocol = 'https:'; if (!test && !u.hostname.includes('.')) throw invalid('site', 'Enter the address of your website, such as shop.example.com.'); return u.origin;
}
