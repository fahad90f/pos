import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { DirectoryLock } from './lock.ts';
import { RecoveryIncident, StorageError, WINDOWS, ensureDir, patiently, sha256, syncDir, writeNew } from './files.ts';

export interface Change { t: string; id: string; r: unknown; b?: unknown }
/** One recorded entry, as another copy of the shop needs it. */
export interface Entry { seq: number; checksum: string; op: string; changes: Change[] }
export interface PayloadRef { path: string; bytes: number; sha256: string; count: number }
export interface CommitMeta { txId: string; at: string; businessDate: string; actorId: string; op: string; requestId: string; requestDigest: string }
export interface Envelope extends CommitMeta { schemaVersion: number; seq: number; prev: string; changes: Change[]; payloads: PayloadRef[] }
export interface Applier { applyChanges(changes: Change[], seq: number): void; snapshotTables(): { name: string; records: unknown[] }[]; loadRecords(table: string, records: unknown[]): void; seq: number }
/** Told the number of a commit at the moment it is durable, before anything else can happen. */
export type Landed = (seq: number) => void;
/** Where the numbered commits live: a folder on this machine, or a database several copies of the server share. */
export interface Store {
  readonly kind: 'files' | 'database'; seq: number; lastChecksum: string; /** Set when the outcome of a write is unknown and only a restart can settle it. */ halted: string | null; snapshotSeq: number;
  open(applier: Applier, o?: { readOnly?: boolean }): Promise<{ created: boolean; replayed: number; /** What the next start would have to read again. */ weight: number; snapshot: number; warnings: string[] }>;
  stage(txId: string, changes: Change[]): Promise<PayloadRef[]>; unstage(txId: string): Promise<void>;
  /** `base` is the last commit the decision was based on. */
  commit(meta: CommitMeta, changes: Change[], payloads: PayloadRef[], base: number, landed: Landed): Promise<number>;
  /** The entries after `after` up to `to`, in order. */ since(after: number, to: number): AsyncIterable<Entry>;
  /** The checksum of one entry, or null when there is none with that number. */ checksumAt(seq: number): Promise<string | null>;
  verifyAll(): Promise<number>; snapshot(applier: Applier): Promise<number>; close(applier?: Applier): Promise<void>; /** null where no disk can fill up. */ freeBytes(): number | null;
  putMedia(name: string, data: Buffer): Promise<void>; media(name: string): Promise<Buffer>;
  /** Everything a backup needs: every commit in order, each followed by its payloads, then the images. */
  files(): AsyncIterable<{ path: string; body: Buffer; checksum?: string }>;
}
export type FaultPoint = 'before-publish' | 'after-publish' | 'before-ack';
export interface JournalOptions { schemaVersion: number; inlineLimit?: number; chunkSize?: number; keepSnapshots?: number; /** Called between the pieces of a large write, so other work gets its turn. */ breathe?: () => Promise<void>; fault?: (p: FaultPoint, op: string) => void | Promise<void>; log?: (msg: string, extra?: object) => void }

const BUCKET = 1000;
const pad = (n: number, w: number) => String(n).padStart(w, '0');
/** Paths kept inside commits and backups use forward slashes on every system. */
export const commitPath = (seq: number) => path.posix.join('commits', pad(Math.floor((seq - 1) / BUCKET) + 1, 6), `${pad(seq, 12)}.json`);
/** A commit file is one checksum line followed by the exact bytes it covers. */
export const seal = (e: Envelope) => { const body = JSON.stringify(e); return `${sha256(body)}\n${body}`; };
export function unseal(raw: string, file: string, fix = 'Restore this file from the most recent backup. Do not delete it.'): Envelope {
  const nl = raw.indexOf('\n'); const sum = raw.slice(0, nl); const body = raw.slice(nl + 1);
  if (nl !== 64 || sha256(body) !== sum) throw new RecoveryIncident(`Commit ${file} is damaged: its checksum does not match.`, file, fix);
  return JSON.parse(body) as Envelope;
}

/**
 * Append-only journal of numbered commits. A commit exists once its complete, flushed file has been
 * linked to its final name; anything else on disk is invisible. Existing files are never replaced.
 */
