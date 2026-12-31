import { EventEmitter } from 'node:events';
import { AppError, SCHEMA_VERSION, conflict, type TableName } from '@pos/contracts';
import { State, Tx, bootstrap, isShared, newId, SYSTEM, type Actor, type Change, breathe, turnOver, urgently } from '@pos/domain';
import { Behind, DatabaseError, DatabaseJournal, entryWeight, Journal, Libsql, RecoveryIncident, Rewound, StorageError, sha256, type Applier, type FaultPoint, type Store } from '@pos/storage-json';
import type { Config } from './config.ts';

export type Log = (level: 'info' | 'warn' | 'error', msg: string, extra?: object) => void;
export interface WriteMeta { op: string; actor: Actor; requestId: string; idem?: { key: string; digest: string } | null }
export interface Timing { n: number; queue: number[]; commit: number[] }

/** Owns the committed state and the single writer queue. Every change to business data goes through `mutate` or `bulk`. */
export class App {
  readonly cfg: Config; readonly log: Log; readonly events = new EventEmitter();
  state = new State(); journal: Store; ready = false; incident: { code?: 'TEMPORARY_DISK' | 'PREVIEW_SITE' | 'DATABASE'; message: string; file: string; fix: string } | null = null;
  recovery: { replayed: number; snapshot: number; ms: number; warnings: string[] } | null = null;
  readonly inFlight = new Set<string>(); readonly timing: Timing = { n: 0, queue: [], commit: [] };
  private tail: Promise<unknown> = Promise.resolve(); private sinceSnapshot = 0; closing = false;
  lastBackup: { at: string | null; ok: boolean; message: string } = { at: null, ok: true, message: 'No backup yet' };

  constructor(cfg: Config, log: Log) { this.cfg = cfg; this.log = log; this.events.setMaxListeners(200); this.journal = this.makeJournal(); }
  private makeJournal(): Store {
    const o = { schemaVersion: SCHEMA_VERSION, breathe, log: (m: string, x?: object) => this.log('warn', m, x), ...(this.cfg.fault ? { fault: (p: FaultPoint, op: string) => this.injectFault(p, op) } : {}) }; const d = this.cfg.database;
    return d ? new DatabaseJournal(new Libsql(d), { ...o, ...(d.prefix ? { prefix: d.prefix } : {}) }) : new Journal(this.cfg.dataDir, o);
  }
  /** The shared database, or null when this server alone owns a data folder. */
  get db(): DatabaseJournal | null { return this.journal.kind === 'database' ? (this.journal as DatabaseJournal) : null; }
  /** Test mode only: stop dead at a chosen point of a chosen operation. */
  private injectFault(p: FaultPoint, op: string) { const [point, target] = this.cfg.fault!.split('/'); if (point === p && target === op) process.kill(process.pid, 'SIGKILL'); }
  readonly applier: Applier = {
    seq: 0,
    applyChanges: (c, seq) => this.state.apply(c as Change[], seq),
    snapshotTables: () => (Object.keys(this.state.tables) as TableName[]).filter((t) => this.state.tables[t].size).map((name) => ({ name, records: [...this.state.tables[name].values()] })),
    loadRecords: (t, records) => { for (const r of records as { id: string }[]) this.state.applyOne({ t: t as TableName, id: r.id, r }); },
  };

