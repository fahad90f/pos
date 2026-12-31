import fs from 'node:fs';
import path from 'node:path';
import type { Config } from './config.ts';

/** What the Windows program does for the server inside it. A server that runs on its own keeps the key in a file and cannot start again empty. */
export interface Shell { readKey(): string | null; writeKey(key: string | null): void; /** Put this copy of the shop aside and start again empty. null when nothing here can do that. */ reset: (() => void) | null; /** `stop`: the window was closed. `wake`: the PC was asleep, or has a network again. */ on(what: 'stop' | 'wake', fn: () => void): void; fetch: typeof fetch }
interface Port { postMessage(m: unknown): void; on(ev: 'message', fn: (e: { data: unknown }) => void): void }

export async function shellOf(cfg: Config): Promise<Shell> {
  const port = (process as unknown as { parentPort?: Port }).parentPort;
  if (port) {
    let key = process.env.POS_LINK_KEY || null; delete process.env.POS_LINK_KEY;
    // The program's own network functions know the proxy and the certificates that Windows is set up with; those of Node do not.
    type Electron = { net?: { fetch: typeof fetch } }; const e = (await import('electron' as string)) as Electron & { default?: Electron }; const net = e.net ?? e.default?.net; const viaWindows = net?.fetch.bind(net);
    return { readKey: () => key, writeKey: (k) => { key = k; port.postMessage({ type: 'key', key: k }); }, reset: () => port.postMessage({ type: 'reset' }), on: (what, fn) => port.on('message', (m) => { if ((m.data as { type?: string } | null)?.type === what) fn(); }), fetch: viaWindows ?? fetch };
  }
  const file = cfg.linkKeyFile;
  return {
    readKey: () => { try { return fs.readFileSync(file, 'utf8').trim() || null; } catch { return null; } },
    writeKey: (k) => { if (k === null) return fs.rmSync(file, { force: true }); fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 }); fs.writeFileSync(file, `${k}\n`, { mode: 0o600 }); }, reset: null, on: () => undefined, fetch,
  };
}
