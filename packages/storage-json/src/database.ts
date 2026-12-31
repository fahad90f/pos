import path from 'node:path';
import { promisify } from 'node:util';
import { gunzip, gzip } from 'node:zlib';
import { RecoveryIncident, StorageError, sha256 } from './files.ts';
import { commitPath, seal, unseal, type Applier, type Change, type CommitMeta, type Entry, type Envelope, type JournalOptions, type Landed, type PayloadRef, type Store } from './journal.ts';
import { DatabaseError, type Libsql, type Rows, type Stmt } from './libsql.ts';

const pack = promisify(gzip); const unpack = promisify(gunzip);
/** Another copy of the server recorded something first. Read it, then decide again. */
export class Behind extends Error { constructor() { super('Another server recorded a change first.'); this.name = 'Behind'; } }
/** The database now ends earlier than this server has read, because someone took it back to an earlier state. */
export class Rewound extends Error { constructor() { super('The database was taken back to an earlier state.'); this.name = 'Rewound'; } }
const FIX = 'Go back to an earlier state of the database in Turso, or load a backup into a new, empty database.'; const CLOSED = `${FIX} The store stays closed so nothing is lost.`;

/** One stored row stays well below the size at which the database refuses an answer. */
const PART = 1_000_000; const AT_ONCE = 4; const PAGE = 500; const PAGE_CHARS = 3_000_000;
interface Checkpoint { schemaVersion: number; seq: number; checksum: string; files: { table: string; id: string; sha256: string; count: number }[] }
/** Kinds of stored bytes. `shared` holds short-lived items that every copy of the server must see. */
export type BlobKind = 'payload' | 'checkpoint' | 'media' | 'shared';

/**
 * The same journal kept in a libSQL (Turso) database, for hosts without a disk of their own. Several copies of the
 * server may use it at once: a commit takes the next free number, and the database lets only one of them have it.
 */
export class DatabaseJournal implements Store {
  readonly kind = 'database'; readonly db: Libsql; readonly prefix: string; seq = 0; lastChecksum = ''; halted: string | null = null; snapshotSeq = 0; private applier: Applier | null = null; private readOnly = false; private opts: JournalOptions & { chunkSize: number; inlineLimit: number };
  /** A statement to send along each time new commits are asked for, and what to do with its answer. */
  along: { ask: () => Stmt; got: (r: Rows) => void } | null = null;
  constructor(db: Libsql, opts: JournalOptions & { prefix?: string }) { this.db = db; this.prefix = opts.prefix ?? 'pos_'; this.opts = { inlineLimit: 400, chunkSize: 2000, ...opts }; }
  private t(sql: string) { return sql.replaceAll('pos_', this.prefix); }
  sql(...stmts: Stmt[]) { return this.db.run(stmts.map(([s, ...a]) => [this.t(s), ...a] as const)); }
  private breathe() { return this.opts.breathe?.() ?? new Promise<void>((r) => setImmediate(r)); }

