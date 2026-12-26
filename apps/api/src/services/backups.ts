import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { AppError, notFound } from '@pos/contracts';
import { SYSTEM, reconcileKhata, reconcileStock } from '@pos/domain';
import { createBackup, extractBackup, type BackupLock } from '@pos/storage-json';
import { App, type Log } from '../app.ts';
import type { Config } from '../config.ts';

export interface StoreSummary { sequence: number; lastChecksum: string; products: number; variants: number; units: number; stockValueMinor: number; sales: number; salesTotalMinor: number; returns: number; returnsTotalMinor: number; drawerMinor: number; khataMinor: number; customers: number; users: number; problems: string[] }
/** Totals that two copies of the same store must agree on. */
export function summarize(app: App): StoreSummary {
  const s = app.state; let units = 0; let value = 0; for (const b of s.all('balances')) { units += b.sellable.q; value += b.sellable.v; } let sales = 0; for (const x of s.all('sales')) sales += x.totals.totalMinor; let ret = 0; for (const x of s.all('returns')) ret += x.totals.totalMinor; let drawer = 0; for (const d of s.all('drawer')) drawer += d.amountMinor; let khata = 0; for (const n of s.creditTotals.values()) khata += n;
  return { sequence: s.seq, lastChecksum: app.journal.lastChecksum, products: s.tables.products.size, variants: s.tables.variants.size, units, stockValueMinor: value, sales: s.tables.sales.size, salesTotalMinor: sales, returns: s.tables.returns.size, returnsTotalMinor: ret, drawerMinor: drawer, khataMinor: khata, customers: s.tables.customers.size, users: s.tables.users.size, problems: [...reconcileStock(s), ...reconcileKhata(s)] };
}
/** Unpack a backup into an empty folder, replay it like a real start and check its ledgers. The live store is never touched. */
export async function restoreInto(file: string, lock: BackupLock, target: string, cfg: Config, log: Log): Promise<StoreSummary> {
  const m = await extractBackup(file, lock, target); const app = new App({ ...cfg, dataDir: target, database: null, testMode: false, fault: null }, log); await app.open({ readOnly: true });
  try { if (app.incident) throw new Error(`The backup unpacked but could not be opened: ${app.incident.message}`); if (app.state.seq !== m.seq) throw new Error(`The backup holds ${m.seq} commits but ${app.state.seq} were recovered.`); return summarize(app); } finally { await app.close(); }
}
const COPY_FAILED = 'The backup was made, but it could not be copied to the second folder. Check that the folder exists, has space and can be written by the app.';
const RETRY_MS = 15 * 60_000;
export class Backups {
  private app: App; private busy = false; private notBefore = 0; private timer: NodeJS.Timeout | null = null; constructor(app: App) { this.app = app; }
  get dir() { return path.join(this.app.cfg.dataDir, 'backups'); }
  async list() { if (this.app.db) return []; const names = (await fsp.readdir(this.dir).catch(() => [] as string[])).filter((n) => n.endsWith('.rposbak')); const out = await Promise.all(names.map(async (n) => { const st = await fsp.stat(path.join(this.dir, n)); return { name: n, bytes: st.size, at: st.mtime.toISOString(), sequence: Number(/seq(\d+)/.exec(n)?.[1] ?? 0) }; })); return out.sort((a, b) => b.at.localeCompare(a.at)); }
  file(name: string) { if (!/^[\w-]+\.rposbak$/.test(name)) throw notFound('Backup'); return path.join(this.dir, name); }
  /** When the store was last backed up. A database store has no backup folder: what counts is a copy that was downloaded. */
  last(): App['lastBackup'] {
    if (!this.app.db) return this.app.lastBackup; let at: string | null = null; for (const a of this.app.state.all('audit')) if (a.action === 'backup.download' && a.outcome === 'OK') at = a.at;
    const old = !!at && Date.now() - Date.parse(at) > 7 * 86_400_000; return { at, ok: !old, message: old ? 'The last backup was downloaded more than a week ago. Download a new one.' : at ? 'Downloaded' : 'No backup yet' };
  }
  async init() { if (this.app.db) return; const last = (await this.list())[0]; if (last) this.app.lastBackup = { at: last.at, ok: true, message: last.name }; }
  async create(why: string) {
    if (this.app.db) throw new AppError(409, 'NO_BACKUP_FOLDER', 'This store is kept in a database, so there is no backup folder. Download a backup instead.');
    if (this.busy) throw new AppError(409, 'BACKUP_RUNNING', 'A backup is already running.'); this.busy = true; const { app } = this;
    try {
      const b = await createBackup(app.journal, { keyFile: app.cfg.backupKeyFile }, this.dir); const name = path.basename(b.file);
      // The backup itself is safe by now. A second folder that cannot be written is reported, but does not undo it or stop the clean-up.
      let copied = false; let problem: string | null = null;
      if (app.cfg.backupCopyDir) try { await this.copy(b.file, path.join(app.cfg.backupCopyDir, name)); copied = true; } catch (e) { problem = COPY_FAILED; app.log('error', 'Backup made, but not copied to the second folder', { message: (e as Error).message }); }
      app.lastBackup = { at: b.manifest.at, ok: !problem, message: problem ?? name }; await app.mutate({ op: 'backup', actor: SYSTEM, requestId: '' }, (tx) => { tx.audit('backup.create', '', name, { why, sequence: b.manifest.seq, bytes: b.bytes, copied }); });
      const old = (await this.list()).slice(app.state.settings!.backups.keep); for (const o of old) await fsp.rm(this.file(o.name)); return { name, bytes: b.bytes, at: b.manifest.at, sequence: b.manifest.seq, copied, problem };
    } catch (e) { if (!(e instanceof AppError)) { app.lastBackup = { at: app.lastBackup.at, ok: false, message: 'The last backup failed. Check the free disk space and the backup folder.' }; app.log('error', 'Backup failed', { message: (e as Error).message }); throw new AppError(503, 'BACKUP_FAILED', app.lastBackup.message); } throw e; } finally { this.busy = false; }
  }
  private async copy(from: string, to: string) { await fsp.mkdir(path.dirname(to), { recursive: true, mode: 0o700 }); const part = `${to}.part`; try { await fsp.copyFile(from, part); const h = await fsp.open(part, 'r+'); try { await h.sync(); } finally { await h.close(); } await fsp.rename(part, to); } catch (e) { await fsp.rm(part, { force: true }).catch(() => undefined); throw e; } }
  /** Prove a backup can be restored, then throw the copy away. */
  async drill(name: string) { const t0 = performance.now(); const target = path.join(this.app.cfg.dataDir, 'staging', `drill-${Date.now()}`); try { const s = await restoreInto(this.file(name), { keyFile: this.app.cfg.backupKeyFile }, target, this.app.cfg, () => undefined); return { ...s, ms: Math.round(performance.now() - t0) }; } catch (e) { throw new AppError(422, 'BACKUP_BAD', (e as Error).message); } finally { await fsp.rm(target, { recursive: true, force: true }); } }
  /** Make a backup in a temporary folder and prove it opens with the password. The caller sends it and removes the folder. */
  async toDownload(password: string) {
    if (this.busy) throw new AppError(409, 'BACKUP_RUNNING', 'A backup is already running.'); this.busy = true; const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'pos-backup-'));
    try {
      const b = await createBackup(this.app.journal, { password }, dir); const s = await restoreInto(b.file, { password }, path.join(dir, 'check'), this.app.cfg, () => undefined); if (s.problems.length) throw new Error(s.problems.join(' ')); await fsp.rm(path.join(dir, 'check'), { recursive: true, force: true });
      return { file: b.file, name: path.basename(b.file), bytes: b.bytes, sequence: b.manifest.seq };
    } catch (e) { await fsp.rm(dir, { recursive: true, force: true }); this.app.log('error', 'Backup failed', { message: (e as Error).message }); throw new AppError(503, 'BACKUP_FAILED', 'The backup could not be made or did not pass its test, so it was not sent. Try again.'); } finally { this.busy = false; }
  }
  start() {
    this.timer = setInterval(() => { const s = this.app.state.settings; if (!this.app.ready || !s?.backups.intervalHours || this.busy || this.app.closing || Date.now() < this.notBefore) return; if (Date.now() - Date.parse(this.app.lastBackup.at ?? '1970-01-01') >= s.backups.intervalHours * 3_600_000) void this.create('scheduled').catch(() => { this.notBefore = Date.now() + RETRY_MS; }); }, 60_000); this.timer.unref();
  }
  stop() { if (this.timer) clearInterval(this.timer); }
}
