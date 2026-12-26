import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROOT, Server, tempDir } from '../support/server.ts';

const vercel = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'));
describe('Hosts that do not keep files', () => {
  it('opens no store there, says why, and creates nothing', async () => {
    for (const env of [{ POS_TEMPORARY_DISK: '1' }, { VERCEL: '1' }] as Record<string, string>[]) {
      const dir = path.join(tempDir('host'), 'store'); const s = new Server(dir, env); try {
        await s.start(); expect(s.code).toBe(''); const c = s.client(); for (const url of ['/auth/me', '/setup/status']) expect(await c.get(url)).toMatchObject({ status: 503, code: 'TEMPORARY_DISK' });
        expect(await c.get('/health/ready')).toMatchObject({ status: 503, body: { status: 'temporary-disk' } }); expect((await c.get('/health/live')).status).toBe(200); expect(fs.existsSync(dir)).toBe(false); await s.stop(); expect(s.exit).toBe(0);
      } finally { await s.destroy(); }
    }
  });
  it('runs a trial only when asked, and marks it as one', async () => {
    const s = new Server(tempDir('trial'), { POS_TEMPORARY_DISK: '1', POS_ALLOW_TEMPORARY_STORE: '1' }); try { await s.start(); expect((await s.client().get('/setup/status')).body).toMatchObject({ needsSetup: true, temporary: true }); const a = await s.setup(); expect((await a.ok(a.get('/auth/me'))).temporary).toBe(true); } finally { await s.destroy(); }
    const own = new Server(); try { await own.start(); const a = await own.setup(); expect(a.me.temporary).toBe(false); } finally { await own.destroy(); }
  });
  it('gives the pages on Vercel the same protection as the server does', async () => {
    const s = new Server(tempDir('headers'), { POS_ALLOW_HTTP: '0' }); try {
      await s.start(); const r = await fetch(`${s.base}/admin`); expect(r.status).toBe(200); const page = vercel.services.web.headers.find((x: any) => x.source === '/(.*)').headers; expect(page.length).toBeGreaterThan(6); for (const { key, value } of page) expect([key, r.headers.get(key)]).toEqual([key, value]);
    } finally { await s.destroy(); }
  });
  it('sends the API and the health check to the server before the pages', () => {
    expect(vercel.rewrites.map((x: any) => [x.source, x.destination.service])).toEqual([['/api/(.*)', 'api'], ['/health/(.*)', 'api'], ['/(.*)', 'web']]); expect(fs.existsSync(path.join(ROOT, vercel.services.api.entrypoint))).toBe(true);
    const page = new RegExp(`^${vercel.services.web.rewrites[0].source}$`); for (const u of ['/', '/admin/products/p_1', '/cashier']) expect(page.test(u)).toBe(true); for (const u of ['/icon.svg', '/assets/index-Ab1.js']) expect(page.test(u)).toBe(false);
  });
});
