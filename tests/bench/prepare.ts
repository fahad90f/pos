import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { SYSTEM, TEMPLATE_HEADERS, applyImport, balanceId, closeShift, countShift, openShift, planImport, postSale, priceCart, stamp, type ImportOptions, type Tx } from '@pos/domain';
import { App } from '../../apps/api/src/app.ts';
import { loadConfig } from '../../apps/api/src/config.ts';
import { loadTestRows } from '../../apps/api/src/services/examples.ts';
import { ROOT, Server } from '../support/server.ts';

export const HISTORY = 50_000; const PER_DAY = 500; const VERSION = 2;
/** 100,000 items in 500 products of 200: 20 colors by 10 sizes. */
function wide(from: number, to: number): string[][] { const rows: string[][] = []; for (let p = from; p < to; p++) for (let c = 0; c < 20; c++) for (let z = 0; z < 10; z++) { const n = p * 200 + c * 10 + z; rows.push([`WIDE-${p}`, `Range ${p} Shirt`, `W-${String(n).padStart(6, '0')}`, `77${String(n).padStart(9, '0')}`, `Tone ${c + 1}`, `S${z + 1}`, '', '', String(900 + (n % 700)), String(400 + (n % 300)), String((n % 9) + 1), '2', `Group ${p % 12}`, `Maker ${p % 20}`, 'ACTIVE']); } return rows; }

/** Builds the benchmark store once and keeps it, because it takes longer than the measurements. Sales go through the same posting code as the till, dated over the last 100 days. */
export async function prepare(): Promise<{ dir: string; facts: Record<string, unknown> }> {
  const tag = createHash('sha256').update(`${VERSION} ${HISTORY}`).digest('hex').slice(0, 8); const dir = path.join(ROOT, `test-results/bench/store-${tag}`); const done = `${dir}.json`; if (fs.existsSync(done)) return { dir, facts: JSON.parse(fs.readFileSync(done, 'utf8')) };
  fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(path.dirname(dir), { recursive: true }); const t0 = performance.now(); const s = new Server(dir); await s.start(); await s.setup(); const a = await s.admin(); const regs = ['reg_01']; for (let i = 2; i <= 6; i++) regs.push((await a.ok(a.post('/registers', { code: `0${i}`, name: `Register ${i}`, locationId: 'MAIN' }))).id); for (let i = 1; i <= 5; i++) await s.addCashier(a, `till${i}`, [regs[i]!]); await s.stop();
  process.env.POS_DATA_DIR = dir; process.env.POS_BACKUP_KEY_FILE = s.keyFile; const app = new App(loadConfig(), () => undefined); await app.open({}); if (app.incident) throw new Error(app.incident.message);
  const o: ImportOptions = { sheet: 'CSV', mode: 'CREATE', locationId: 'MAIN', mapping: [...TEMPLATE_HEADERS], headers: [...TEMPLATE_HEADERS], decimal: 'dot', idPrefix: '', allowRerun: false };
  for (const [name, rows] of [['one parent', loadTestRows()], ['wide 1', wide(0, 250)], ['wide 2', wide(250, 500)]] as const) await app.bulk({ op: 'import.commit', actor: SYSTEM, requestId: 'bench' }, async (tx) => { const plan = await planImport(app.state, rows.map((c, i) => ({ n: i + 2, c })), o); if (plan.counts.errors) throw new Error(plan.issues[0]!.message); return (await applyImport(tx, plan, o, { filename: name, fileDigest: createHash('sha256').update(name).digest('hex') })).id; });
  const ids = [...app.state.tables.variants.keys()]; const left = new Map(ids.map((id) => [id, app.state.get('balances', balanceId(id, 'MAIN'))?.sellable.q ?? 0])); let seed = 7; const rnd = (n: number) => { seed = (seed * 48271) % 2147483647; return seed % n; };
  const pick = () => { for (;;) { const id = ids[rnd(ids.length)]!; const q = left.get(id)!; if (q > 1) { left.set(id, q - 1); return id; } } }; const at = (tx: Tx, when: Date) => { Object.assign(tx, { now: when, stamp: stamp(when, 'Asia/Karachi') }); }; const days = HISTORY / PER_DAY; const actor = SYSTEM; const write = <T>(fn: (tx: Tx) => T) => app.mutate({ op: 'bench', actor, requestId: 'bench' }, fn);
  await write((tx) => { const st = tx.get('settings', 'settings')!; tx.update('settings', st, { tax: { ...st.tax, versions: st.tax.versions.map((v) => ({ ...v, effectiveFrom: '2020-01-01' })) } }); });
  for (let d = days; d > 0; d--) {
    const morning = Date.now() - d * 86_400_000 - (Date.now() % 86_400_000) + 5 * 3_600_000; const shift = (await write((tx) => { at(tx, new Date(morning)); return openShift(tx, 'reg_01', 500_000, []); })).result;
    for (let b = 0; b < PER_DAY / 50; b++) await write((tx) => { for (let i = 0; i < 50; i++) { at(tx, new Date(morning + (b * 50 + i) * 60_000)); const cart = { lines: Array.from({ length: 1 + rnd(4) }, (_, k) => ({ lineId: `l${k}`, variantId: pick(), qty: 1, note: '', feeMinor: 0, discount: null, overrideMinor: null, serials: [] })), customerId: null, coupon: null, orderDiscount: null, reason: '', note: '' } as never; const q = priceCart(tx, cart, { now: tx.now, locationId: 'MAIN', canOverride: false }); postSale(tx, { cart, fingerprint: q.fingerprint, registerId: 'reg_01', shiftId: shift.id, cashReceivedMinor: null, approvals: [], canOverride: false }); } });
    await write((tx) => { at(tx, new Date(morning + 10 * 3_600_000)); const due = 500_000 + [...tx.state.tables.sales.values()].reduce((n, x) => (x.shiftId === shift.id ? n + x.totals.totalMinor : n), 0); countShift(tx, shift.id, [], due, true); closeShift(tx, shift.id, '', [], true); });
  }
  process.stderr.write(`History posted after ${Math.round((performance.now() - t0) / 1000)} s\n`); const facts = { variants: app.state.tables.variants.size, products: app.state.tables.products.size, sales: app.state.tables.sales.size, movements: app.state.tables.movements.size, buildSeconds: Math.round((performance.now() - t0) / 1000) }; await app.close(); fs.writeFileSync(done, JSON.stringify(facts)); return { dir, facts };
}
if (process.argv[1] === import.meta.filename) { if (!fs.existsSync(path.join(ROOT, 'dist/api/server.mjs'))) execFileSync('npm', ['run', 'build'], { cwd: ROOT }); process.stdout.write(`${JSON.stringify((await prepare()).facts)}\n`); }
