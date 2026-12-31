import { createHash } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

export const sha256 = (b: string | Buffer) => createHash('sha256').update(b).digest('hex');

export const WINDOWS = process.platform === 'win32';
/**
 * Make new names in a folder durable. Windows cannot flush a folder. There, flushing the file that just got its
 * name also writes out the record of that name, so pass it as `named`.
 */
export async function syncDir(dir: string, named?: string) {
  if (WINDOWS && !named) return;
  const h = await fsp.open(WINDOWS ? named! : dir, WINDOWS ? 'r+' : 'r');
  try { await h.sync(); } finally { await h.close(); }
}
/** A virus scanner on Windows may hold a new file for a moment. Such a refusal is not final, so try again for about a second. */
export async function patiently<T>(fn: () => Promise<T>): Promise<T> {
  for (let n = 1; ; n++) try { return await fn(); } catch (e) { if (!WINDOWS || n >= 12 || !['EPERM', 'EBUSY', 'EACCES'].includes((e as NodeJS.ErrnoException).code ?? '')) throw e; await new Promise((r) => setTimeout(r, 15 * n)); }
}
/** Create a directory chain and make each new entry durable in its parent. */
export async function ensureDir(dir: string) {
  if (fs.existsSync(dir)) return;
  await ensureDir(path.dirname(dir));
  try { await fsp.mkdir(dir, { mode: 0o700 }); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e; }
  await syncDir(path.dirname(dir));
}
/** Write a brand-new file and flush it. Fails if the file already exists. */
export async function writeNew(file: string, data: string | Buffer) {
  const h = await fsp.open(file, 'wx', 0o600);
  try { await h.writeFile(data); await h.sync(); } finally { await h.close(); }
}
export class RecoveryIncident extends Error {
  file: string; fix: string;
  constructor(message: string, file: string, fix: string) { super(message); this.name = 'RecoveryIncident'; this.file = file; this.fix = fix; }
}
export class StorageError extends Error {
  /** true when the outcome on disk is not known and writes must stop until it is. */
  uncertain: boolean;
  constructor(message: string, uncertain: boolean, cause?: unknown) { super(message, { cause }); this.name = 'StorageError'; this.uncertain = uncertain; }
}