export class Journal implements Store {
  readonly kind = 'files'; readonly dir: string; readonly opts: Required<Pick<JournalOptions, 'inlineLimit' | 'chunkSize' | 'keepSnapshots'>> & JournalOptions;
  seq = 0; lastChecksum = ''; lock: DirectoryLock | null = null;
  /** Set when the outcome of a write is unknown. Every further write is refused until a restart reconciles it. */
  halted: string | null = null;
  /** Payload folders that some commit refers to. Anything else is left over from interrupted work. */
  private batches = new Set<string>();
  snapshotSeq = 0; private snapshotting: Promise<void> | null = null;
  constructor(dir: string, opts: JournalOptions) { this.dir = path.resolve(dir); this.opts = { inlineLimit: 1500, chunkSize: 2000, keepSnapshots: 3, ...opts }; }
  private p(...x: string[]) { return path.join(this.dir, ...x); }
  private readonly breathe = () => this.opts.breathe?.() ?? new Promise<void>((r) => setImmediate(r));
  private log(m: string, extra?: object) { this.opts.log?.(m, extra); }

  /** Take ownership, then rebuild state: newest good checkpoint first, then every later commit in order. */
  async open(applier: Applier, o: { readOnly?: boolean } = {}): Promise<{ created: boolean; replayed: number; weight: number; snapshot: number; warnings: string[] }> {
    if (!o.readOnly) {
      this.lock = DirectoryLock.acquire(this.dir);
      for (const d of ['commits', 'payloads', 'snapshots', 'indexes', 'private-media', 'staging', 'backups']) await ensureDir(this.p(d));
      const mode = fs.statSync(this.dir).mode & 0o077; if (mode && !WINDOWS) await fsp.chmod(this.dir, 0o700).catch(() => undefined);
    }
    const head = await this.scan(); const warnings: string[] = [];
    let base = 0;
    for (const s of await this.snapshots()) {
      try { await this.loadSnapshot(s, applier); base = s; break; } catch (e) { warnings.push(`Checkpoint ${s} was not usable (${(e as Error).message}). Fell back to an older one.`); }
    }
    if (!head) for (const d of ['snapshots', 'payloads', 'private-media', 'backups']) if ((await fsp.readdir(this.p(d)).catch(() => [] as string[])).some((x) => !x.startsWith('.'))) throw new RecoveryIncident(`The commit history is missing, but ${d} still holds data from an earlier store.`, 'commits', 'Restore the commits folder, or a backup into a new folder. If you want a new store, choose an empty data folder.');
    if (base > head) throw new RecoveryIncident(`Checkpoint ${base} is newer than the last commit ${head}: commits are missing.`, 'commits', 'Restore the missing commit files from a backup.');
    if (base) this.lastChecksum = await this.checksumOf(base);
    for (let seq = base + 1; seq <= head; seq++) {
      const { envelope, checksum } = await this.read(seq);
      if (envelope.prev !== this.lastChecksum) throw new RecoveryIncident(`Commit ${seq} does not follow commit ${seq - 1}: the history was altered.`, commitPath(seq), 'Restore the commits folder from a backup.');
      applier.applyChanges(await this.changesOf(envelope), seq); this.lastChecksum = checksum;
      if (seq % 200 === 0) await this.breathe();
    }
    this.seq = head; this.snapshotSeq = base; applier.seq = head;
    if (!o.readOnly) await this.cleanup();
    for (const w of warnings) this.log(w);
    return { created: head === 0, replayed: head - base, weight: head - base, snapshot: base, warnings };
  }

