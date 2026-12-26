import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TEMPLATE_HEADERS } from '@pos/domain';
import { csvText, loadTestRows } from '../../apps/api/src/services/examples.ts';
import { ROOT, Server, type Client } from '../support/server.ts';
import { prepare } from './prepare.ts';

/**
 * Load test over HTTP against the production build with its normal settings: real sessions, permission checks and fsync.
 * npm run bench            all stages, about 100 seconds once the store exists
 * npm run bench -- quick   the same with shorter stages
 */
const quick = process.argv.includes('quick'); const SECONDS = quick ? 6 : 15; const TILLS = 5;
const out = path.join(ROOT, 'test-results/bench'); const { dir, facts: store } = await prepare(); const work = path.join(out, 'work'); fs.rmSync(work, { recursive: true, force: true }); execFileSync('cp', ['-r', '--reflink=auto', dir, work]); if (fs.existsSync(`${dir}.key`)) fs.copyFileSync(`${dir}.key`, `${work}.key`);
const s = new Server(work, { POS_TEST_MODE: '0', POS_LOG_LEVEL: 'info' }); const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms)); const say = (t: string) => process.stdout.write(`${t}\n`);
process.on('exit', () => s.proc?.kill('SIGKILL')); type Kind = 'scan' | 'search' | 'filter' | 'quote' | 'sale' | 'admin'; const KINDS: Record<Kind, string> = { scan: 'Exact scan', search: 'Till search, first page', filter: 'Item filter inside the 10,000-item product', quote: 'Cart total', sale: 'Complete sale, saved to disk', admin: 'Dashboard, reports, item list' };
const TARGET: Partial<Record<Kind, number>> = { scan: 100, search: 250, filter: 250, sale: 500 };
class Stage { t: Record<Kind, number[]> = { scan: [], search: [], filter: [], quote: [], sale: [], admin: [] }; errors: string[] = []; conflicts = 0; sold: string[] = []; from = performance.now(); ms = 0; async time<T>(k: Kind, f: () => Promise<T>): Promise<T> { const t = performance.now(); try { return await f(); } finally { this.t[k].push(performance.now() - t); } } }
const at = (l: number[], p: number) => { const x = [...l].sort((a, b) => a - b); return x.length ? x[Math.min(x.length - 1, Math.ceil((p / 100) * x.length) - 1)]! : 0; }; const ms = (n: number) => Math.round(n * 10) / 10;
const sum = (l: number[]) => ({ n: l.length, p50: ms(at(l, 50)), p95: ms(at(l, 95)), p99: ms(at(l, 99)), max: ms(at(l, 100)) });
const rnd = (n: number) => Math.floor(Math.random() * n); const code = () => { const n = rnd(110_000); if (n < 10_000) return rnd(2) ? `TEST-${String(n + 1).padStart(5, '0')}` : `BC${String(n + 1).padStart(8, '0')}`; const w = n - 10_000; return rnd(2) ? `W-${String(w).padStart(6, '0')}` : `77${String(w).padStart(9, '0')}`; };
const WORDS = ['tee black', 'shirt', 'range 12', 'wide-40', 'tee cotton slim', 'maker 3', 'olive linen', 'range shirt tone 4', 'test', 'group 5']; 

