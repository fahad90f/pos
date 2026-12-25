import fsp from 'node:fs/promises';
import path from 'node:path';
import { AppError, notFound } from '@pos/contracts';
import { SYSTEM, reconcileStock } from '@pos/domain';
import { createBackup, extractBackup } from '@pos/storage-json';
import { App, type Log } from '../app.ts';
import type { Config } from '../config.ts';

export interface StoreSummary { sequence: number; lastChecksum: string; products: number; variants: number; units: number; stockValueMinor: number; sales: number; salesTotalMinor: number; returns: number; returnsTotalMinor: number; drawerMinor: number; customers: number; users: number; problems: string[] }
/** Totals that two copies of the same store must agree on. */
export function summarize(app: App): StoreSummary {
  const s = app.state; let units = 0; let value = 0; for (const b of s.all('balances')) { units += b.sellable.q; value += b.sellable.v; } let sales = 0; for (const x of s.all('sales')) sales += x.totals.totalMinor; let ret = 0; for (const x of s.all('returns')) ret += x.totals.totalMinor; let drawer = 0; for (const d of s.all('drawer')) drawer += d.amountMinor;
  return { sequence: s.seq, lastChecksum: app.journal.lastChecksum, products: s.tables.products.size, variants: s.tables.variants.size, units, stockValueMinor: value, sales: s.tables.sales.size, salesTotalMinor: sales, returns: s.tables.returns.size, returnsTotalMinor: ret, drawerMinor: drawer, customers: s.tables.customers.size, users: s.tables.users.size, problems: reconcileStock(s) };
}
/** Unpack a backup into an empty folder, replay it like a real start and check its ledgers. The live store is never touched. */
export async function restoreInto(file: string, keyFile: string, target: string, cfg: Config, log: Log): Promise<StoreSummary> {
  const m = await extractBackup(file, keyFile, target); const app = new App({ ...cfg, dataDir: target, testMode: false, fault: null }, log); await app.open({ readOnly: true });
  try { if (app.incident) throw new Error(`The backup unpacked but could not be opened: ${app.incident.message}`); if (app.state.seq !== m.seq) throw new Error(`The backup holds ${m.seq} commits but ${app.state.seq} were recovered.`); return summarize(app); } finally { await app.close(); }
}
export class Backups {
  private app: App; private busy = false; private timer: NodeJS.Timeout | null = null; constructor(app: App) { this.app = app; }
  get dir() { return path.join(this.app.cfg.dataDir, 'backups'); }
  async list() { const names = (await fsp.readdir(this.dir).catch(() => [] as string[])).filter((n) => n.endsWith('.rposbak')); const out = await Promise.all(names.map(async (n) => { const st = await fsp.stat(path.join(this.dir, n)); return { name: n, bytes: st.size, at: st.mtime.toISOString(), sequence: Number(/seq(\d+)/.exec(n)?.[1] ?? 0) }; })); return out.sort((a, b) => b.at.localeCompare(a.at)); }
  file(name: string) { if (!/^[\w-]+\.rposbak$/.test(name)) throw notFound('Backup'); return path.join(this.dir, name); }
  async init() { const last = (await this.list())[0]; if (last) this.app.lastBackup = { at: last.at, ok: true, message: last.name }; }
  async create(why: string) {
    if (this.busy) throw new AppError(409, 'BACKUP_RUNNING', 'A backup is already running.'); this.busy = true; const { app } = this;
    try {
      const b = await createBackup(app.journal, app.cfg.backupKeyFile, this.dir); const name = path.basename(b.file); let copied = false;
      if (app.cfg.backupCopyDir) { await fsp.mkdir(app.cfg.backupCopyDir, { recursive: true, mode: 0o700 }); const to = path.join(app.cfg.backupCopyDir, name); await fsp.copyFile(b.file, `${to}.part`); const h = await fsp.open(`${to}.part`, 'r+'); try { await h.sync(); } finally { await h.close(); } await fsp.rename(`${to}.part`, to); copied = true; }
      app.lastBackup = { at: b.manifest.at, ok: true, message: name }; await app.mutate({ op: 'backup', actor: SYSTEM, requestId: '' }, (tx) => { tx.audit('backup.create', '', name, { why, sequence: b.manifest.seq, bytes: b.bytes, copied }); });
      const old = (await this.list()).slice(app.state.settings!.backups.keep); for (const o of old) await fsp.rm(this.file(o.name)); return { name, bytes: b.bytes, at: b.manifest.at, sequence: b.manifest.seq, copied };
    } catch (e) { if (!(e instanceof AppError)) { app.lastBackup = { at: app.lastBackup.at, ok: false, message: 'The last backup failed. Check the free disk space and the backup folder.' }; app.log('error', 'Backup failed', { message: (e as Error).message }); throw new AppError(503, 'BACKUP_FAILED', app.lastBackup.message); } throw e; } finally { this.busy = false; }
  }
  /** Prove a backup can be restored, then throw the copy away. */
  async drill(name: string) { const t0 = performance.now(); const target = path.join(this.app.cfg.dataDir, 'staging', `drill-${Date.now()}`); try { const s = await restoreInto(this.file(name), this.app.cfg.backupKeyFile, target, this.app.cfg, () => undefined); return { ...s, ms: Math.round(performance.now() - t0) }; } catch (e) { throw new AppError(422, 'BACKUP_BAD', (e as Error).message); } finally { await fsp.rm(target, { recursive: true, force: true }); } }
  start() {
    this.timer = setInterval(() => { const s = this.app.state.settings; if (!this.app.ready || !s?.backups.intervalHours || this.busy || this.app.closing) return; if (Date.now() - Date.parse(this.app.lastBackup.at ?? '1970-01-01') >= s.backups.intervalHours * 3_600_000) void this.create('scheduled').catch(() => undefined); }, 60_000); this.timer.unref();
  }
  stop() { if (this.timer) clearInterval(this.timer); }
}