  /** Find the last commit and prove the numbering has no gaps. */
  private async scan(): Promise<number> {
    const root = this.p('commits'); if (!fs.existsSync(root)) return 0;
    const buckets = (await fsp.readdir(root)).filter((b) => /^\d{6}$/.test(b)).sort(); let expect = 1;
    for (const b of buckets) for (const f of (await fsp.readdir(path.join(root, b))).filter((x) => /^\d{12}\.json$/.test(x)).sort()) {
      const n = Number(f.slice(0, 12));
      if (n !== expect) throw new RecoveryIncident(`Commit ${expect} is missing (found ${n} next).`, commitPath(expect), 'Restore the missing file from a backup. The store stays closed so nothing is lost.');
      expect++;
    }
    return expect - 1;
  }
  async read(seq: number): Promise<{ envelope: Envelope; checksum: string }> {
    const file = commitPath(seq); let raw: string;
    try { raw = await fsp.readFile(this.p(file), 'utf8'); } catch { throw new RecoveryIncident(`Commit ${seq} cannot be read.`, file, 'Check the disk, then restore the file from a backup.'); }
    const envelope = unseal(raw, file);
    if (envelope.seq !== seq) throw new RecoveryIncident(`${file} contains commit ${envelope.seq}.`, file, 'Restore the file from a backup.');
    if (envelope.schemaVersion > this.opts.schemaVersion) throw new RecoveryIncident(`This data was written by a newer version (schema ${envelope.schemaVersion}).`, file, 'Install the newer version of the app.');
    return { envelope, checksum: raw.slice(0, 64) };
  }
  async *since(after: number, to: number): AsyncGenerator<Entry> { for (let seq = after + 1; seq <= Math.min(to, this.seq); seq++) { const { envelope, checksum } = await this.read(seq); yield { seq, checksum, op: envelope.op, changes: await this.changesOf(envelope) }; } }
  async checksumAt(seq: number) { return seq < 1 || seq > this.seq ? null : seq === this.seq ? this.lastChecksum : this.checksumOf(seq); }
  private async checksumOf(seq: number) { return (await fsp.readFile(this.p(commitPath(seq)), 'utf8')).slice(0, 64); }
  async changesOf(e: Envelope): Promise<Change[]> {
    if (!e.payloads.length) return e.changes;
    const out = [...e.changes];
    for (const p of e.payloads) {
      this.batches.add(p.path.split('/')[1]!);
      let raw: Buffer; const fix = 'Restore the payloads folder from a backup. The store stays closed so a partial import is never shown.';
      try { raw = await fsp.readFile(this.p(p.path)); } catch { throw new RecoveryIncident(`Commit ${e.seq} needs ${p.path}, which is missing.`, p.path, fix); }
      if (raw.length !== p.bytes || sha256(raw) !== p.sha256) throw new RecoveryIncident(`${p.path} is damaged.`, p.path, fix);
      for (const c of JSON.parse(raw.toString('utf8')) as Change[]) out.push(c);
    }
    return out;
  }

  /** Write bulk changes to flushed, checksummed chunks. They stay invisible until a commit refers to them. */
  async stage(txId: string, changes: Change[]): Promise<PayloadRef[]> {
    const dir = path.posix.join('payloads', txId); await ensureDir(this.p(dir)); const refs: PayloadRef[] = [];
    try {
      for (let i = 0; i < changes.length; i += this.opts.chunkSize) {
        const part = changes.slice(i, i + this.opts.chunkSize); const body = Buffer.from(JSON.stringify(part)); const file = path.posix.join(dir, `${pad(refs.length + 1, 5)}.json`);
        await writeNew(this.p(file), body); refs.push({ path: file, bytes: body.length, sha256: sha256(body), count: part.length }); await this.breathe();
      }
      await syncDir(this.p(dir));
    } catch (e) { await fsp.rm(this.p(dir), { recursive: true, force: true }).catch(() => undefined); throw new StorageError(`The data could not be saved: ${reason(e)}`, false, e); }
    return refs;
  }
  async unstage(txId: string) { await fsp.rm(this.p('payloads', txId), { recursive: true, force: true }).catch(() => undefined); }