  async open(applier: Applier, o: { readOnly?: boolean } = {}) {
    this.applier = applier; this.readOnly = !!o.readOnly; this.seq = 0; this.lastChecksum = ''; const warnings: string[] = []; const has = new Set((await this.sql(["SELECT name FROM sqlite_master WHERE type = 'table'"]))[0]!.rows.map((r) => String(r[0])));
    const mine = ['commits', 'checkpoints', 'blobs', 'attempts', 'seen'].filter((x) => has.has(this.prefix + x));
    const leftover = async () => { for (const x of mine) if (x === 'checkpoints' || x === 'blobs') if ((await this.sql([`SELECT 1 FROM pos_${x} WHERE ${x === 'blobs' ? "kind <> 'shared'" : '1'} LIMIT 1`]))[0]!.rows.length) return x; return null; };
    const lost = (what: string) => new RecoveryIncident(`The commit history is missing, but ${this.prefix}${what} still holds data from an earlier store.`, `${this.prefix}commits`, `${FIX} If you want a new store, use an empty database.`);
    if (!mine.includes('commits')) { const x = await leftover(); if (x) throw lost(x); if (this.readOnly) return { created: true, replayed: 0, weight: 0, snapshot: 0, warnings }; }
    if (!this.readOnly && mine.length < 5) await this.sql(
      ['CREATE TABLE IF NOT EXISTS pos_commits (seq INTEGER PRIMARY KEY, checksum TEXT NOT NULL, tx TEXT NOT NULL, at TEXT NOT NULL, op TEXT NOT NULL, body TEXT NOT NULL)'],
      ['CREATE TABLE IF NOT EXISTS pos_checkpoints (seq INTEGER NOT NULL, id TEXT NOT NULL, manifest TEXT NOT NULL, PRIMARY KEY (seq, id))'],
      ['CREATE TABLE IF NOT EXISTS pos_blobs (kind TEXT NOT NULL, id TEXT NOT NULL, n INTEGER NOT NULL, parts INTEGER NOT NULL, owner TEXT NOT NULL, at INTEGER NOT NULL, expires INTEGER, body BLOB NOT NULL, PRIMARY KEY (kind, id, n))'],
      ['CREATE TABLE IF NOT EXISTS pos_attempts (k TEXT PRIMARY KEY, n INTEGER NOT NULL, until INTEGER NOT NULL)'],
      ['CREATE TABLE IF NOT EXISTS pos_seen (id TEXT PRIMARY KEY, seen INTEGER NOT NULL, recent INTEGER NOT NULL, at INTEGER NOT NULL)'],
    );
    const [h, cps] = await this.sql(['SELECT max(seq) FROM pos_commits'], ['SELECT seq, id, manifest FROM pos_checkpoints ORDER BY seq DESC']); const head = Number(h!.rows[0]![0] ?? 0); let base = 0;
    if (!head) { const x = await leftover(); if (x) throw lost(x); }
    for (const [seq, id, raw] of cps!.rows) {
      if (Number(seq) > head) throw new RecoveryIncident(`Checkpoint ${seq} is newer than the last commit ${head}: commits are missing.`, `${this.prefix}commits`, FIX);
      try { await this.loadCheckpoint(Number(seq), String(raw), applier); base = Number(seq); break; } catch (e) { if (e instanceof DatabaseError || e instanceof RecoveryIncident) throw e; warnings.push(`Checkpoint ${seq} (${id}) was not usable (${(e as Error).message}). Fell back to an older one.`); }
    }
    this.seq = base; this.snapshotSeq = base; applier.seq = base; let weight = 0; await this.advance((_seq, changes) => { weight += entryWeight(changes.length); });
    for (const w of warnings) this.opts.log?.(w);
    return { created: this.seq === 0, replayed: this.seq - base, weight, snapshot: base, warnings };
  }

