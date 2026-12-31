import { randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { gunzip, gzip } from 'node:zlib';
import type { FastifyRequest } from 'fastify';
import { AppError, SYNC_PROTOCOL, SyncAsk, conflict, type DeviceRec, type DeviceView, type LinkAnswer, type LinkAsk, type PageMark, type SyncAnswer, type TableName, type UserRec } from '@pos/contracts';
import { newId, same, sharedTables, takeSteps, type Actor, type Step, type Tx } from '@pos/domain';
import { digestOf, type App } from '../app.ts';
import type { Auth } from '../auth.ts';
import { Stash } from './jobs.ts';

const pack = promisify(gzip); const unpack = promisify(gunzip);
export const zip = (x: string) => pack(x, { level: 5 });
/** Read a gzipped JSON body, but never let a small file unfold into something that fills the memory. */
export async function unzip(b: unknown, max = 80 * 1024 * 1024): Promise<unknown> { if (!Buffer.isBuffer(b)) throw new AppError(400, 'BAD_REQUEST', 'The request could not be read.'); try { return JSON.parse((await unpack(b, { maxOutputLength: max })).toString('utf8')) as unknown; } catch { throw new AppError(400, 'BAD_REQUEST', 'The request could not be read.'); } }

/** An answer has to stay below what the host of the website lets through, about 4.5 MB when packed. */
const PAGE_CHARS = 7_000_000; const PAGE_RECORDS = 20_000;
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const tidy = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, '');
interface Pairing { byId: string; byName: string; locationId: string }
export const deviceActor = (d: Pick<DeviceRec, 'id' | 'name'>): Actor => ({ id: d.id, name: d.name, role: 'ADMIN' });

/** End the sign-ins of accounts whose password was changed, or that were switched off, on the other copy of the shop. */
export function endSessions(tx: Tx) {
  for (const c of tx.changes.values()) {
    if (c.t !== 'users') continue; const was = tx.state.get('users', c.id); const now = c.r as UserRec;
    if (was && (was.passwordHash !== now.passwordHash || (was.active && !now.active))) for (const s of tx.state.sessionsByUser.get(c.id) ?? []) tx.del('sessions', s);
  }
}

/** The website's side: which Windows PCs belong to this shop, what they sent, and what they still have to get. */
export class Devices {
  private app: App; private auth: Auth; private pairings: Stash<Pairing>; /** When each PC last asked, by this copy of the server. */ private seen = new Map<string, number>();
  constructor(app: App, auth: Auth) { this.app = app; this.auth = auth; this.pairings = new Stash(app, 'pair', 15); }

  /** A one-use code that an admin types into the PC. Only its digest is kept. */
  async pair(u: UserRec, locationId: string) {
    if (this.app.state.get('link', 'link')) throw conflict('IS_A_COPY', 'This PC is itself linked to a website. Add more PCs there.');
    const code = Array.from({ length: 8 }, () => LETTERS[randomInt(LETTERS.length)]).join(''); await this.pairings.put('pairing', { byId: u.id, byName: u.name, locationId }, digestOf(code)); return { code: `${code.slice(0, 4)}-${code.slice(4)}`, minutes: 15 };
  }
  async link(i: LinkAsk, ip: string, requestId: string): Promise<LinkAnswer> {
    if (i.protocol !== SYNC_PROTOCOL) throw versions(i.protocol); const guess = `pair:${ip}`; await this.auth.checkBackoff(guess); const digest = digestOf(tidy(i.code)); const p = await this.pairings.peek(digest, 'pairing', { latest: true });
    if (!p) { await this.auth.failed(guess); throw new AppError(403, 'PAIRING_CODE', 'That code is wrong or has expired. Make a new one on the website.'); }
    const key = randomBytes(32).toString('base64url');
    const { result } = await this.app.mutate({ op: 'device.link', actor: { id: p.byId, name: p.byName, role: 'ADMIN' }, requestId }, (tx) => {
      const used = `pair:${digest}`; if (tx.get('idempotency', used)) throw new AppError(403, 'PAIRING_CODE', 'That code was already used. Make a new one on the website.');
      tx.put('idempotency', { id: used, digest: '', userId: p.byId, op: 'pairing', at: tx.stamp.at, result: null });
      const code = `W${tx.next('deviceSeq')}`; const taken = new Set([...tx.state.all('registers')].map((x) => x.code)); let own = code; for (let n = 2; taken.has(own); n++) own = `${code}-${n}`; const names = new Set([...tx.state.all('registers')].map((x) => x.name)); const name = names.has(i.name) ? `${i.name.slice(0, 70)} (${code})` : i.name;
      const reg = tx.put('registers', { id: newId('reg'), code: own, name, locationId: tx.get('locations', p.locationId)?.active ? p.locationId : 'MAIN', active: true, ...tx.fresh() });
      const d = tx.put('devices', { id: newId('dev'), name: i.name, code, keyHash: digestOf(key), registerId: reg.id, active: true, taken: i.start, sentAt: null, seenAt: tx.stamp.at, app: i.app, ...tx.fresh() });
      tx.audit('device.link', d.id, `${d.name} (${code})`, { register: reg.name }); return { deviceId: d.id, code, name: d.name, registerId: reg.id };
    });
    await this.pairings.drop(digest); return { ...result, key, storeName: this.app.state.settings!.store.name };
  }
  /** Who is asking. The key is long and random, so it is compared by digest and never needs a slow hash. */
  async from(req: FastifyRequest): Promise<DeviceRec> {
    const m = /^Bearer (\w{4,60})\.([\w-]{20,100})$/.exec(String(req.headers.authorization ?? '')); const d = m ? this.app.state.get('devices', m[1]!) : undefined;
    if (!m || !d || !timingSafeEqual(Buffer.from(d.keyHash), Buffer.from(digestOf(m[2]!)))) { const guess = `device:${req.ip}`; await this.auth.checkBackoff(guess); await this.auth.failed(guess); throw new AppError(401, 'DEVICE_UNKNOWN', 'The website does not know this PC any more. Connect it again.'); }
    if (!d.active) throw new AppError(401, 'DEVICE_OFF', 'An admin disconnected this PC on the website.'); this.seen.set(d.id, Date.now()); return d;
  }

