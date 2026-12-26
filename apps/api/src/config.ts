import os from 'node:os';
import path from 'node:path';

const num = (k: string, d: number) => { const v = process.env[k]; if (v === undefined || v === '') return d; const n = Number(v); if (!Number.isFinite(n)) throw new Error(`${k} must be a number`); return n; };
const flag = (k: string) => ['1', 'true', 'yes'].includes((process.env[k] ?? '').toLowerCase());
export interface Config {
  dataDir: string; host: string; port: number; webDir: string; backupKeyFile: string; backupCopyDir: string | null; secureCookies: boolean; trustProxy: boolean; publicOrigins: string[]; testMode: boolean; fault: string | null; logLevel: string; minFreeMb: number;
  /** The host throws files away when it stops this program, as Vercel does. */ temporaryDisk: boolean; /** The owner knows that and wants a trial anyway. */ allowTemporaryStore: boolean;
}
export function loadConfig(): Config {
  const dataDir = path.resolve(process.env.POS_DATA_DIR ?? './data/live'); const testMode = flag('POS_TEST_MODE');
  return {
    dataDir, host: process.env.POS_HOST ?? '127.0.0.1', port: num('POS_PORT', 8080), webDir: path.resolve(process.env.POS_WEB_DIR ?? './dist/web'),
    // The key defaults to a folder beside the data, never inside it.
    backupKeyFile: path.resolve(process.env.POS_BACKUP_KEY_FILE ?? path.join(os.homedir(), '.retail-pos', 'backup.key')), backupCopyDir: process.env.POS_BACKUP_COPY_DIR ? path.resolve(process.env.POS_BACKUP_COPY_DIR) : null,
    secureCookies: !flag('POS_ALLOW_HTTP'), trustProxy: flag('POS_TRUST_PROXY'), publicOrigins: (process.env.POS_PUBLIC_ORIGIN ?? '').split(',').map((s) => s.trim()).filter(Boolean),
    testMode, fault: testMode ? (process.env.POS_FAULT ?? null) : null, logLevel: process.env.POS_LOG_LEVEL ?? 'info', minFreeMb: num('POS_MIN_FREE_MB', 200),
    temporaryDisk: flag('POS_TEMPORARY_DISK') || !!process.env.VERCEL, allowTemporaryStore: flag('POS_ALLOW_TEMPORARY_STORE'),
  };
}