  private check(seq: number, checksum: string, body: string): Envelope {
    const where = `${this.prefix}commits, row ${seq}`; const e = unseal(`${checksum}\n${body}`, where, CLOSED);
    if (e.seq !== seq) throw new RecoveryIncident(`${where} contains commit ${e.seq}.`, where, CLOSED);
    if (e.schemaVersion > this.opts.schemaVersion) throw new RecoveryIncident(`This data was written by a newer version (schema ${e.schemaVersion}).`, where, 'Install the newer version of the app.'); return e;
  }
  /** Read what other copies of the server have recorded since, check it and take it over in order. */
  async advance(landed: (seq: number, changes: Change[], op: string) => void): Promise<void> {
    for (let n = 0; ; ) {
      const from = this.seq; const also = this.along;
      const [top, r, extra] = await this.sql(['SELECT max(seq) FROM pos_commits'], [`SELECT seq, checksum, body FROM (SELECT seq, checksum, body, sum(length(body)) OVER (ORDER BY seq) AS total FROM pos_commits WHERE seq > ? ORDER BY seq LIMIT ${PAGE}) WHERE total < ${PAGE_CHARS} OR seq = ? + 1 ORDER BY seq`, from, from], ...(also ? [also.ask()] : [])); if (also) also.got(extra!);
      const max = Number(top!.rows[0]![0] ?? 0); if (max < from) throw new Rewound();
      if (!r!.rows.length && max > this.seq) throw new RecoveryIncident(`Commit ${this.seq + 1} is missing.`, `${this.prefix}commits, row ${this.seq + 1}`, CLOSED);
      for (const [s, sum, body] of r!.rows) {
        const seq = Number(s); const e = this.check(seq, String(sum), String(body)); const changes = seq > this.seq ? await this.changesOf(e) : [];
        // This server may have recorded something itself while the rows were on their way.
        if (seq <= this.seq) continue;
        const where = `${this.prefix}commits, row ${this.seq + 1}`; if (seq !== this.seq + 1) throw new RecoveryIncident(`Commit ${this.seq + 1} is missing (found ${seq} next).`, where, CLOSED);
        if (e.prev !== this.lastChecksum) throw new RecoveryIncident(`Commit ${seq} does not follow commit ${seq - 1}: the history was altered.`, where, CLOSED);
        this.applier!.applyChanges(changes, seq); this.applier!.seq = seq; this.seq = seq; this.lastChecksum = String(sum); landed(seq, changes, e.op); if (++n % 100 === 0) await this.breathe();
      }
      if (this.seq >= max) return;
    }
  }
  async *since(after: number, to: number): AsyncGenerator<Entry> {
    for (let from = after; from < to; ) {
      const [r] = await this.sql([`SELECT seq, checksum, body FROM (SELECT seq, checksum, body, sum(length(body)) OVER (ORDER BY seq) AS total FROM pos_commits WHERE seq > ? AND seq <= ? ORDER BY seq LIMIT ${PAGE}) WHERE total < ${PAGE_CHARS} OR seq = ? + 1 ORDER BY seq`, from, to, from]); if (!r!.rows.length) return;
      for (const [s, sum, body] of r!.rows) { const e = this.check(Number(s), String(sum), String(body)); from = e.seq; yield { seq: e.seq, checksum: String(sum), op: e.op, changes: await this.changesOf(e) }; }
    }
  }
  async checksumAt(seq: number) { if (seq === this.seq && seq) return this.lastChecksum; const row = (await this.sql(['SELECT checksum FROM pos_commits WHERE seq = ?', seq]))[0]!.rows[0]; return row ? String(row[0]) : null; }
  async read(seq: number) {
    const row = (await this.sql(['SELECT checksum, body FROM pos_commits WHERE seq = ?', seq]))[0]!.rows[0]; if (!row) throw new RecoveryIncident(`Commit ${seq} is missing.`, `${this.prefix}commits, row ${seq}`, FIX);
    return { envelope: this.check(seq, String(row[0]), String(row[1])), checksum: String(row[0]) };
  }
  private async payload(p: PayloadRef, seq: number): Promise<Buffer> {
    const where = `${this.prefix}blobs, ${p.path}`; const fix = `${FIX} The store stays closed so a partial import is never shown.`;
    const raw = await this.blob('payload', p.path); if (!raw) throw new RecoveryIncident(`Commit ${seq} needs ${p.path}, which is missing.`, where, fix);
    if (raw.length !== p.bytes || sha256(raw) !== p.sha256) throw new RecoveryIncident(`${p.path} is damaged.`, where, fix); return raw;
  }
  async changesOf(e: Envelope): Promise<Change[]> { const out = [...e.changes]; for (const raw of await inTurn(e.payloads, (p) => this.payload(p, e.seq))) { for (const c of JSON.parse(raw.toString('utf8')) as Change[]) out.push(c); await this.breathe(); } return out; }

  /** Store bulk changes in checksummed parts. They stay invisible until a commit refers to them. */
  async stage(txId: string, changes: Change[]): Promise<PayloadRef[]> {
    const refs: PayloadRef[] = []; const bodies: Buffer[] = [];
    for (let i = 0; i < changes.length; i += this.opts.chunkSize) { const part = changes.slice(i, i + this.opts.chunkSize); const body = Buffer.from(JSON.stringify(part)); refs.push({ path: `payloads/${txId}/${String(refs.length + 1).padStart(5, '0')}.json`, bytes: body.length, sha256: sha256(body), count: part.length }); bodies.push(body); await this.breathe(); }
    try { await inTurn(refs, (r, i) => this.putBlob('payload', r.path, bodies[i]!)); } catch (e) { void this.unstage(txId); throw saving(e, false); } return refs;
  }
  async unstage(txId: string) { await this.sql(["DELETE FROM pos_blobs WHERE kind = 'payload' AND id >= ? AND id < ?", `payloads/${txId}/`, `payloads/${txId}0`]).catch(() => undefined); }