  async sync(d: DeviceRec, i: SyncAsk, requestId: string): Promise<Buffer> {
    if (i.protocol !== SYNC_PROTOCOL) throw versions(i.protocol); const s = i.send;
    // The place a PC has reached moves in the same entry as the records themselves. A request that is sent twice, or arrives late, finds that place taken and changes nothing.
    if (s?.steps.length && same(d.taken, s.from)) await this.app.mutate({ op: 'sync.receive', actor: deviceActor(d), requestId }, (tx) => {
      const now = tx.must('devices', d.id, 'PC'); if (!now.active) throw new AppError(401, 'DEVICE_OFF', 'An admin disconnected this PC on the website.'); if (!same(now.taken, s.from)) return;
      const notes = takeSteps(tx, s.steps as Step[], { id: d.id, code: d.code }); endSessions(tx);
      for (const n of notes.slice(0, 500)) tx.audit('sync.note', n.target, n.label, { kind: n.kind, text: n.text, pc: d.name });
      tx.update('devices', now, { taken: s.to, sentAt: tx.stamp.at, seenAt: tx.stamp.at, app: i.app });
    });
    else if (Date.now() - Date.parse(d.seenAt) > 12 * 3_600_000 || d.app !== i.app) await this.app.mutate({ op: 'sync.seen', actor: deviceActor(d), requestId }, (tx) => { const now = tx.must('devices', d.id, 'PC'); tx.update('devices', now, { seenAt: tx.stamp.at, app: i.app }); });
    return this.answer(d.id, i);
  }
  private async answer(deviceId: string, i: SyncAsk): Promise<Buffer> {
    const { state, journal } = this.app; const { seq, sum } = i.known; const gone = conflict('DIVERGED', 'The website was taken back to an earlier state, so the two copies no longer fit together. Connect this PC again.');
    if (seq > state.seq || (seq && (await journal.checksumAt(seq)) !== sum)) throw gone; const to = i.page?.to ?? state.seq; if (to > state.seq) throw gone;
    const parts: string[] = []; let chars = 0; let next: PageMark | null = null; const full = () => chars > PAGE_CHARS || parts.length >= PAGE_RECORDS; const add = (t: TableName, id: string, r: unknown) => { const x = JSON.stringify({ t, id, r: r ?? null }); parts.push(x); chars += x.length; };
    const keys = i.page?.kind === 'all' || !seq ? null : seq === to ? [] : await this.app.changedKeys(seq, to); if (i.page?.kind === 'changes' && !keys) throw conflict('START_OVER', 'Ask again from the start.');
    // Read together with the records, without a pause in between: the PC does its later changes again on top of them, so both have to be from the same moment.
    const taken = state.get('devices', deviceId)!.taken;
    if (keys) { for (let n = i.page?.n ?? 0; n < keys.length; n++) { if (full()) { next = { kind: 'changes', to, n }; break; } const at = keys[n]!.indexOf('/'); const t = keys[n]!.slice(0, at) as TableName; const id = keys[n]!.slice(at + 1); add(t, id, state.get(t, id)); } }
    else {
      const tables = sharedTables(state); const from = i.page?.t ? tables.indexOf(i.page.t) : 0;
      all: for (let k = Math.max(0, from); k < tables.length; k++) { const t = tables[k]!; let n = 0; const skip = k === from ? (i.page?.n ?? 0) : 0; for (const [id, r] of state.tables[t] as Map<string, unknown>) { if (n++ < skip) continue; if (full()) { next = { kind: 'all', to, t, n: n - 1 }; break all; } add(t, id, r); } }
    }
    const head: Omit<SyncAnswer, 'records'> = { protocol: SYNC_PROTOCOL, at: new Date().toISOString(), kind: keys ? 'changes' : 'all', to, sum: (await journal.checksumAt(to)) ?? '', taken, next };
    return zip(`${JSON.stringify(head).slice(0, -1)},"records":[${parts.join(',')}]}`);
  }

  list(): DeviceView[] {
    const s = this.app.state; return [...s.all('devices')].map((d) => ({ id: d.id, name: d.name, code: d.code, registerName: s.get('registers', d.registerId)?.name ?? '', active: d.active, sentAt: d.sentAt, seenAt: new Date(Math.max(Date.parse(d.seenAt), this.seen.get(d.id) ?? 0)).toISOString(), app: d.app, createdAt: d.createdAt, shiftOpen: s.openShiftByRegister.has(d.registerId) }));
  }
  /** The PC can no longer send or receive anything, and its register comes back to the shop, so that a drawer left open can be counted here. */
  async disconnect(id: string, actor: Actor, requestId: string) {
    await this.app.mutate({ op: 'device.disconnect', actor, requestId }, (tx) => {
      const d = tx.must('devices', id, 'PC'); if (!d.active) return; tx.update('devices', d, { active: false }); const reg = tx.get('registers', d.registerId); if (reg && !tx.state.openShiftByRegister.has(reg.id)) tx.update('registers', reg, { active: false }); tx.audit('device.disconnect', d.id, `${d.name} (${d.code})`);
    });
  }
}
const versions = (theirs: number) => new AppError(409, 'VERSION', theirs < SYNC_PROTOCOL ? 'This PC has an older version of the program than the website. Install the newest one.' : 'The website is older than the program on this PC. Update the website first.');