  async open(o: { readOnly?: boolean } = {}) {
    const t0 = performance.now(); this.state.freeze = this.cfg.testMode; this.incident = null;
    if (this.cfg.database && this.cfg.previewSite) {
      this.incident = { code: 'PREVIEW_SITE', message: 'This is a preview of the site, and previews do not open the shop\'s database.', file: '', fix: 'Use the production address. To try things here, give previews their own database and set POS_PREVIEW_DATABASE to 1 for the Preview environment only.' };
      this.log('error', 'The store was not opened', this.incident); return;
    }
    // On a host that throws files away, an empty store would look normal and lose every sale at the next stop. Nothing is created there unless the owner asks for a trial.
    if (this.cfg.temporaryDisk && !this.cfg.database && !this.cfg.allowTemporaryStore && !o.readOnly) {
      this.incident = { code: 'TEMPORARY_DISK', message: 'This host does not keep files, so sales would be lost.', file: '', fix: 'Connect a Turso database with TURSO_DATABASE_URL and TURSO_AUTH_TOKEN and deploy again, as described in docs/VERCEL.md. For a trial with made-up data only, set POS_ALLOW_TEMPORARY_STORE to 1 instead.' };
      this.log('error', 'The store was not opened', this.incident); return;
    }
    try {
      const r = await this.journal.open(this.applier, o); this.state.seq = this.journal.seq;
      this.recovery = { replayed: r.replayed, snapshot: r.snapshot, warnings: r.warnings, ms: Math.round(performance.now() - t0) };
      if (r.created && this.had) throw new RecoveryIncident('The database is empty, but this server had a store open in it.', '', 'Go back to an earlier state of the database in Turso, or load a backup into a new, empty database. The store stays closed so nothing is lost.');
      if (r.created && !o.readOnly) await this.write({ op: 'bootstrap', actor: SYSTEM, requestId: 'startup' }, (tx) => { if (!tx.state.settings) bootstrap(tx); return null; });
      else if (r.created) throw new RecoveryIncident('There is no store here yet.', '', 'Start the server once to create it.');
      else if (!this.state.settings) throw new RecoveryIncident('The store settings are missing from the recovered data.', 'commits', 'Restore from a backup.');
      this.ready = this.had = true; if (!o.readOnly) this.indexWords(); this.sinceSnapshot = r.weight;
      this.log('info', 'Store opened', { sequence: this.state.seq, ...this.recovery });
    } catch (e) {
      // A database that does not answer may be back in a moment, so the next request tries again. Until then nothing is shown or saved.
      const down = this.cfg.database ? this.databaseTrouble(e) : null; if (down) { this.incident = down; this.state = new State(); this.retryAt = Date.now() + 2000; this.log('error', 'The database could not be opened', { message: down.message }); return; }
      if (!(e instanceof RecoveryIncident)) throw e;
      // Never start empty or half-loaded: keep the evidence, refuse all work and say what to do.
      this.incident = { message: e.message, file: e.file, fix: e.fix }; this.state = new State(); this.retryAt = Date.now() + 30_000;
      this.log('error', 'Recovery stopped', this.incident);
    }
  }

  /* ---------- Several copies of the server on one database ---------- */
  private retryAt = 0; /** A store was open here before. */ private had = false; private pulling: Promise<void> | null = null; private next: Promise<void> | null = null;
  private databaseTrouble(e: unknown): App['incident'] {
    const d = e instanceof DatabaseError ? e : e instanceof AppError && e.code === 'DATABASE' ? e : (e as Error).cause instanceof DatabaseError ? ((e as Error).cause as DatabaseError) : null; if (!d) return null;
    return { code: 'DATABASE', message: d.message, file: '', fix: d instanceof DatabaseError && d.kind === 'refused' ? 'Check TURSO_DATABASE_URL and TURSO_AUTH_TOKEN in the settings of the host, then deploy again.' : 'Nothing was changed. Try again in a moment. If it goes on, look at the database in Turso.' };
  }
  /** Take in everything recorded up to the moment of this call. Calls made while a look is under way share the next one. */
  fresh(): Promise<void> {
    if (!this.cfg.database) return Promise.resolve();
    if (!this.pulling) return (this.pulling = this.pull().finally(() => { this.pulling = null; }));
    return (this.next ??= this.pulling.catch(() => undefined).then(() => { this.next = null; return this.fresh(); }));
  }
  private async pull() {
    // Nobody can restart a server that the host runs, so a closed store looks again by itself after a while. Looking changes nothing.
    if (!this.ready) { if (this.retryAt && Date.now() >= this.retryAt && !this.closing) await this.reopen(); return; }
    try { await this.db!.advance((seq, changes, op) => this.published(seq, changes as Change[], op)); } catch (e) {
      // Either someone took the database back to an earlier state, or it is damaged. Reading it from the start tells which.
      if (e instanceof Rewound || e instanceof RecoveryIncident || (e instanceof DatabaseError && /no such table/i.test(e.message))) { this.log('warn', 'The database no longer continues what this server had read. Reading it again', { message: e.message }); return this.reopen(); }
      const down = this.databaseTrouble(e); if (!down) throw e; this.log('error', 'The database did not answer', { message: down.message }); throw new AppError(503, 'DATABASE', `${down.message} ${down.fix}`);
    }
  }
  private async reopen() { this.ready = false; const { along } = this.db!; this.ring.length = 0; this.retryAt = 0; this.state = new State(); this.journal = this.makeJournal(); this.db!.along = along; await this.open(); }