  /** Publish one commit. Only called from the single writer queue. Returns once it is durable. */
  async commit(meta: CommitMeta, changes: Change[], payloads: PayloadRef[], base: number, landed: Landed): Promise<number> {
    if (this.halted) throw new StorageError(this.halted, true); if (!this.lock) throw new StorageError('This data directory was opened read-only.', false); if (base !== this.seq) throw new Error('A commit was prepared outside the writer.');
    let inline = changes;
    if (!payloads.length && changes.length > this.opts.inlineLimit) { payloads = await this.stage(meta.txId, changes); inline = []; }
    const seq = this.seq + 1; const envelope: Envelope = { schemaVersion: this.opts.schemaVersion, seq, prev: this.lastChecksum, ...meta, changes: inline, payloads };
    const raw = seal(envelope); const final = this.p(commitPath(seq)); const dir = path.dirname(final); const tmp = path.join(dir, `.tmp-${pad(seq, 12)}-${process.pid}`);
    try { await ensureDir(dir); await fsp.rm(tmp, { force: true }); await writeNew(tmp, raw); await this.opts.fault?.('before-publish', meta.op); } catch (e) {
      // Nothing has been published yet, so this is a definite failure and the till can carry on.
      await fsp.rm(tmp, { force: true }).catch(() => undefined); throw new StorageError(`The data could not be saved: ${reason(e)}`, false, e);
    }
    try {
      await patiently(() => fsp.link(tmp, final)); // the commit point: atomic, and refuses to replace an existing commit
      await this.opts.fault?.('after-publish', meta.op); await syncDir(dir, final);
    } catch (e) {
      const landed = await fsp.readFile(final, 'utf8').then((x) => x === raw, () => false);
      if (!landed) { await fsp.rm(tmp, { force: true }).catch(() => undefined); throw new StorageError(`The data could not be saved: ${reason(e)}`, false, e); }
      try { await syncDir(dir, final); } catch (e2) { this.halted = `The disk reported an error while saving commit ${seq}. Restart the server so it can check what was written.`; throw new StorageError(this.halted, true, e2); }
    }
    await fsp.rm(tmp, { force: true }).catch(() => undefined);
    this.seq = seq; this.lastChecksum = raw.slice(0, 64); for (const x of payloads) this.batches.add(x.path.split('/')[1]!); landed(seq);
    await this.opts.fault?.('before-ack', meta.op);
    return seq;
  }

  /** Read every commit and payload from the first one, checking each checksum and the chain between them. */
  async verifyAll(): Promise<number> {
    let prev = ''; for (let n = 1; n <= this.seq; n++) { const { envelope, checksum } = await this.read(n); if (envelope.prev !== prev) throw new RecoveryIncident(`Commit ${n} does not follow commit ${n - 1}.`, commitPath(n), 'Restore from a backup.'); await this.changesOf(envelope); prev = checksum; } return this.seq;
  }

  /* ---------- Checkpoints ---------- */
  private async snapshots(): Promise<number[]> { return (await fsp.readdir(this.p('snapshots')).catch(() => [] as string[])).filter((x) => /^\d+$/.test(x)).map(Number).sort((a, b) => b - a); }
  /** Save a checkpoint of one coherent sequence. Records are immutable, so holding references is a consistent view. */
  async snapshot(applier: Applier): Promise<number> {
    if (this.snapshotting) { await this.snapshotting; return this.snapshotSeq; }
    const seq = applier.seq; if (!seq || seq === this.snapshotSeq) return this.snapshotSeq;
    const tables = applier.snapshotTables(); const batches = [...this.batches];
    this.snapshotting = (async () => {
      const name = pad(seq, 12); const tmp = this.p('snapshots', `.tmp-${name}`); await fsp.rm(tmp, { recursive: true, force: true }); await ensureDir(tmp); const files: (PayloadRef & { table: string })[] = [];
      for (const t of tables) for (let i = 0, n = 0; i < t.records.length; i += this.opts.chunkSize, n++) {
        const part = t.records.slice(i, i + this.opts.chunkSize); const body = Buffer.from(JSON.stringify(part)); const file = `${t.name}-${pad(n, 5)}.json`;
        await writeNew(path.join(tmp, file), body); files.push({ table: t.name, path: file, bytes: body.length, sha256: sha256(body), count: part.length }); await this.breathe();
      }
      const body = JSON.stringify({ schemaVersion: this.opts.schemaVersion, seq, at: new Date().toISOString(), batches, files }); await writeNew(path.join(tmp, 'manifest.json'), `${sha256(body)}\n${body}`); await syncDir(tmp);
      await patiently(() => fsp.rename(tmp, this.p('snapshots', name))); await syncDir(this.p('snapshots'), this.p('snapshots', name, 'manifest.json')); this.snapshotSeq = seq;
      for (const old of (await this.snapshots()).slice(this.opts.keepSnapshots)) await fsp.rm(this.p('snapshots', pad(old, 12)), { recursive: true, force: true });
    })();
    try { await this.snapshotting; } finally { this.snapshotting = null; }
    return seq;
  }
  private async loadSnapshot(seq: number, applier: Applier) {
    const dir = this.p('snapshots', pad(seq, 12)); const raw = await fsp.readFile(path.join(dir, 'manifest.json'), 'utf8'); const body = raw.slice(65);
    if (sha256(body) !== raw.slice(0, 64)) throw new Error('manifest checksum does not match'); const m = JSON.parse(body) as { schemaVersion: number; seq: number; batches: string[]; files: (PayloadRef & { table: string })[] };
    if (m.seq !== seq || m.schemaVersion !== this.opts.schemaVersion) throw new Error('manifest does not match this version'); const parts: { table: string; records: unknown[] }[] = [];
    // Check every part before loading any, so a bad checkpoint leaves nothing behind.
    for (const f of m.files) { const b = await fsp.readFile(path.join(dir, f.path)); if (b.length !== f.bytes || sha256(b) !== f.sha256) throw new Error(`${f.path} is damaged`); parts.push({ table: f.table, records: JSON.parse(b.toString('utf8')) as unknown[] }); await this.breathe(); }
    for (const p of parts) applier.loadRecords(p.table, p.records); applier.seq = seq; this.batches = new Set(m.batches);
  }

