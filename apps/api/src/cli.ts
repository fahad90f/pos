import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline/promises';
import { Writable } from 'node:stream';
import { randomBytes } from 'node:crypto';
import { cleanText, normKey } from '@pos/contracts';
import { SYSTEM, TEMPLATE_HEADERS, applyImport, newId, planImport, type ImportOptions, type Tx } from '@pos/domain';
import { createBackup, needsPassword, sha256 } from '@pos/storage-json';
import { App, type Log } from './app.ts';
import { checkPasswordStrength, hashSecret } from './auth.ts';
import { loadConfig } from './config.ts';
import { restoreInto, summarize } from './services/backups.ts';
import { EXAMPLE_ROWS, loadTestRows } from './services/examples.ts';

const [cmd = 'help', ...argv] = process.argv.slice(2); const args = new Map<string, string>(); const rest: string[] = [];
for (let i = 0; i < argv.length; i++) { const a = argv[i]!; if (a.startsWith('--')) { const [k, v] = a.slice(2).split('='); args.set(k!, v ?? (argv[i + 1] && !argv[i + 1]!.startsWith('--') ? argv[++i]! : 'true')); } else rest.push(a); }
const cfg = loadConfig(); if (args.has('dir')) { cfg.dataDir = path.resolve(args.get('dir')!); cfg.database = null; } const log: Log = (level, msg, extra) => { if (level !== 'info') process.stderr.write(`${msg}${extra ? ` ${JSON.stringify(extra)}` : ''}\n`); };
const say = (s: string) => process.stdout.write(`${s}\n`); const fail = (s: string): never => { process.stderr.write(`${s}\n`); process.exit(1); };
const where = cfg.database ? `the database ${new URL(cfg.database.url.replace(/^\w+:/, 'https:')).hostname}` : cfg.dataDir;
const open = async (o: { readOnly?: boolean } = {}, dataDir: string | null = null) => {
  const db = dataDir ? null : cfg.database; if (o.readOnly && !db && !fs.existsSync(path.join(dataDir ?? cfg.dataDir, 'commits'))) fail(`There is no store in ${dataDir ?? cfg.dataDir}.`); const app = new App({ ...cfg, dataDir: dataDir ?? cfg.dataDir, database: db }, log); await app.open(o); if (app.incident) fail(`Recovery stopped: ${app.incident.message}\nFile: ${app.incident.file}\n${app.incident.fix}`); return app; };
const show = (x: object) => { for (const [k, v] of Object.entries(x)) say(`  ${k.padEnd(18)} ${Array.isArray(v) ? (v.length ? v.join('; ') : 'none') : v}`); };
/** Read one line from the terminal without echoing it, or from standard input when it is piped. */
async function secret(label: string, twice = true): Promise<string> {
  if (!process.stdin.isTTY) { const c: Buffer[] = []; for await (const x of process.stdin) c.push(x as Buffer); return Buffer.concat(c).toString('utf8').split('\n')[0]!.trim(); }
  // The prompt goes to the screen, everything readline would echo goes nowhere.
  const nowhere = new Writable({ write: (_c, _e, done) => done() }); const rl = readline.createInterface({ input: process.stdin, output: nowhere, terminal: true }); rl.on('SIGINT', () => { process.stdout.write('\n'); process.exit(130); });
  try { process.stdout.write(label); const v = await rl.question(''); if (!twice) { process.stdout.write('\n'); return v; } process.stdout.write('\nThe same again: '); const again = await rl.question(''); process.stdout.write('\n'); if (v !== again) fail('The two passwords are not the same. Nothing was changed.'); return v; } finally { rl.close(); }
}
const addAdmin = (tx: Tx, username: string, name: string, passwordHash: string) => { const u = tx.put('users', { id: newId('usr'), username, usernameNorm: normKey(username), name: cleanText(name), role: 'ADMIN', passwordHash, pinHash: null, active: true, registerIds: [...tx.state.tables.registers.keys()], locationIds: [...tx.state.tables.locations.keys()], mfa: null, prefs: {}, ...tx.fresh() }); tx.audit('user.create', u.id, username, { from: 'command line' }); };