  /** The last changes, for pages that ask what is new instead of keeping a connection open. */
  private readonly ring: { seq: number; topics: string[]; /** The shared records it touched, or null when they were too many to keep. */ keys: string[] | null }[] = [];
  /** Kinds of records changed after `since`, or null when that is too long ago to tell. */
  changedSince(since: number): string[] | null { if (since === this.state.seq) return []; if (since > this.state.seq || !this.ring.length || this.ring[0]!.seq > since + 1) return null; return [...new Set(this.ring.filter((x) => x.seq > since).flatMap((x) => x.topics))]; }
  /** Shared records touched after entry `after` up to `to`, in the order they were first touched. null when that is so much that sending everything is no more work. */
  async changedKeys(after: number, to: number): Promise<string[] | null> {
    const some = this.ring.filter((x) => x.seq > after && x.seq <= to); if (some.length === to - after && some.every((x) => x.keys)) return [...new Set(some.flatMap((x) => x.keys!))];
    if (to - after > 3000) return null; const out = new Set<string>(); for await (const e of this.journal.since(after, to)) { for (const c of e.changes as Change[]) if (isShared(c.t)) out.add(`${c.t}/${c.id}`); if (out.size > 200_000) return null; } return [...out];
  }
  private lastSweep = 0;
  /** Housekeeping in the database. Done while answering a page's quiet question, because such a host stops the server between requests. */
  async upkeep() {
    if (!this.db || !this.ready || this.closing) return;
    try { if (this.sinceSnapshot >= 200) { this.sinceSnapshot = 0; await this.db.snapshot(this.applier); } if (Date.now() - this.lastSweep > 3_600_000) { this.lastSweep = Date.now(); await this.db.sweep(); } } catch (e) { this.log('error', 'Database upkeep failed', { message: (e as Error).message }); }
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const t0 = performance.now();
    const run = this.tail.then(async () => { this.sample(this.timing.queue, performance.now() - t0); const t1 = performance.now(); try { return await fn(); } finally { this.sample(this.timing.commit, performance.now() - t1); this.timing.n++; } });
    this.tail = run.catch(() => undefined); return run;
  }
  private sample(a: number[], v: number) { a.push(v); if (a.length > 5000) a.splice(0, 2500); }
  private guard() {
    if (this.closing) throw new AppError(503, 'SHUTTING_DOWN', 'The server is restarting. Try again in a moment.');
    const free = this.journal.freeBytes(); if (!this.journal.halted && free !== null && free < 5 * 1024 * 1024) throw new AppError(503, 'DISK_FULL', 'The server disk is full. Nothing was saved. Free some space and try again.');
  }
  /** A repeat of a finished request gets the original answer; the same key with other content is refused. */
  replay(m: WriteMeta): { result: unknown } | null {
    if (!m.idem) return null; const r = this.state.get('idempotency', `${m.op}:${m.idem.key}`); if (!r) return null;
    if (r.digest !== m.idem.digest || r.userId !== m.actor.id) throw conflict('IDEMPOTENCY_REUSE', 'This request key was already used for something else.');
    return { result: r.result };
  }
  private toAppError(e: unknown): unknown {
    if (e instanceof StorageError) { this.log('error', 'Write failed', { message: e.message, uncertain: e.uncertain }); return this.db && e.uncertain ? new AppError(503, 'UNCERTAIN', `${e.message} Try again to check; it is never recorded twice.`) : new AppError(503, e.uncertain ? 'WRITER_HALTED' : 'WRITE_FAILED', e.uncertain ? e.message : `${e.message} Nothing was changed.`); }
    return e;
  }
  private commitMeta(m: WriteMeta, tx: Tx, txId: string) { return { txId, at: tx.stamp.at, businessDate: tx.stamp.businessDate, actorId: m.actor.id, op: m.op, requestId: m.requestId, requestDigest: m.idem?.digest ?? '' }; }
  private rememberResult(tx: Tx, m: WriteMeta, result: unknown) { if (m.idem) tx.put('idempotency', { id: `${m.op}:${m.idem.key}`, digest: m.idem.digest, userId: m.actor.id, op: m.op, at: tx.stamp.at, result: result ?? null }); }
  /** Take over what this server has just recorded, unless the store was read again from the start in the meantime. */
  private land(tx: Tx, changes: Change[], seq: number, op: string) { if (tx.state !== this.state) return; this.state.apply(changes, seq); this.recorded?.({ seq, checksum: this.journal.lastChecksum, op, changes }); this.published(seq, changes, op); }
  /** On a linked PC: told every entry at the moment it is recorded here. */
  recorded: ((e: { seq: number; checksum: string; op: string; changes: Change[] }) => void) | null = null;
  private published(seq: number, changes: Change[], op: string) {
    if (this.ring.length && this.ring[this.ring.length - 1]!.seq !== seq - 1) this.ring.length = 0;
    this.applier.seq = seq; const topics = [...new Set(changes.map((c) => c.t))].filter((t) => !['audit', 'idempotency', 'counters', 'sessions', 'link'].includes(t));
    this.ring.push({ seq, topics, keys: changes.length > 5000 ? null : changes.filter((c) => isShared(c.t)).map((c) => `${c.t}/${c.id}`) }); if (this.ring.length > 2000) this.ring.splice(0, 1000);
    if (topics.length) this.events.emit('commit', { seq, topics, op });
    this.sinceSnapshot += this.db ? entryWeight(changes.length) : 1 + Math.floor(changes.length / 500);
    if (this.state.words.waiting > 200) this.indexWords();
    if (!this.db && this.sinceSnapshot >= 1000) { this.sinceSnapshot = 0; void this.journal.snapshot(this.applier).catch((e) => this.log('error', 'Checkpoint failed', { message: (e as Error).message })); }
  }

