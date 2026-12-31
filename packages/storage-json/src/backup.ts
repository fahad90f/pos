import { createCipheriv, createDecipheriv, randomBytes, scrypt } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { Duplex, Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip, createGzip } from 'node:zlib';
import tar from 'tar-stream';
import type { Store } from './journal.ts';
import { ensureDir, patiently, sha256, syncDir, writeNew } from './files.ts';

/*
 * Backup file: magic, 12-byte nonce, AES-256-GCM ciphertext of a gzipped tar, 16-byte tag. A backup locked with a
 * password instead of the key file has its own magic and a 16-byte salt before the nonce.
 * The tar holds every commit up to one sequence, the payloads they refer to, the media, and a manifest of checksums.
 */
type TarPack = Duplex & { entry(h: { name: string }, b: Buffer | string, cb: (e?: Error | null) => void): void; finalize(): void };
type TarExtract = Duplex & { on(ev: 'entry', fn: (h: { name: string }, s: Readable, next: (e?: unknown) => void) => void): TarExtract };
const MAGIC = Buffer.from('RPOSBK01'); const MAGIC_PASSWORD = Buffer.from('RPOSBK02');
/** What opens a backup: the key file on the server, or a password only the owner knows. */
export type BackupLock = { keyFile: string } | { password: string };
export interface BackupManifest { format: 1; seq: number; lastChecksum: string; at: string; files: { path: string; bytes: number; sha256: string }[] }

