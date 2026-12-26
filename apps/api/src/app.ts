import { EventEmitter } from 'node:events';
import { AppError, SCHEMA_VERSION, conflict, type TableName } from '@pos/contracts';
import { State, Tx, bootstrap, newId, SYSTEM, type Actor, type Change, breathe, turnOver, urgently, validateRecord } from '@pos/domain';
import { Journal, RecoveryIncident, StorageError, sha256, type Applier, type FaultPoint } from '@pos/storage-json';
import type { Config } from './config.ts';

export type Log = (level: 'info' | 'warn' | 'error', msg: string, extra?: object) => void;
export interface WriteMeta { op: string; actor: Actor; requestId: string; idem?: { key: string; digest: string } | null }
export interface Timing { n: number; queue: number[]; commit: number[] }

/** Owns the committed state and the single writer queue. Every change to business data goes through `mutate` or `bulk`. */
export class App {
  readonly cfg: Config; readonly log: Log; readonly events = new EventEmitter();
  state = new State(); journal: Journal; ready = false; incident: { code?: 'TEMPORARY_DISK'; message: string; file: string; fix: string } | null = null;
  recovery: { replayed: number; snapshot: number; ms: number; warnings: string[] } | null = null;
  readonly inFlight = new Set<string>(); readonly timing: Timing = { n: 0, queue: [], commit: [] };
  private tail: Promise<unknown> = Promise.resolve(); private sinceSnapshot = 0; closing = false;
  lastBackup: { at: string | null; ok: boolean; message: string } = { at: null, ok: true, message: 'No backup yet' };

  constructor(cfg: Config, log: Log) { this.cfg = cfg; this.log = log; this.events.setMaxListeners(200); this.journal = this.makeJournal(); }
  private makeJournal() {
    return new Journal(this.cfg.dataDir, { schemaVersion: SCHEMA_VERSION, breathe, log: (m, x) => this.log('warn', m, x), ...(this.cfg.fault ? { fault: (p: FaultPoint, op: string) => this.injectFault(p, op) } : {}) });
  }
  /** Test mode only: stop dead at a chosen point of a chosen operation. */
  private injectFault(p: FaultPoint, op: string) { const [point, target] = this.cfg.fault!.split('/'); if (point === p && target === op) process.kill(process.pid, 'SIGKILL'); }
  readonly applier: Applier = {
    seq: 0,
    applyChanges: (c, seq) => this.state.apply(c as Change[], seq),
    snapshotTables: () => (Object.keys(this.state.tables) as TableName[]).filter((t) => this.state.tables[t].size).map((name) => ({ name, records: [...this.state.tables[name].values()] })),
    loadRecords: (t, records) => { for (const r of records as { id: string }[]) this.state.applyOne({ t: t as TableName, id: r.id, r }); },
  };

  async open(o: { readOnly?: boolean } = {}) {
    const t0 = performance.now(); this.state.freeze = this.cfg.testMode;
    // On a host that throws files away, an empty store would look normal and lose every sale at the next stop. Nothing is created there unless the owner asks for a trial.
    if (this.cfg.temporaryDisk && !this.cfg.allowTemporaryStore && !o.readOnly) {
      this.incident = { code: 'TEMPORARY_DISK', message: 'This host does not keep files, so sales would be lost.', file: '', fix: 'Run the store on a machine with its own disk, as described in docs/SETUP.md. For a trial with made-up data only, set POS_ALLOW_TEMPORARY_STORE to 1 and deploy again.' };
      this.log('error', 'The store was not opened', this.incident); return;
    }
    try {
      const r = await this.journal.open(this.applier, o); this.state.seq = this.journal.seq;
      this.recovery = { replayed: r.replayed, snapshot: r.snapshot, warnings: r.warnings, ms: Math.round(performance.now() - t0) };
      if (r.created && !o.readOnly) await this.mutate({ op: 'bootstrap', actor: SYSTEM, requestId: 'startup' }, (tx) => { bootstrap(tx); return null; });
      else if (!this.state.settings) throw new RecoveryIncident('The store settings are missing from the recovered data.', 'commits', 'Restore from a backup.');
      this.ready = true; if (!o.readOnly) this.indexWords();
      this.log('info', 'Store opened', { sequence: this.state.seq, ...this.recovery });
    } catch (e) {
      if (!(e instanceof RecoveryIncident)) throw e;
      // Never start empty or half-loaded: keep the evidence, refuse all work and say what to do.
      this.incident = { message: e.message, file: e.file, fix: e.fix }; this.state = new State();
      this.log('error', 'Recovery stopped', this.incident);
    }
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const t0 = performance.now();
    const run = this.tail.then(async () => { this.sample(this.timing.queue, performance.now() - t0); const t1 = performance.now(); try { return await fn(); } finally { this.sample(this.timing.commit, performance.now() - t1); this.timing.n++; } });
    this.tail = run.catch(() => undefined); return run;
  }
  private sample(a: number[], v: number) { a.push(v); if (a.length > 5000) a.splice(0, 2500); }
  private guard() {
    if (this.closing) throw new AppError(503, 'SHUTTING_DOWN', 'The server is restarting. Try again in a moment.');
    if (!this.journal.halted && this.journal.freeBytes() < 5 * 1024 * 1024) throw new AppError(503, 'DISK_FULL', 'The server disk is full. Nothing was saved. Free some space and try again.');
  }
  /** A repeat of a finished request gets the original answer; the same key with other content is refused. */
  replay(m: WriteMeta): { result: unknown } | null {
    if (!m.idem) return null; const r = this.state.get('idempotency', `${m.op}:${m.idem.key}`); if (!r) return null;
    if (r.digest !== m.idem.digest || r.userId !== m.actor.id) throw conflict('IDEMPOTENCY_REUSE', 'This request key was already used for something else.');
    return { result: r.result };
  }
  private toAppError(e: unknown): unknown {
    if (e instanceof StorageError) { this.log('error', 'Write failed', { message: e.message, uncertain: e.uncertain }); return new AppError(503, e.uncertain ? 'WRITER_HALTED' : 'WRITE_FAILED', e.uncertain ? e.message : `${e.message} Nothing was changed.`); }
    return e;
  }
  private commitMeta(m: WriteMeta, tx: Tx, txId: string) { return { txId, at: tx.stamp.at, businessDate: tx.stamp.businessDate, actorId: m.actor.id, op: m.op, requestId: m.requestId, requestDigest: m.idem?.digest ?? '' }; }
  private rememberResult(tx: Tx, m: WriteMeta, result: unknown) { if (m.idem) tx.put('idempotency', { id: `${m.op}:${m.idem.key}`, digest: m.idem.digest, userId: m.actor.id, op: m.op, at: tx.stamp.at, result: result ?? null }); }
  private published(seq: number, changes: Change[], op: string) {
    this.applier.seq = seq; const topics = [...new Set(changes.map((c) => c.t))].filter((t) => !['audit', 'idempotency', 'counters', 'sessions'].includes(t));
    if (topics.length) this.events.emit('commit', { seq, topics, op });
    this.sinceSnapshot += 1 + Math.floor(changes.length / 500);
    if (this.state.words.waiting > 200) this.indexWords();
    if (this.sinceSnapshot >= 1000) { this.sinceSnapshot = 0; void this.journal.snapshot(this.applier).catch((e) => this.log('error', 'Checkpoint failed', { message: (e as Error).message })); }
  }