const commands: Record<string, () => Promise<void>> = {
  async 'create-admin'() {
    const username = args.get('username') ?? fail('Usage: npm run admin:create -- --username you --name "Your name"   (the password is asked for, or read from standard input)'); const app = await open(); if (app.state.userByName.has(normKey(username))) { await app.close(); fail(`${username} already exists.`); }
    const pw = await secret('Password: '); try { checkPasswordStrength(pw, username); } catch (e) { await app.close(); fail((e as Error).message); } const h = await hashSecret(pw); await app.mutate({ op: 'user.create', actor: SYSTEM, requestId: 'cli' }, (tx) => addAdmin(tx, username, args.get('name') ?? username, h)); await app.close(); say(`Admin ${username} created. Choose the tax setting in Settings before the first sale.`);
  },
  /** Commits never change once written, so a backup can be taken while the server is running. */
  async backup() { const app = await open({ readOnly: true }); const dest = path.resolve(args.get('to') ?? (cfg.database ? './backups' : path.join(cfg.dataDir, 'backups'))); const b = await createBackup(app.journal, { keyFile: cfg.backupKeyFile }, dest); say(`Backup written: ${b.file}`); show({ sequence: b.manifest.seq, bytes: b.bytes, files: b.manifest.files.length, key: cfg.backupKeyFile }); say('Keep a copy of the key file somewhere else. Without it the backup cannot be opened.'); await app.close(); },
  async restore() {
    const file = path.resolve(rest[0] ?? fail('Usage: npm run restore -- <file.rposbak> --to <new empty folder>\n   or: npm run restore -- <file.rposbak> --to-database   (into the empty database named by TURSO_DATABASE_URL)')); const online = args.has('to-database'); if (online && !cfg.database) fail('Set TURSO_DATABASE_URL and TURSO_AUTH_TOKEN to the new, empty database first.');
    const to = online ? path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'pos-restore-')), 'store') : path.resolve(args.get('to') ?? fail('Say where to restore with --to <new empty folder>. The live folder is never overwritten.')); if (to === cfg.dataDir && fs.existsSync(path.join(to, 'commits'))) fail('That is the live data folder. Restore into a new folder, check it, then switch POS_DATA_DIR to it.');
    const lock = (await needsPassword(file)) ? { password: await secret('Password of the backup: ', false) } : { keyFile: cfg.backupKeyFile };
    const s = await restoreInto(file, lock, to, cfg, log); say(online ? 'Opened and checked.' : `Restored and checked: ${to}`); show(s); if (s.problems.length) fail('The ledgers in this backup do not reconcile. Do not use it.'); const signOut = async (app: App) => { await app.mutate({ op: 'backup.restore', actor: SYSTEM, requestId: 'cli' }, (tx) => { const all = [...tx.state.all('sessions')]; for (const x of all) tx.del('sessions', x.id); tx.audit('backup.restore', '', path.basename(file), { sequence: s.sequence, sessionsEnded: all.length }); }); await app.close(); };
    if (online) {
      try {
        const from = await open({ readOnly: true }, to); const target = new App(cfg, log).db!; const none = { seq: 0, applyChanges: () => undefined, snapshotTables: () => [], loadRecords: () => undefined }; const r = await target.open(none); if (!r.created) fail(`${where} already holds a store. Nothing was changed. Use a new, empty database.`);
        await target.copyFrom(from.journal).catch((e: Error) => fail(`${e.message} The copy stopped part-way. The app will not open what is there. Empty the database in Turso and run this again.`)); await from.close(); const app = await open(); if (app.journal.lastChecksum !== s.lastChecksum) fail('The copy in the database does not match the backup. Do not use it.'); await signOut(app); say(`Copied to ${where} and read back: ${s.sequence} entries, the same as the backup. Everyone has been signed out.`);
      } finally { fs.rmSync(path.dirname(to), { recursive: true, force: true }); } return;
    }
    // Nobody who was signed in when the backup was made stays signed in.
    await signOut(await open({}, to)); say('Everyone has been signed out of the restored copy.'); say(`To use it, stop the server and start it with POS_DATA_DIR=${to}`);
  },
  async verify() { const t0 = performance.now(); const app = await open({ readOnly: true }); await app.journal.verifyAll(); const s = summarize(app); say(`Checked ${where} in ${Math.round(performance.now() - t0)} ms`); show(s); await app.close(); if (s.problems.length) fail('Problems were found.'); say('Every commit checksum, the hash chain and all stock balances agree.'); },
  async 'seed-demo'() {
    if (!args.has('dir')) fail('Usage: npm run seed:demo -- --dir ./data/demo [--big]\nDemo data needs its own folder, away from the live store.'); const live = path.resolve(process.env.POS_DATA_DIR ?? './data/live'); if (cfg.dataDir === live) fail('That is the live data folder. Choose another folder for demo data.'); if (fs.existsSync(cfg.dataDir) && fs.readdirSync(cfg.dataDir).length) fail(`${cfg.dataDir} is not empty. Demo data is only written to a new folder.`);
    const app = await open(); const pw = `Demo-${randomBytes(6).toString('base64url')}`; const h = await hashSecret(pw); await app.mutate({ op: 'seed', actor: SYSTEM, requestId: 'cli' }, (tx) => { addAdmin(tx, 'demo', 'Demo Admin', h); const s = tx.get('settings', 'settings')!; tx.update('settings', s, { store: { ...s.store, name: 'Demo Store (test data)' }, tax: { configured: true, versions: [{ id: newId('tax'), name: 'No tax', mode: 'NONE', rateBps: 0, effectiveFrom: tx.stamp.businessDate }] } }); });
    const load = async (name: string, rows: string[][]) => { const o: ImportOptions = { sheet: 'CSV', mode: 'CREATE', locationId: 'MAIN', mapping: [...TEMPLATE_HEADERS], headers: [...TEMPLATE_HEADERS], decimal: 'dot', idPrefix: '', allowRerun: false }; await app.bulk({ op: 'import.commit', actor: SYSTEM, requestId: 'cli' }, async (tx) => { const plan = await planImport(app.state, rows.map((c, i) => ({ n: i + 2, c })), o); if (plan.counts.errors) throw new Error(plan.issues[0]!.message); return (await applyImport(tx, plan, o, { filename: name, fileDigest: sha256(JSON.stringify(rows)) })).id; }); };
    await load('demo examples', EXAMPLE_ROWS); if (args.has('big')) await load('demo 10,000 variants', loadTestRows()); const s = summarize(app); await app.close(); say(`Demo store ready in ${cfg.dataDir}`); show({ products: s.products, variants: s.variants, units: s.units }); say(`\nStart it:  POS_DATA_DIR=${cfg.dataDir} POS_ALLOW_HTTP=1 npm start\nSign in:   demo  /  ${pw}   (random, shown only now)`);
  },
  async help() { say('Commands: create-admin, backup, restore, verify, seed-demo. See README.md.'); },
};
const run = commands[cmd]; if (!run) fail(`Unknown command ${cmd}.`); else await run().catch((e) => fail((e as Error).message));