/** One till: scan one to four items, now and then search, total, complete. `pause` is the time between sales; 0 means as fast as it can. */
async function till(c: Client, shift: string, st: Stage, until: () => boolean, pause: number, family: string) {
  await sleep(rnd(pause || 20)); while (!until()) {
    const began = performance.now(); try {
      const lines: { variantId: string }[] = []; const want = 1 + rnd(4); for (let tries = 0; lines.length < want && tries < 12; tries++) { const v = await st.time('scan', () => c.scan(code())); if (v.available > 0 && !lines.some((l) => l.variantId === v.id)) lines.push({ variantId: v.id }); }
      if (rnd(2)) await st.time('search', () => c.ok(c.get(`/catalog/search?q=${encodeURIComponent(WORDS[rnd(WORDS.length)]!)}`))); if (family && rnd(3) === 0) await st.time('filter', () => c.ok(c.get(`/products/${family}/options?limit=24&${['q=black%20m', `sel=${color}`, 'q=linen%20slim', `sel=${color}&q=xl`][rnd(4)]}`)));
      if (!lines.length) continue; const q = await st.time('quote', () => c.ok(c.quote(c.cart(lines)))); const key = randomUUID(); const r = await st.time('sale', () => c.post('/sales', c.saleBody(q, shift), key)); if (r.status === 200) st.sold.push(r.body.receipt.number); else if (r.status === 409) st.conflicts++; else st.errors.push(`${r.status} ${r.code}`);
    } catch (e) { st.errors.push((e as Error).message.slice(0, 160)); }
    const left = pause - (performance.now() - began); if (left > 0) await sleep(left);
  }
}
async function office(c: Client, st: Stage, until: () => boolean) { const jobs = [() => c.get('/dashboard'), () => c.post('/variants/query', { filter: { stock: 'low', sort: 'price', dir: 'desc' } }), () => c.get('/reports/sales'), () => c.get('/products?q=range'), () => c.post('/variants/query', { filter: { q: 'tone 7' } }), () => c.get('/reports/stock-value')]; let i = 0; while (!until()) { const f = jobs[i++ % jobs.length]!; try { await st.time('admin', () => c.ok(f())); } catch (e) { st.errors.push(`admin: ${(e as Error).message.slice(0, 160)}`); } await sleep(700); } }
async function stage(name: string, o: { pause: number; seconds?: number; during?: () => Promise<unknown> }) { const st = new Stage(); let stop = false; const users = [...tills.map((t) => till(t.c, t.shift, st, () => stop, o.pause, family)), office(boss, st, () => stop)]; let extra: unknown = null; if (o.during) { await sleep(1000); extra = await o.during(); await sleep(1000); } else await sleep((o.seconds ?? SECONDS) * 1000); stop = true; await Promise.all(users); st.ms = performance.now() - st.from; all.push(...st.sold); results[name] = { seconds: ms(st.ms / 1000), sales: st.sold.length, salesPerSecond: ms(st.sold.length / (st.ms / 1000)), requestsPerSecond: Math.round(Object.values(st.t).reduce((n, l) => n + l.length, 0) / (st.ms / 1000)), conflicts: st.conflicts, errors: st.errors.length, firstErrors: st.errors.slice(0, 3), latency: Object.fromEntries((Object.keys(KINDS) as Kind[]).filter((k) => st.t[k].length).map((k) => [k, sum(st.t[k])])), ...(extra ? { extra } : {}) }; print(name); return st; }
const results: Record<string, any> = {}; const all: string[] = [];
const print = (name: string) => { const r = results[name]; say(`\n${name}: ${r.sales} sales in ${r.seconds} s, ${r.salesPerSecond} a second, ${r.requestsPerSecond} requests a second, ${r.errors} errors, ${r.conflicts} stock conflicts`); for (const [k, v] of Object.entries(r.latency) as [Kind, any][]) say(`  ${KINDS[k].padEnd(44)} ${String(v.n).padStart(6)}  p50 ${String(v.p50).padStart(7)}  p95 ${String(v.p95).padStart(7)}  p99 ${String(v.p99).padStart(7)}  max ${String(v.max).padStart(7)} ms${TARGET[k] ? `  target p95 ${TARGET[k]}: ${v.p95 <= TARGET[k]! ? 'met' : 'MISSED'}` : ''}`); if (r.firstErrors.length) say(`  ${r.firstErrors.join('\n  ')}`); if (r.extra) say(`  ${JSON.stringify(r.extra)}`); };

/* ---------- Start with a checkpoint, then sign everybody in ---------- */
const boot = async () => { const t = performance.now(); await s.start(); return Math.round(performance.now() - t); }; const warmStart = await boot(); const boss = await s.admin(); const info = async () => boss.ok(boss.get('/system')); const first = await info(); const family = (await boss.ok(boss.get('/products?q=TEST-TEE'))).items[0].id as string; const dims = (await boss.ok(boss.get(`/products/${family}/options?limit=24`))); const color = `${dims.options[0].attributeId}:${dims.options[0].values[0].id}`;
const tills: { c: Client; shift: string }[] = []; for (let i = 1; i <= TILLS; i++) { const c = s.client(); await c.login(`till${i}`); if (!c.me.register) await c.ok(c.post('/auth/register', { registerId: c.me.registers[0].id })); tills.push({ c, shift: (await c.openShift()).id }); }
say(`Store: ${JSON.stringify(store)}\nReady ${warmStart} ms after starting the program, ${first.memoryMb.rss} MB of memory`);
const warm = new Stage(); await till(tills[0]!.c, tills[0]!.shift, warm, () => performance.now() - warm.from > 2000, 0, family); all.push(...warm.sold);