  /**
   * Take the next number after `base`. The number can be given out once only, so of two servers that decided on the
   * same facts one succeeds and the other learns it is `Behind`. The commit must follow the one it was based on, and sending it twice is harmless.
   */
  async commit(meta: CommitMeta, changes: Change[], payloads: PayloadRef[], base: number, landed: Landed): Promise<number> {
    if (this.readOnly) throw new StorageError('This database was opened read-only.', false); if (base !== this.seq) throw new Behind(); const prev = this.lastChecksum; let inline = changes;
    if (!payloads.length && changes.length > this.opts.inlineLimit) { payloads = await this.stage(meta.txId, changes); inline = []; }
    const seq = base + 1; const raw = seal({ schemaVersion: this.opts.schemaVersion, seq, prev, ...meta, changes: inline, payloads }); const checksum = raw.slice(0, 64); const staged = inline !== changes;
    try {
      await this.opts.fault?.('before-publish', meta.op);
      const [, now] = await this.sql(['INSERT INTO pos_commits (seq, checksum, tx, at, op, body) SELECT ?, ?, ?, ?, ?, ? WHERE ? = 0 OR EXISTS (SELECT 1 FROM pos_commits WHERE seq = ? AND checksum = ?) ON CONFLICT DO NOTHING', seq, checksum, meta.txId, meta.at, meta.op, raw.slice(65), base, base, prev], ['SELECT checksum FROM pos_commits WHERE seq = ?', seq]);
      await this.opts.fault?.('after-publish', meta.op); if (now!.rows[0]?.[0] !== checksum) throw new Behind();
    } catch (e) { const sure = !(e instanceof DatabaseError && e.uncertain); if (staged && sure) void this.unstage(meta.txId); throw e instanceof Behind ? e : saving(e, !sure); }
    // While this answer was on its way, the server may already have read the commit back from the database.
    if (this.seq < seq) { this.seq = seq; this.lastChecksum = checksum; this.applier!.seq = seq; landed(seq); }
    await this.opts.fault?.('before-ack', meta.op); return seq;
  }
  async verifyAll(): Promise<number> {
    let prev = ''; for (let n = 1; n <= this.seq; n++) { const { envelope, checksum } = await this.read(n); if (envelope.prev !== prev) throw new RecoveryIncident(`Commit ${n} does not follow commit ${n - 1}.`, `${this.prefix}commits, row ${n}`, FIX); await this.changesOf(envelope); prev = checksum; } return this.seq;
  }

