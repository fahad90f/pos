import { z } from 'zod';
import { AppError, LinkAsk, SyncAsk, notFound } from '@pos/contracts';
import type { Router } from '../http.ts';
import { unzip, type Devices } from '../services/devices.ts';
import type { LinkService } from '../services/link.ts';

/** Windows PCs that work without internet: the website's side, and the side of such a PC. */
export function deviceRoutes(r: Router, devices: Devices, link: LinkService) {
  /* ---------- On the website, for an admin ---------- */
  r.get('/devices', { summary: 'Windows PCs that keep a copy of this shop', perm: 'settings' }, () => ({ devices: devices.list() }));
  r.post('/devices/pairing', { summary: 'Make a one-use code that connects a Windows PC. It gives that PC everything in this shop', perm: 'settings', recent: true, body: z.object({ locationId: z.string().default('MAIN') }) }, async (c) => { if (!c.state.get('locations', c.body.locationId)?.active) throw notFound('Location'); return devices.pair(c.user, c.body.locationId); });
  r.post('/devices/:id/disconnect', { summary: 'Stop a Windows PC from sending and receiving', perm: 'settings', recent: true }, async (c) => { await devices.disconnect(c.param('id'), c.actor, c.req.id); return { devices: devices.list() }; });

  /* ---------- On the website, for a PC ---------- */
  r.post('/devices/link', { summary: 'A Windows PC connects itself with a one-use code and gets its key', public: true, body: LinkAsk }, (c) => devices.link(c.body, c.req.ip, c.req.id));
  r.post('/sync', { summary: 'A Windows PC sends what it recorded and gets what is new. Both bodies are gzipped JSON', public: true, raw: true }, async (c) => {
    const d = await devices.from(c.req); const q = SyncAsk.safeParse(await unzip(c.req.body)); if (!q.success) throw new AppError(422, 'SYNC_RECORD', `The website does not understand this PC: ${q.error.issues[0]?.path.join('.')} ${q.error.issues[0]?.message}`);
    return c.reply.type('application/octet-stream').header('cache-control', 'no-store').send(await devices.sync(d, q.data, c.req.id));
  });
  const Name = /^[\w-]{4,80}(\.thumb)?$/; const name = (x: string) => { if (!Name.test(x)) throw notFound('Image'); return x; };
  r.get('/sync/media/:name', { summary: 'A picture, for a Windows PC', public: true }, async (c) => { await devices.from(c.req); const n = name(c.param('name')); if (!c.state.get('media', n.replace(/\.thumb$/, ''))) throw notFound('Image'); return c.reply.type('application/octet-stream').send(await c.app.journal.media(n)); });
  r.post('/sync/media/:name', { summary: 'A picture that was added on a Windows PC', public: true, raw: true }, async (c) => {
    await devices.from(c.req); const n = name(c.param('name')); const b = c.req.body; if (!Buffer.isBuffer(b) || b.length > 4 * 1024 * 1024 || b.subarray(0, 4).toString() !== 'RIFF' || b.subarray(8, 12).toString() !== 'WEBP') throw new AppError(422, 'SYNC_RECORD', 'This is not a picture.');
    // A picture that is already part of the shop never changes.
    if (!c.state.get('media', n.replace(/\.thumb$/, ''))) await c.app.journal.putMedia(n, b).catch((e: unknown) => { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e; }); return { ok: true };
  });
  r.post('/sync/leave', { summary: 'A Windows PC disconnects itself', public: true }, async (c) => { const d = await devices.from(c.req); await devices.disconnect(d.id, { id: d.id, name: d.name, role: 'ADMIN' }, c.req.id); return { ok: true }; });

  /* ---------- On the PC ---------- */
  const atThisPc = () => { if (!r.app.cfg.desktop) throw notFound('Page'); };
  r.post('/link/connect', { summary: 'First run of the Windows program: copy the shop of a website to this PC', public: true, body: z.object({ site: z.string().trim().min(3, 'Enter the address of your website.').max(300), code: z.string().trim().min(6, 'Enter the code from the website.').max(20), name: z.string().trim().min(1, 'Give this PC a name.').max(60), auto: z.boolean().default(false) }) }, (c) => { atThisPc(); return link.connect(c.body); });
  r.get('/link', { summary: 'How this PC stands with the website, or null when it works on its own', whileLocked: true }, (c) => c.reply.header('cache-control', 'no-store').type('application/json').send(JSON.stringify(link.status())));
  r.post('/link/now', { summary: 'Exchange with the website now', perm: 'settings' }, async (c) => { await link.now(); return c.reply.type('application/json').send(JSON.stringify(link.status())); });
  r.post('/link/auto', { summary: 'Choose whether this PC exchanges with the website by itself, or only when asked to', perm: 'settings', body: z.object({ on: z.boolean() }) }, async (c) => { atThisPc(); await link.setAuto(c.body.on); return c.reply.type('application/json').send(JSON.stringify(link.status())); });
  r.post('/link/leave', { summary: 'Disconnect this PC from the website, put its copy aside and start again empty', perm: 'settings', recent: true, body: z.object({ anyway: z.boolean().default(false) }) }, async (c) => { atThisPc(); await link.leave(c.body); return { ok: true }; });
}
