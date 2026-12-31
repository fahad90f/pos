import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { WINDOWS } from './files.ts';

/** Windows: open the file so that nobody else can open it at all. Node passes this flag through to the system. */
const EXCLUSIVE = 0x10000000;

/**
 * Exclusive ownership of a data directory for the life of this process.
 * `flock` runs on a descriptor inherited from us, so the kernel ties the lock to our open file and
 * drops it if we die for any reason. A second server, CLI or container on the same files is refused.
 * Windows has no `flock`, but there an open file can be refused to everyone else, with the same effect.
 */
export class DirectoryLock {
  private fd: number;
  private constructor(fd: number) { this.fd = fd; }
  static acquire(dir: string): DirectoryLock {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const file = path.join(dir, 'writer.lock');
    if (WINDOWS) {
      try { return new DirectoryLock(fs.openSync(file, fs.constants.O_RDWR | fs.constants.O_CREAT | EXCLUSIVE, 0o600)); } catch (e) {
        if (!['EBUSY', 'EPERM', 'EACCES'].includes((e as NodeJS.ErrnoException).code ?? '')) throw e;
        throw Object.assign(new Error(`Another process already owns ${dir}. Stop it first: two writers would damage the data.`), { code: 'LOCKED' });
      }
    }
    const fd = fs.openSync(file, 'a+', 0o600);
    const r = spawnSync('flock', ['-x', '-n', '3'], { stdio: ['ignore', 'ignore', 'pipe', fd] });
    if (r.error) { fs.closeSync(fd); throw new Error('The "flock" command is required (package util-linux) to protect the data directory.'); }
    if (r.status !== 0) {
      let owner = ''; try { owner = fs.readFileSync(file, 'utf8').trim(); } catch { /* informational only */ }
      fs.closeSync(fd);
      throw Object.assign(new Error(`Another process already owns ${dir}${owner ? ` (${owner})` : ''}. Stop it first: two writers would damage the data.`), { code: 'LOCKED' });
    }
    fs.ftruncateSync(fd); fs.writeSync(fd, `pid ${process.pid}, started ${new Date().toISOString()}`, 0);
    return new DirectoryLock(fd);
  }
  release() { if (this.fd >= 0) { fs.closeSync(this.fd); this.fd = -1; } }
}
