import os from 'node:os';
import path from 'node:path';
import { databaseUrl } from '@pos/storage-json';

const num = (k: string, d: number) => { const v = process.env[k]; if (v === undefined || v === '') return d; const n = Number(v); if (!Number.isFinite(n)) throw new Error(`${k} must be a number`); return n; };
const flag = (k: string) => ['1', 'true', 'yes'].includes((process.env[k] ?? '').toLowerCase());
export interface Config {
  dataDir: string; host: string; port: number; webDir: string; backupKeyFile: string; backupCopyDir: string | null; secureCookies: boolean; trustProxy: boolean; publicOrigins: string[]; testMode: boolean; fault: string | null; logLevel: string; minFreeMb: number;
  /** The host throws files away when it stops this program, as Vercel does. */ temporaryDisk: boolean; /** The owner knows that and wants a trial anyway. */ allowTemporaryStore: boolean;
  /** Keep the store in a Turso (libSQL) database instead of the data folder. */ database: { url: string; token: string; prefix?: string; waits?: number[]; timeoutMs?: number } | null;
  /** A preview deployment, which must not open the shop's database. */ previewSite: boolean; /** Runs inside the Windows program, for the person at this PC alone. */ desktop: boolean; /** Where a linked PC keeps its key when the Windows program does not look after it. */ linkKeyFile: string; /** How often a linked PC asks the website for news, in seconds. */ syncSeconds: number; version: string; /** An installation code chosen by the owner, for hosts whose log is hard to reach. */ setupCode: string | null;
}
export function loadConfig(): Config {
  const url = process.env.TURSO_DATABASE_URL?.trim(); const token = process.env.TURSO_AUTH_TOKEN?.trim(); const waits = process.env.POS_TEST_MODE && process.env.POS_DATABASE_WAITS;
  if (!url && token) throw new Error('TURSO_AUTH_TOKEN is set, but TURSO_DATABASE_URL is missing.'); if (url) { databaseUrl(url); if (!token) throw new Error('TURSO_DATABASE_URL is set, but TURSO_AUTH_TOKEN is missing.'); }
  const dataDir = path.resolve(process.env.POS_DATA_DIR ?? './data/live'); const testMode = flag('POS_TEST_MODE');
  return {
    dataDir, host: process.env.POS_HOST ?? '127.0.0.1', port: num('POS_PORT', 8080), webDir: path.resolve(process.env.POS_WEB_DIR ?? './dist/web'),
    // The key defaults to a folder beside the data, never inside it.
    backupKeyFile: path.resolve(process.env.POS_BACKUP_KEY_FILE ?? path.join(os.homedir(), '.retail-pos', 'backup.key')), backupCopyDir: process.env.POS_BACKUP_COPY_DIR ? path.resolve(process.env.POS_BACKUP_COPY_DIR) : null,
    secureCookies: !flag('POS_ALLOW_HTTP'), trustProxy: flag('POS_TRUST_PROXY'), publicOrigins: (process.env.POS_PUBLIC_ORIGIN ?? '').split(',').map((s) => s.trim()).filter(Boolean),
    testMode, fault: testMode ? (process.env.POS_FAULT ?? null) : null, logLevel: process.env.POS_LOG_LEVEL ?? 'info', minFreeMb: num('POS_MIN_FREE_MB', 200),
    temporaryDisk: flag('POS_TEMPORARY_DISK') || !!process.env.VERCEL, allowTemporaryStore: flag('POS_ALLOW_TEMPORARY_STORE'),
    database: url ? { url, token: token!, ...(testMode && process.env.POS_DATABASE_PREFIX ? { prefix: process.env.POS_DATABASE_PREFIX } : {}), ...(waits ? { waits: waits.split(',').map(Number), timeoutMs: 1500 } : {}) } : null,
    previewSite: process.env.VERCEL_ENV === 'preview' && !flag('POS_PREVIEW_DATABASE'), setupCode: process.env.POS_SETUP_CODE?.trim() || null,
    desktop: flag('POS_DESKTOP'), linkKeyFile: path.resolve(process.env.POS_LINK_KEY_FILE ?? path.join(os.homedir(), '.retail-pos', 'link.key')), syncSeconds: num('POS_SYNC_SECONDS', 15), version: process.env.POS_APP_VERSION?.slice(0, 40) ?? '1.0.0',
  };
}