/** The key lives outside the data directory so a stolen backup or data copy cannot be read on its own. */
export async function loadKey(file: string, create = false): Promise<Buffer> {
  try { const k = Buffer.from((await fsp.readFile(file, 'utf8')).trim(), 'hex'); if (k.length !== 32) throw new Error(`${file} is not a valid backup key.`); return k; } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT' || !create) throw e; const k = randomBytes(32); await ensureDir(path.dirname(path.resolve(file))); await writeNew(file, `${k.toString('hex')}\n`); return k;
  }
}
/** Slow on purpose, so a stolen file cannot be tried against many passwords quickly. */
const fromPassword = (password: string, salt: Buffer) => new Promise<Buffer>((ok, no) => scrypt(password.normalize('NFKC'), salt, 32, { N: 65_536, r: 8, p: 1, maxmem: 128 * 1024 * 1024 }, (e, k) => (e ? no(e) : ok(k))));
export async function createBackup(j: Store, lock: BackupLock, destDir: string): Promise<{ file: string; bytes: number; manifest: BackupManifest }> {
  const salt = 'password' in lock ? randomBytes(16) : null; const key = 'password' in lock ? await fromPassword(lock.password, salt!) : await loadKey(lock.keyFile, true); const seq = j.seq; const at = new Date().toISOString();
  await ensureDir(destDir); const name = `backup-${at.replace(/[:.]/g, '-')}-seq${seq}.rposbak`; const tmp = path.join(destDir, `.tmp-${name}`); const file = path.join(destDir, name);
  const nonce = randomBytes(12); const cipher = createCipheriv('aes-256-gcm', key, nonce); const pack = tar.pack() as unknown as TarPack; const manifest: BackupManifest = { format: 1, seq, lastChecksum: '', at, files: [] };
  const out = fs.createWriteStream(tmp, { mode: 0o600, flags: 'wx' }); out.write(Buffer.concat(salt ? [MAGIC_PASSWORD, salt, nonce] : [MAGIC, nonce]));
  const feed = (async () => {
    const add = (n: string, b: Buffer | string) => new Promise<void>((ok, no) => pack.entry({ name: n }, b, (e) => (e ? no(e) : ok())));
    for await (const f of j.files()) { if (f.checksum) manifest.lastChecksum = f.checksum; manifest.files.push({ path: f.path, bytes: f.body.length, sha256: sha256(f.body) }); await add(f.path, f.body); }
    manifest.seq = manifest.files.filter((f) => f.path.startsWith('commits/')).length; await add('backup-manifest.json', JSON.stringify(manifest)); pack.finalize();
  })();
  try {
    await Promise.all([feed.catch((e) => { pack.destroy(e as Error); throw e; }), pipeline(pack, createGzip({ level: 6 }), cipher, out)]);
    const h = await fsp.open(tmp, 'a'); try { await h.appendFile(cipher.getAuthTag()); await h.sync(); } finally { await h.close(); }
    await patiently(() => fsp.rename(tmp, file)); await syncDir(destDir, file);
  } catch (e) { await fsp.rm(tmp, { force: true }); throw e; }
  return { file, bytes: (await fsp.stat(file)).size, manifest };
}
/** Whether a backup asks for a password rather than the key file. */
export async function needsPassword(file: string): Promise<boolean> { const h = await fsp.open(file, 'r'); try { const b = Buffer.alloc(8); await h.read(b, 0, 8, 0); return b.equals(MAGIC_PASSWORD); } finally { await h.close(); } }
/** Unpack into an empty private directory and check every file. The caller then opens it like any other store. */
export async function extractBackup(file: string, lock: BackupLock, target: string): Promise<BackupManifest> {
  if (fs.existsSync(target) && (await fsp.readdir(target)).length) throw new Error(`${target} is not empty. Restore into a new, empty directory.`);
  const size = (await fsp.stat(file)).size; const h = await fsp.open(file, 'r'); const head = Buffer.alloc(36); const tag = Buffer.alloc(16);
  try { await h.read(head, 0, 36, 0); await h.read(tag, 0, 16, Math.max(0, size - 16)); } finally { await h.close(); }
  const own = head.subarray(0, 8).equals(MAGIC_PASSWORD); if (!own && !head.subarray(0, 8).equals(MAGIC)) throw new Error('This is not a backup made by this app.'); const at = own ? 36 : 20;
  if (own !== 'password' in lock) throw new Error(own ? 'This backup needs the password it was made with.' : 'This backup needs the key file of the server it was made on.');
  const key = 'password' in lock ? await fromPassword(lock.password, head.subarray(8, 24)) : await loadKey(lock.keyFile); const dec = createDecipheriv('aes-256-gcm', key, head.subarray(at - 12, at)); dec.setAuthTag(tag); await ensureDir(target); const ex = tar.extract() as unknown as TarExtract; let manifest: BackupManifest | null = null; const got = new Map<string, { bytes: number; sha256: string }>();
  ex.on('entry', (hd, stream, next) => {
    const parts: Buffer[] = []; stream.on('data', (c: Buffer) => parts.push(c)); stream.on('error', next);
    stream.on('end', () => { void (async () => {
      const b = Buffer.concat(parts); if (hd.name === 'backup-manifest.json') { manifest = JSON.parse(b.toString('utf8')) as BackupManifest; return; }
      const dest = path.resolve(target, hd.name); if (!/^(commits|payloads|private-media)\//.test(hd.name) || !dest.startsWith(path.resolve(target) + path.sep)) throw new Error(`Unexpected file in backup: ${hd.name}`);
      await ensureDir(path.dirname(dest)); await writeNew(dest, b); got.set(hd.name, { bytes: b.length, sha256: sha256(b) });
    })().then(() => next(), next); });
  });
  try { await pipeline(fs.createReadStream(file, { start: at, end: size - 17 }), dec, createGunzip(), ex); } catch (e) { await fsp.rm(target, { recursive: true, force: true }); throw new Error(`The backup could not be opened. The ${own ? 'password' : 'key'} is wrong or the file is damaged.`, { cause: e }); }
  const m = manifest as BackupManifest | null; if (!m) throw new Error('The backup has no manifest.');
  for (const f of m.files) { const g = got.get(f.path); if (!g || g.sha256 !== f.sha256 || g.bytes !== f.bytes) throw new Error(`The backup is incomplete: ${f.path} does not match its checksum.`); }
  if (got.size !== m.files.length) throw new Error('The backup contains files its manifest does not list.');
  return m;
}