  private indexing = false;
  /** Read new search words a few at a time, between requests. */
  indexWords() { if (this.indexing) return; this.indexing = true; const step = () => { if (this.state.indexWords(250) && !this.closing) setImmediate(step); else this.indexing = false; }; setImmediate(step); }

  /** Another server was first: take in what it recorded, so the same operation can be decided again on the new facts. */
  private async behind(e: unknown, attempt: number) {
    if (!(e instanceof Behind)) throw e; if (attempt >= 25) throw conflict('BUSY', 'Too many changes are being saved at once. Nothing was changed. Try again.');
    if (attempt > 2) await new Promise((r) => setTimeout(r, Math.random() * 20 * attempt));
    if (!this.ready) return this.db!.advance((seq, changes, op) => this.published(seq, changes as Change[], op));
    await this.fresh(); if (!this.ready) throw new AppError(503, 'NOT_READY', 'The store is not available.');
  }
  private async write<T>(m: WriteMeta, fn: (tx: Tx) => T): Promise<{ result: T; replayed: boolean }> {
    for (let attempt = 0; ; attempt++) {
      const again = this.replay(m); if (again) return { result: again.result as T, replayed: true };
      this.guard(); const base = this.journal.seq; const tx = new Tx(this.state, m.actor, new Date(), m.requestId); const result = fn(tx); if (!tx.changes.size) return { result, replayed: false };
      this.rememberResult(tx, m, result); const changes = tx.finish();
      try { await this.journal.commit(this.commitMeta(m, tx, newId('tx')), changes, [], base, (seq) => this.land(tx, changes, seq, m.op)); return { result, replayed: false }; } catch (e) { await this.behind(e, attempt); }
    }
  }

