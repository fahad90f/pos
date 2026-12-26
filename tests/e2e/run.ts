import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
/** Runs the browser checks. Parts have separate stores, so they run side by side. Pass part names to run only those. */
const root = path.resolve(import.meta.dirname, '../..'); const out = path.join(root, 'test-results/e2e'); const dir = path.join(import.meta.dirname, 'parts');
const only = process.argv.slice(2).filter((x) => !x.startsWith('-')); const all = fs.readdirSync(dir).map((f) => f.replace(/\.ts$/, '')); const parts = only.length ? only : all;
if (!process.argv.includes('--no-build')) execFileSync('npm', ['run', 'build'], { cwd: root, stdio: ['ignore', 'pipe', 'inherit'] });
fs.mkdirSync(out, { recursive: true }); for (const f of fs.readdirSync(out)) if (parts.some((p) => f.startsWith(`${p}-`) || f === `${p}.json` || f.startsWith(`FAIL-${p}-`))) fs.rmSync(path.join(out, f));
const run = (p: string) => new Promise<void>((done) => { const c = spawn(process.execPath, ['--import', 'tsx', path.join(dir, `${p}.ts`)], { cwd: root, stdio: ['ignore', 'inherit', 'inherit'], detached: true }); const t = setTimeout(() => { process.stdout.write(`✗ ${p}: stopped after 4 minutes\n`); try { process.kill(-c.pid!, 'SIGKILL'); } catch { /* already gone */ } }, 240_000); c.on('exit', () => { clearTimeout(t); done(); }); });
const start = Date.now(); const queue = parts.filter((p) => p !== 'timing'); const worker = async () => { for (let p = queue.shift(); p; p = queue.shift()) await run(p); };
await Promise.all([worker(), worker(), worker()]); if (parts.includes('timing')) await run('timing'); // Measured alone, so other parts do not disturb it.
const checks: { part: string; name: string; ok: boolean }[] = []; let missing = 0; for (const p of parts) { const f = path.join(out, `${p}.json`); if (fs.existsSync(f)) checks.push(...JSON.parse(fs.readFileSync(f, 'utf8')).checks); else { missing++; process.stdout.write(`✗ ${p}: gave no result\n`); } }
const bad = checks.filter((c) => !c.ok); process.stdout.write(`\n${checks.length - bad.length} of ${checks.length} browser checks passed in ${Math.round((Date.now() - start) / 1000)} s. Screenshots: test-results/e2e\n`); for (const b of bad) process.stdout.write(`  ✗ ${b.part}: ${b.name}\n`); process.exit(bad.length || missing ? 1 : 0);