  /* ---------- Checkpoints: shorten the start, never the only copy of anything ---------- */
  async snapshot(applier: Applier): Promise<number> {
    const seq = this.seq; const checksum = this.lastChecksum; if (this.readOnly || !seq || seq === this.snapshotSeq) return this.snapshotSeq; const tables = applier.snapshotTables();
    const newest = Number((await this.sql(['SELECT max(seq) FROM pos_checkpoints']))[0]!.rows[0]![0] ?? 0); if (newest > seq - 100 && newest > this.snapshotSeq) { this.snapshotSeq = newest; return newest; }
    const id = `${String(seq).padStart(12, '0')}-${Math.random().toString(36).slice(2, 8)}`; const m: Checkpoint = { schemaVersion: this.opts.schemaVersion, seq, checksum, files: [] };
    for (const t of tables) for (let i = 0, n = 0; i < t.records.length; i += this.opts.chunkSize, n++) {
      const part = t.records.slice(i, i + this.opts.chunkSize); const body = Buffer.from(JSON.stringify(part)); const name = `${id}/${t.name}-${n}`; m.files.push({ table: t.name, id: name, sha256: sha256(body), count: part.length }); await this.putBlob('checkpoint', name, body); await this.breathe();
    }
    const body = JSON.stringify(m); await this.sql(['INSERT INTO pos_checkpoints (seq, id, manifest) VALUES (?, ?, ?) ON CONFLICT DO NOTHING', seq, id, `${sha256(body)}\n${body}`]); this.snapshotSeq = Math.max(this.snapshotSeq, seq);
    await this.sql(['DELETE FROM pos_checkpoints WHERE seq < (SELECT min(seq) FROM (SELECT seq FROM pos_checkpoints ORDER BY seq DESC LIMIT 2))']); return seq;
  }
  private async loadCheckpoint(seq: number, raw: string, applier: Applier) {
    const body = raw.slice(65); if (sha256(body) !== raw.slice(0, 64)) throw new Error('its manifest is damaged'); const m = JSON.parse(body) as Checkpoint; if (m.seq !== seq || m.schemaVersion !== this.opts.schemaVersion) throw new Error('its manifest does not match this version');
    const c = (await this.sql(['SELECT checksum FROM pos_commits WHERE seq = ?', seq]))[0]!.rows[0]?.[0]; if (c !== m.checksum) throw new RecoveryIncident(`Checkpoint ${seq} does not belong to this history.`, `${this.prefix}commits, row ${seq}`, FIX);
    // Check every part before loading any, so a bad checkpoint leaves nothing behind.
    const parts = await inTurn(m.files, async (f) => { const b = await this.blob('checkpoint', f.id); if (!b || sha256(b) !== f.sha256) throw new Error(`${f.id} is damaged`); return JSON.parse(b.toString('utf8')) as unknown[]; });
    for (const [i, f] of m.files.entries()) { applier.loadRecords(f.table, parts[i]!); await this.breathe(); } this.lastChecksum = m.checksum;
  }

  /* ---------- Bytes ---------- */
  async putBlob(kind: BlobKind, id: string, data: Buffer, o: { owner?: string; expires?: number } = {}) {
    const z = kind === 'media' ? data : await pack(data); const parts = Math.max(1, Math.ceil(z.length / PART)); const now = Date.now();
    for (let n = 0; n < parts; n++) await this.sql(['INSERT OR REPLACE INTO pos_blobs (kind, id, n, parts, owner, at, expires, body) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', kind, id, n, parts, o.owner ?? '', now, o.expires ?? null, z.subarray(n * PART, (n + 1) * PART)]);
    if (kind === 'shared') await this.sql(["DELETE FROM pos_blobs WHERE kind = 'shared' AND id = ? AND n >= ?", id, parts]);
  }
  /** null when it does not exist, has expired, belongs to someone else or was not stored completely. */
  async blob(kind: BlobKind, id: string, owner?: string): Promise<Buffer | null> {
    const out: Buffer[] = [];
    for (let n = 0, parts = 1; n < parts; n += AT_ONCE) {
      const { rows } = (await this.sql([`SELECT parts, owner, expires, body FROM pos_blobs WHERE kind = ? AND id = ? AND n >= ? ORDER BY n LIMIT ${AT_ONCE}`, kind, id, n]))[0]!; if (!rows.length) return null; parts = Number(rows[0]![0]);
      for (const r of rows) { if ((owner !== undefined && r[1] !== owner) || (r[2] !== null && Number(r[2]) < Date.now())) return null; out.push(r[3] as Buffer); } if (out.length < Math.min(parts, n + AT_ONCE)) return null;
    }
    const z = Buffer.concat(out); return kind === 'media' ? z : unpack(z);
  }
  async dropBlob(kind: BlobKind, id: string) { await this.sql(['DELETE FROM pos_blobs WHERE kind = ? AND id = ?', kind, id]); }
  async putMedia(name: string, data: Buffer) { try { await this.putBlob('media', name, data); } catch (e) { throw saving(e, false); } }
  async media(name: string) { const b = await this.blob('media', name); if (!b) throw new Error(`${name} is not in the database.`); return b; }
  /** Throw out what has expired, and what an interrupted import or checkpoint left behind more than a day ago. */
  async sweep() {
    const now = Date.now(); const old = now - 86_400_000;
    await this.sql(['DELETE FROM pos_blobs WHERE expires IS NOT NULL AND expires < ?', now], ['DELETE FROM pos_attempts WHERE until < ?', old], ['DELETE FROM pos_seen WHERE at < ?', now - 14 * 86_400_000],
      ["DELETE FROM pos_blobs WHERE kind = 'checkpoint' AND at < ? AND substr(id, 1, instr(id, '/') - 1) NOT IN (SELECT id FROM pos_checkpoints)", old],
      ["DELETE FROM pos_blobs WHERE kind = 'payload' AND at < ? AND substr(id, 10, instr(substr(id, 10), '/') - 1) NOT IN (SELECT tx FROM pos_commits)", old]);
  }