  private indexing = false;
  /** Read new search words a few at a time, between requests. */
  indexWords() { if (this.indexing) return; this.indexing = true; const step = () => { if (this.state.indexWords(250) && !this.closing) setImmediate(step); else this.indexing = false; }; setImmediate(step); }

  /** Run one operation inside the writer. `fn` must be synchronous, so nothing can change underneath it. */
  async mutate<T>(m: WriteMeta, fn: (tx: Tx) => T, after?: (r: T) => void): Promise<{ result: T; replayed: boolean }> {
    if (!this.ready && m.op !== 'bootstrap') throw new AppError(503, 'NOT_READY', 'The store is not available.');
    const tag = m.idem ? `${m.op}:${m.idem.key}` : null; if (tag) this.inFlight.add(tag);
    try {
      return await urgently(() => this.enqueue(async () => {
        const again = this.replay(m); if (again) return { result: again.result as T, replayed: true };
        this.guard(); const tx = new Tx(this.state, m.actor, new Date(), m.requestId); const result = fn(tx); if (!tx.changes.size) return { result, replayed: false };
        this.rememberResult(tx, m, result); const changes = tx.finish(); const seq = await this.journal.commit(this.commitMeta(m, tx, newId('tx')), changes);
        this.state.apply(changes, seq); after?.(result); this.published(seq, changes, m.op); return { result, replayed: false };
      }));
    } catch (e) { throw this.toAppError(e); } finally { if (tag) this.inFlight.delete(tag); }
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
        const changes: Change[] = []; for (const c of tx.changes.values()) { changes.push(c.r === null ? c : { ...c, r: validateRecord(c.t, c.r) }); if (turnOver()) await breathe(); }
        const txId = newId('tx'); progress?.('Writing'); const payloads = await this.journal.stage(txId, changes); progress?.('Publishing');
        try {
          const done = await this.enqueue(async () => {
            if (this.replay(m)) return 'retry'; if (!tx.readsStillCurrent()) return 'retry';
            const seq = await this.journal.commit(this.commitMeta(m, tx, txId), [], payloads); this.state.apply(changes, seq); this.published(seq, changes, m.op); return 'done';
          });
          if (done === 'done') { void this.journal.snapshot(this.applier).catch((e) => this.log('error', 'Checkpoint failed', { message: (e as Error).message })); return { result, replayed: false }; }
        } catch (e) { if (!(e instanceof StorageError && e.uncertain)) await this.journal.unstage(txId); throw e; }
        await this.journal.unstage(txId);
      }
      throw conflict('BUSY', 'The same items kept changing while this was being saved. Try again.');
    } catch (e) { throw this.toAppError(e); } finally { if (tag) this.inFlight.delete(tag); }
  }
  async close() { if (this.closing) return; this.closing = true; await this.tail; if (this.ready) await this.journal.close(this.applier); else await this.journal.close(); }
}
export const digestOf = (s: string) => sha256(s);
