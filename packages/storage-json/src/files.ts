import { createHash } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

export const sha256 = (b: string | Buffer) => createHash('sha256').update(b).digest('hex');

export async function syncDir(dir: string) {
  const h = await fsp.open(dir, 'r');
  try { await h.sync(); } finally { await h.close(); }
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