  /** Remove leftovers of interrupted work: temporary files, half-made checkpoints and payloads no commit refers to. */
  private async cleanup() {
    await fsp.rm(this.p('staging'), { recursive: true, force: true }); await ensureDir(this.p('staging'));
    for (const s of await fsp.readdir(this.p('snapshots'))) if (s.startsWith('.tmp-')) await fsp.rm(this.p('snapshots', s), { recursive: true, force: true });
    const last = this.p(path.dirname(commitPath(Math.max(1, this.seq)))); if (fs.existsSync(last)) for (const f of await fsp.readdir(last)) if (f.startsWith('.tmp-')) await fsp.rm(path.join(last, f), { force: true });
    for (const b of await fsp.readdir(this.p('payloads'))) if (!this.batches.has(b)) { this.log(`Removed unused import data ${b}`); await fsp.rm(this.p('payloads', b), { recursive: true, force: true }); }
  }
  async close(applier?: Applier) { if (applier && !this.halted && this.lock) await this.snapshot(applier).catch((e) => this.log(`Checkpoint on shutdown failed: ${(e as Error).message}`)); this.lock?.release(); this.lock = null; }
  async putMedia(name: string, data: Buffer) { await writeNew(this.p('private-media', name), data); }
  media(name: string) { return fsp.readFile(this.p('private-media', name)); }
  async *files(): AsyncGenerator<{ path: string; body: Buffer; checksum?: string }> {
    const last = this.seq; const at = async (p: string) => ({ path: p, body: await fsp.readFile(this.p(p)) });
    for (let s = 1; s <= last; s++) { const { envelope, checksum } = await this.read(s); yield { ...(await at(commitPath(s))), checksum }; for (const x of envelope.payloads) yield await at(x.path); }
    for (const f of await fsp.readdir(this.p('private-media')).catch((e: NodeJS.ErrnoException) => { if (e.code === 'ENOENT') return [] as string[]; throw e; })) yield await at(path.posix.join('private-media', f));
  }
  freeBytes(): number { const s = fs.statfsSync(this.dir); return Number(s.bavail) * Number(s.bsize); }
}
function reason(e: unknown) {
  const c = (e as NodeJS.ErrnoException).code;
  return c === 'ENOSPC' ? 'the disk is full' : c === 'EACCES' || c === 'EPERM' || c === 'EROFS' ? 'the server is not allowed to write to the data folder' : c === 'EIO' ? 'the disk reported an error' : ((e as Error).message ?? 'unknown error');
}