  /**
   * Run one operation inside the writer. `fn` must be synchronous, so nothing can change underneath it, and must only
   * touch `tx`: with a shared database it runs again when another server recorded something first.
   */
  async mutate<T>(m: WriteMeta, fn: (tx: Tx) => T, after?: (r: T) => void): Promise<{ result: T; replayed: boolean }> {
    if (!this.ready) throw new AppError(503, 'NOT_READY', 'The store is not available.');
    const tag = m.idem ? `${m.op}:${m.idem.key}` : null; if (tag) this.inFlight.add(tag);
    try { return await urgently(() => this.enqueue(async () => { const r = await this.write(m, fn); if (!r.replayed) after?.(r.result); return r; })); } catch (e) { throw this.toAppError(e); } finally { if (tag) this.inFlight.delete(tag); }
  }

  /**
   * Large job: prepare and flush everything outside the writer, then enter it only to confirm that nothing
   * it read has changed and to publish one commit. Tills wait for that last step alone.
   */
  async bulk<T>(m: WriteMeta, prepare: (tx: Tx) => Promise<T>, progress?: (stage: string) => void): Promise<{ result: T; replayed: boolean }> {
    if (!this.ready) throw new AppError(503, 'NOT_READY', 'The store is not available.');
    const tag = m.idem ? `${m.op}:${m.idem.key}` : null;
    // Two clicks on the same confirmation: the second waits for the first and then receives its result.
    while (tag && this.inFlight.has(tag)) await new Promise((r) => setTimeout(r, 50));
    if (tag) this.inFlight.add(tag);
    try {
      for (let attempt = 0; attempt < 4; attempt++) {
        const again = this.replay(m); if (again) return { result: again.result as T, replayed: true }; this.guard();
        const tx = new Tx(this.state, m.actor, new Date(), m.requestId); tx.reads = new Map(); progress?.('Preparing'); const result = await prepare(tx); this.rememberResult(tx, m, result);
        const changes: Change[] = []; for (const c of tx.changes.values()) { changes.push(tx.sealed(c)); if (turnOver()) await breathe(); }
        const txId = newId('tx'); progress?.('Writing'); const payloads = await this.journal.stage(txId, changes); progress?.('Publishing');
        try {
          const done = await this.enqueue(async () => {
            for (let k = 0; ; k++) {
              if (this.replay(m)) return 'retry'; if (!tx.readsStillCurrent()) return 'retry';
              try { await this.journal.commit(this.commitMeta(m, tx, txId), [], payloads, this.journal.seq, (seq) => this.land(tx, changes, seq, m.op)); return 'done'; } catch (e) { await this.behind(e, k); }
            }
          });
          if (done === 'done') { if (!this.db) void this.journal.snapshot(this.applier).catch((e) => this.log('error', 'Checkpoint failed', { message: (e as Error).message })); return { result, replayed: false }; }
        } catch (e) { if (!(e instanceof StorageError && e.uncertain)) await this.journal.unstage(txId); throw e; }
        await this.journal.unstage(txId);
      }
      throw conflict('BUSY', 'The same items kept changing while this was being saved. Try again.');
    } catch (e) { throw this.toAppError(e); } finally { if (tag) this.inFlight.delete(tag); }
  }
  async close() { if (this.closing) return; this.closing = true; await this.tail; if (this.ready) await this.journal.close(this.applier); else await this.journal.close(); }
}
export const digestOf = (s: string) => sha256(s);