await stage('Busy shop: 5 tills, each a sale every second, and the back office', { pause: 1000 });
await stage('As fast as possible: 5 tills without a pause, and the back office', { pause: 0 });
const mid = await info();
const files = ['A', 'B', 'C'].map((x) => Buffer.from(csvText(TEMPLATE_HEADERS, loadTestRows(`BENCH-NEW-${x}`, `NEW${x}`, `NB${x}`))));
await stage('Three 10,000-row imports in a row while 5 tills sell every second', { pause: 1000, during: async () => { const checks: number[] = []; const commits: number[] = []; let created = 0; for (const [i, file] of files.entries()) { const t0 = performance.now(); const p = await boss.ok(boss.check(`bench-${i}.csv`, file)); const t1 = performance.now(); if (p.counts.errors) throw new Error('The import has errors'); const b = await boss.ok(boss.post(`/imports/${p.id}/commit`, { previewId: p.previewId, acknowledgeWarnings: true }, randomUUID())); checks.push(Math.round(t1 - t0)); commits.push(Math.round(performance.now() - t1)); created += b.counts.variantsCreated; } return { uploadAndCheckMs: checks, commitMs: commits, created }; } });
await stage('A backup while 5 tills sell every second', { pause: 1000, during: async () => { const t = performance.now(); const b = await boss.ok(boss.post('/backups')); return { backupMs: Math.round(performance.now() - t), megabytes: ms((b.bytes ?? b.size ?? 0) / 1048576) }; } });

/* ---------- Nothing acknowledged may be missing after the power goes ---------- */
const last = await info(); const st = new Stage(); let cut = false; const flat = tills.map((t) => till(t.c, t.shift, st, () => cut, 0, family)); await sleep(1500); const before = [...st.sold]; await s.stop('SIGKILL'); cut = true; await Promise.all(flat); all.push(...before);
const afterCrash = await boot(); const boss2 = await s.admin(); const check = await boss2.ok(boss2.post('/system/check')); const sys = await boss2.ok(boss2.get('/system')); const have = new Set<string>(); for (let page = 1; ; page++) { const r = await boss2.ok(boss2.get(`/sales?page=${page}&pageSize=200`)); for (const x of r.items) have.add(x.number); if (have.size >= all.length + 400 || r.items.length < 200) break; } const lost = all.filter((n) => !have.has(n));
await s.stop(); fs.rmSync(path.join(work, 'snapshots'), { recursive: true, force: true }); const coldStart = await boot(); const boss3 = await s.admin(); const cold = await boss3.ok(boss3.get('/system')); await s.stop('SIGKILL');
const disk = (() => { const f = path.join(work, 'probe'); const l: number[] = []; for (let i = 0; i < 200; i++) { const h = fs.openSync(f, 'w'); fs.writeSync(h, Buffer.alloc(4096, i)); const t = performance.now(); fs.fsyncSync(h); l.push(performance.now() - t); fs.closeSync(h); } fs.rmSync(f); return sum(l); })(); const size = (d: string) => Number(execFileSync('du', ['-sm', path.join(work, d)]).toString().split('\t')[0]);
const machine = { cpu: os.cpus()[0]!.model, cores: os.cpus().length, memoryGb: Math.round(os.totalmem() / 2 ** 30), os: `${os.type()} ${os.release()}`, filesystem: execFileSync('stat', ['-f', '-c', '%T', work]).toString().trim(), node: process.version, network: 'loopback; the load generator runs on the same machine', fsync4kMs: disk };
const summary = { at: new Date().toISOString(), machine, store, start: { withCheckpointMs: warmStart, afterCrashMs: afterCrash, replayedAfterCrash: sys.recovery.replayed, withoutCheckpointMs: coldStart, replayedWithoutCheckpoint: cold.recovery.replayed }, memoryMb: { afterStart: first.memoryMb.rss, afterLoad: mid.memoryMb.rss, peak: last.memoryMb.peakRss }, writer: last.writer, disk: { commitsMb: size('commits'), payloadsMb: size('payloads') }, stages: results, afterCrash: { acknowledged: all.length, lost: lost.length, ledgersAgree: check.ok, problems: check.problems } };
fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify(summary, null, 2)); fs.rmSync(work, { recursive: true, force: true }); fs.rmSync(`${work}.key`, { force: true });
say(`\nStart: ${warmStart} ms with a checkpoint, ${afterCrash} ms after a kill (${sys.recovery.replayed} commits replayed), ${coldStart} ms from the first commit (${cold.recovery.replayed})\nMemory: ${first.memoryMb.rss} MB after start, peak ${last.memoryMb.peakRss} MB\nWriter: ${JSON.stringify(last.writer)}\nDisk: fsync of 4 KB p50 ${disk.p50} ms, p95 ${disk.p95} ms\nAfter the kill: ${all.length} confirmed sales, ${lost.length} missing, ledgers ${check.ok ? 'agree' : 'DISAGREE'}\nWritten to test-results/bench/results.json`);
const bad = lost.length > 0 || !check.ok || Object.values(results).some((r) => r.errors > 0); process.exit(bad ? 1 : 0);
