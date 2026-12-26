import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { IN_DATABASE, PASSWORD, ROOT, Server, type Client } from '../support/server.ts';

const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright') as { chromium: any; devices: Record<string, object> };
export { IN_DATABASE, PASSWORD, ROOT, devices };
export const OUT = path.join(ROOT, 'test-results/e2e'); fs.mkdirSync(OUT, { recursive: true });
const AXE = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
export interface Check { part: string; name: string; ok: boolean; ms: number; note: string }

/** One part: its own store, its own browser, a list of named checks. A failed check is recorded with a screenshot and the rest still run. */
export async function part(name: string, work: (x: Part) => Promise<void>, tax: object = { mode: 'NONE' }) {
  const s = new Server(); await s.start(); await s.setup(tax); const a = await s.admin(); await a.import('examples.csv', fs.readFileSync(path.join(ROOT, 'templates/POS-Examples.csv'))); await s.addCashier(a, 'sana');
  const browser = await chromium.launch(); const x = new Part(name, s, a, browser);
  try { await work(x); } catch (e) { x.checks.push({ part: name, name: 'the part ran to its end', ok: false, ms: 0, note: String((e as Error).stack).split('\n').slice(0, 3).join(' ') }); } finally { await browser.close(); await s.destroy(); }
  fs.writeFileSync(path.join(OUT, `${name}.json`), JSON.stringify({ checks: x.checks, facts: x.facts }, null, 1));
}
export class Part {
  checks: Check[] = []; facts: Record<string, unknown> = {}; name: string; s: Server; a: Client; browser: any; page: any = null; noise: string[] = []; waiting = new Set<unknown>();
  constructor(name: string, s: Server, a: Client, browser: any) { this.name = name; this.s = s; this.a = a; this.browser = browser; }
  /** A new window. Console errors, page errors and unexpected server errors are collected, and fail the check they happen in. */
  async open(options: object = {}, allow: RegExp = /401|403|404|409|422/) {
    const ctx = await this.browser.newContext({ viewport: { width: 1366, height: 768 }, ...options }); const p = await ctx.newPage(); p.setDefaultTimeout(6000); await p.addInitScript('globalThis.__name = (f) => f'); // The TypeScript loader wraps named functions in this.
    p.on('console', (m: any) => { if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) this.noise.push(`console: ${m.text().slice(0, 300)}`); }); p.on('pageerror', (e: Error) => this.noise.push(`page error: ${e.message}`)); p.on('response', (r: any) => { if (r.status() >= 400 && !allow.test(String(r.status()))) this.noise.push(`${r.status()} ${r.url()}`); });
    const open = (this.waiting = new Set<unknown>()); p.on('request', (r: any) => { if (!r.url().endsWith('/events')) open.add(r); }); for (const e of ['requestfinished', 'requestfailed']) p.on(e, (r: any) => open.delete(r)); p.on('framenavigated', (f: any) => { if (f === p.mainFrame()) open.clear(); }); // Requests of the page just left are not always reported as finished.
    this.page = p; return p;
  }
  async check(name: string, work: () => Promise<string | void>) {
    const t = performance.now(); this.noise = []; let note = ''; let ok = true;
    try { note = (await work()) ?? ''; if (this.noise.length) throw new Error(this.noise.slice(0, 3).join(' | ')); }
    catch (e) { ok = false; note = (e as Error).message.split('\n').slice(0, 6).join(' ').slice(0, 700); await this.page?.screenshot({ path: path.join(OUT, `FAIL-${this.name}-${this.checks.length + 1}.png`) }).catch(() => 0); }
    this.checks.push({ part: this.name, name, ok, ms: Math.round(performance.now() - t), note }); process.stdout.write(`${ok ? '✓' : '✗'} ${this.name}: ${name}${note ? ` (${note})` : ''}\n`); return ok;
  }
  async shot(name: string) { await this.page.waitForTimeout(150); await this.page.screenshot({ path: path.join(OUT, `${this.name}-${name}.png`) }); }
  btn(name: string | RegExp, scope: any = this.page) { return scope.getByRole('button', { name, exact: typeof name === 'string' }).first(); }
  get dialog() { return this.page.locator('dialog[open]').last(); }
  async signIn(user: string, p = this.page) { await p.getByLabel('Username').fill(user); await p.getByLabel('Password').fill(PASSWORD); await p.getByRole('button', { name: 'Sign in' }).click(); }
  /** From the sign-in page to an open shift with 5,000.00 in the drawer. */
  async toTill(user = 'sana') {
    const p = this.page; await p.goto(`${this.s.base}/cashier/login`); await this.signIn(user); await p.getByRole('button', { name: /Register 1/ }).click(); const here = p.getByRole('button', { name: 'Use it here' });
    await Promise.race([here.waitFor(), p.getByLabel('How many 1,000.00').waitFor(), p.getByTestId('scan').waitFor()]); if (await here.isVisible()) await here.click();
    await Promise.race([p.getByLabel('How many 1,000.00').waitFor(), p.getByTestId('scan').waitFor()]); if (await p.getByTestId('scan').isVisible()) return;
    await p.getByLabel('How many 1,000.00').fill('5'); await this.btn('Open shift').click(); await this.btn('Open shift', this.dialog).click(); await p.getByTestId('scan').waitFor();
  }
  /** Types a code the way a scanner does and waits for the cart and its total to settle. */
  async scan(code: string) { const p = this.page; await p.getByTestId('scan').focus(); const answer = p.waitForResponse((r: any) => r.url().includes('/quotes')); await p.keyboard.type(code); await p.keyboard.press('Enter'); await answer; await p.waitForFunction(() => document.querySelector<HTMLInputElement>('[data-testid=scan]')?.value === '' && /\d/.test(document.querySelector('[data-testid=cart-total]')?.textContent ?? '')); await p.waitForTimeout(60); }
  /** Problems that a keyboard or screen-reader user would meet, from the axe rule set. */
  async axe(): Promise<string[]> { await within(this.page.evaluate(AXE), `loading the rules at ${this.page.url()}`); const r: any = await within(this.page.evaluate(() => (globalThis as any).axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'], resultTypes: ['violations'] })), `the accessibility rules at ${this.page.url()}`); return r.violations.map((v: any) => `${v.id} ×${v.nodes.length}: ${v.nodes[0].target.join(' ')} ${(v.nodes[0].any[0]?.message ?? '').slice(0, 120)}`); }
  /** Waits until nothing has been loading for a moment. Live updates keep one request open, so that one is not counted. */
  async settle() { await this.page.waitForFunction(() => document.body.innerText.trim().length > 20).catch(() => 0); let quiet = 0; for (let i = 0; i < 120 && quiet < 4; i++) { await this.page.waitForTimeout(40); quiet = !this.waiting.size ? quiet + 1 : 0; } }
  async overflow(): Promise<boolean> { return this.page.evaluate((w: number) => document.documentElement.scrollWidth > w + 1, this.page.viewportSize()!.width); } // A phone browser widens innerWidth to fit, so it is no measure.
}
export const same = (a: unknown, b: unknown, what = 'value') => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); };
/** A page that stops answering must fail the check, not hang it. */
export const within = async <T>(p: Promise<T>, what: string, ms = 20000): Promise<T> => { let t: NodeJS.Timeout | undefined; try { return await Promise.race([p, new Promise<never>((_, no) => { t = setTimeout(() => no(new Error(`No answer in ${ms / 1000} s: ${what}`)), ms); })]); } finally { clearTimeout(t); } };
/** For results that a click brings about a moment later. */
export const until = async (get: () => Promise<unknown>, want: unknown, what: string, ms = 3000) => { let last: unknown; for (const end = Date.now() + ms; Date.now() < end; ) { last = await get(); if (JSON.stringify(last) === JSON.stringify(want)) return; await new Promise((ok) => setTimeout(ok, 75)); } same(last, want, what); };
export const must = (v: unknown, what: string) => { if (!v) throw new Error(what); };
export const pct = (list: number[], p: number) => { const s = [...list].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)]!; };
