import { App, type Log } from './app.ts';
import { Auth } from './auth.ts';
import { loadConfig } from './config.ts';
import { buildServer } from './http.ts';
import { adminRoutes } from './routes/admin.ts';
import { authRoutes } from './routes/auth.ts';
import { catalogRoutes } from './routes/catalog.ts';
import { deviceRoutes } from './routes/devices.ts';
import { importRoutes } from './routes/imports.ts';
import { khataRoutes } from './routes/khata.ts';
import { sellingRoutes } from './routes/selling.ts';
import { stockRoutes } from './routes/stock.ts';
import { Backups } from './services/backups.ts';
import { Devices } from './services/devices.ts';
import { LinkService } from './services/link.ts';
import { showSetupCode } from './setup-code.ts';
import { shellOf } from './shell.ts';

const cfg = loadConfig(); const levels = { error: 0, warn: 1, info: 2 } as const; const max = levels[cfg.logLevel as keyof typeof levels] ?? 2;
const log: Log = (level, msg, extra) => { if (levels[level] <= max) process.stdout.write(`${JSON.stringify({ t: new Date().toISOString(), level, msg, ...extra })}\n`); };
const app = new App(cfg, log); const auth = new Auth(app); const backups = new Backups(app); const shell = await shellOf(cfg); const link = new LinkService(app, auth, shell);
const { fastify, router } = await buildServer(app, auth);
authRoutes(router); catalogRoutes(router, link); importRoutes(router); stockRoutes(router); sellingRoutes(router); khataRoutes(router); adminRoutes(router, backups); deviceRoutes(router, new Devices(app, auth), link);

let stopping = false;
async function stop(signal: string) {
  if (stopping) return; stopping = true; log('info', 'Stopping', { signal }); setTimeout(() => { log('error', 'Stopped before all work finished'); process.exit(1); }, 25_000).unref();
  backups.stop(); await link.stop(); app.events.emit('shutdown'); const closing = fastify.close(); await app.close(); await Promise.race([closing, new Promise((r) => setTimeout(r, 3000))]); log('info', 'Stopped cleanly', { sequence: app.state.seq }); process.exit(0);
}
process.on('SIGTERM', () => void stop('SIGTERM')); process.on('SIGINT', () => void stop('SIGINT')); shell.on('stop', () => void stop('closed')); shell.on('wake', () => { if (link.auto) void link.now(); });
process.on('unhandledRejection', (e) => { log('error', 'Unhandled rejection', { message: (e as Error)?.message, stack: (e as Error)?.stack }); });
process.on('uncaughtException', (e) => { log('error', 'Uncaught exception. The process will stop; committed work is safe', { message: e.message, stack: e.stack }); process.exit(1); });

try { await app.open(); } catch (e) { const locked = (e as { code?: string }).code === 'LOCKED'; log('error', locked ? (e as Error).message : 'The store could not be opened', { message: (e as Error).message }); process.exit(locked ? 3 : 1); }
if (app.ready) await backups.init(); if (!app.db) backups.start(); if (cfg.desktop) await link.start();
await fastify.listen({ host: cfg.host, port: cfg.port });
const at = fastify.server.address(); log('info', 'Listening', { host: cfg.host, port: typeof at === 'object' ? at?.port : cfg.port, ...(cfg.database ? { store: 'database' } : { dataDir: cfg.dataDir }), testMode: cfg.testMode });
if (!cfg.desktop) await showSetupCode(auth);
if (!cfg.secureCookies && !['127.0.0.1', '::1', 'localhost'].includes(cfg.host)) log('warn', 'POS_ALLOW_HTTP is on while listening on the network. Passwords and sessions can be read by anyone on it. Put HTTPS in front.');