  /** The same files, byte for byte, that a store kept on disk would have. */
  async *files(): AsyncGenerator<{ path: string; body: Buffer; checksum?: string }> {
    const last = this.seq;
    for (let n = 1; n <= last; n += 100) for (const [s, sum, body] of (await this.sql(['SELECT seq, checksum, body FROM pos_commits WHERE seq >= ? AND seq <= ? ORDER BY seq', n, Math.min(last, n + 99)]))[0]!.rows) {
      const e = this.check(Number(s), String(sum), String(body)); yield { path: commitPath(e.seq), body: Buffer.from(`${sum}\n${body}`), checksum: String(sum) }; for (const p of e.payloads) yield { path: p.path, body: await this.payload(p, e.seq) };
    }
    for (const [id] of (await this.sql(["SELECT id FROM pos_blobs WHERE kind = 'media' AND n = 0 ORDER BY id"]))[0]!.rows) yield { path: path.posix.join('private-media', String(id)), body: await this.media(String(id)) };
  }
  /** Copy a checked store into this database, which must be empty. The commits go last, and the very first one at the end, so an interrupted copy can never be mistaken for a store. */
  async copyFrom(from: Store): Promise<number> {
    if (this.seq || (await this.sql(['SELECT 1 FROM pos_blobs WHERE kind <> ? LIMIT 1', 'shared']))[0]!.rows.length) throw new Error('This database already holds a store. Load the backup into a new, empty database.');
    const commits: Stmt[] = [];
    for await (const f of from.files()) {
      if (f.path.startsWith('payloads/')) await this.putBlob('payload', f.path, f.body); else if (f.path.startsWith('private-media/')) await this.putBlob('media', f.path.slice(14), f.body);
      else { const raw = f.body.toString('utf8'); const e = unseal(raw, f.path); commits.push(['INSERT INTO pos_commits (seq, checksum, tx, at, op, body) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING', e.seq, raw.slice(0, 64), e.txId, e.at, e.op, raw.slice(65)]); }
    }
    commits.reverse(); for (let i = 0; i < commits.length; ) { let size = 0; const some: Stmt[] = []; while (i < commits.length && some.length < 100 && size < 2 * PART) { size += String(commits[i]![6]).length; some.push(commits[i++]!); } await this.sql(...some); } return commits.length;
  }
  async close(applier?: Applier) { if (applier && !this.readOnly && this.seq - this.snapshotSeq > 100) await this.snapshot(applier).catch((e) => this.opts.log?.(`Checkpoint on shutdown failed: ${(e as Error).message}`)); }
  /** A database has no disk to watch. */
  freeBytes() { return null; }
}
/** How much a commit adds to the next start, so one large import counts for more than one sale. */
export const entryWeight = (changes: number) => 1 + Math.floor(changes / 100);
/** A few requests at a time, with the answers in the original order. */
async function inTurn<A, B>(items: A[], fn: (a: A, i: number) => Promise<B>): Promise<B[]> { const out: B[] = []; for (let i = 0; i < items.length; i += AT_ONCE) out.push(...(await Promise.all(items.slice(i, i + AT_ONCE).map((x, k) => fn(x, i + k))))); return out; }
const saving = (e: unknown, uncertain: boolean) => (e instanceof StorageError ? e : new StorageError(uncertain ? 'The database did not answer in time, so this may or may not be saved.' : `The data could not be saved: ${lower((e as Error).message)}`, uncertain, e));
const lower = (s: string) => (s.startsWith('The ') ? `t${s.slice(1)}` : s);
