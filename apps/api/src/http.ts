import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import { z, type ZodType } from 'zod';
import { AppError, can, canonicalJson, denied, plainMessages, type Permission, type UserRec } from '@pos/contracts';
import type { Actor, State, Tx } from '@pos/domain';
import { DatabaseError, StorageError } from '@pos/storage-json';
import { digestOf, type App } from './app.ts';
import { actorOf, type Auth, type SessionRec } from './auth.ts';

plainMessages();
export const COOKIE = 'pos_sid';
type Infer<T> = T extends ZodType ? z.infer<T> : undefined;
export interface RouteOpts<B extends ZodType | undefined, Q extends ZodType | undefined> {
  summary: string; perm?: Permission; body?: B; query?: Q; op?: string;
  /** Reachable without signing in. */ public?: boolean; /** Reachable while the till is locked. */ whileLocked?: boolean; /** Needs the password again within the last ten minutes. */ recent?: boolean;
  /** Refuse the request unless it carries an Idempotency-Key. */ idem?: boolean; /** Body is a raw file. */ raw?: boolean;
}
export class Ctx<B = unknown, Q = unknown> {
  app: App; auth: Auth; req: FastifyRequest; reply: FastifyReply; body: B; query: Q; user: UserRec; session: SessionRec; op: string; key: string | null;
  constructor(i: { app: App; auth: Auth; req: FastifyRequest; reply: FastifyReply; body: B; query: Q; user: UserRec; session: SessionRec; op: string; key: string | null }) { this.app = i.app; this.auth = i.auth; this.req = i.req; this.reply = i.reply; this.body = i.body; this.query = i.query; this.user = i.user; this.session = i.session; this.op = i.op; this.key = i.key; }
  get state(): State { return this.app.state; }
  get actor(): Actor { return actorOf(this.user); }
  get isAdmin() { return this.user.role === 'ADMIN'; }
  can(p: Permission) { return can(this.user.role, p); }
  param(name: string) { return (this.req.params as Record<string, string>)[name]!; }
  private meta() { const idem = this.key ? { key: this.key, digest: digestOf(canonicalJson({ u: this.req.url.split('?')[0], b: Buffer.isBuffer(this.body) ? digestOf(this.body.toString('base64')) : this.body })) } : null; return { op: this.op, actor: this.actor, requestId: this.req.id, idem }; }
  /** What an earlier identical request returned, looked up before anything else is checked. */
  earlier<T>(): T | undefined { return this.app.replay(this.meta())?.result as T | undefined; }
  async write<T>(fn: (tx: Tx) => T, after?: (r: T) => void): Promise<T> { return (await this.app.mutate(this.meta(), fn, after)).result; }
  async bulk<T>(fn: (tx: Tx) => Promise<T>, progress?: (s: string) => void): Promise<T> { return (await this.app.bulk(this.meta(), fn, progress)).result; }
  /** The stock location this request may work with. Cashiers are held to their own register's location. */
  location(asked?: string | null): string {
    const own = this.session.registerId ? this.state.get('registers', this.session.registerId)?.locationId : undefined;
    if (!asked) return own ?? this.user.locationIds[0] ?? 'MAIN';
    if (!this.state.get('locations', asked)) throw new AppError(404, 'NOT_FOUND', 'Location was not found.');
    if (!this.can('location.any') && asked !== own && !this.user.locationIds.includes(asked)) throw denied('You are not assigned to that location.');
    return asked;
  }
  register() { if (!this.session.registerId) throw new AppError(409, 'NO_REGISTER', 'Choose a register first.'); return this.session.registerId; }
}
type Handler<B, Q> = (c: Ctx<B, Q>) => unknown;
interface Registered { method: string; path: string; opts: RouteOpts<ZodType | undefined, ZodType | undefined> }

export class Router {
  readonly routes: Registered[] = []; private f: FastifyInstance; readonly app: App; private auth: Auth;
  constructor(f: FastifyInstance, app: App, auth: Auth) { this.f = f; this.app = app; this.auth = auth; }
  get = <B extends ZodType | undefined = undefined, Q extends ZodType | undefined = undefined>(p: string, o: RouteOpts<B, Q>, h: Handler<Infer<B>, Infer<Q>>) => this.add('GET', p, o, h);
  post = <B extends ZodType | undefined = undefined, Q extends ZodType | undefined = undefined>(p: string, o: RouteOpts<B, Q>, h: Handler<Infer<B>, Infer<Q>>) => this.add('POST', p, o, h);
  patch = <B extends ZodType | undefined = undefined, Q extends ZodType | undefined = undefined>(p: string, o: RouteOpts<B, Q>, h: Handler<Infer<B>, Infer<Q>>) => this.add('PATCH', p, o, h);
  delete = <B extends ZodType | undefined = undefined, Q extends ZodType | undefined = undefined>(p: string, o: RouteOpts<B, Q>, h: Handler<Infer<B>, Infer<Q>>) => this.add('DELETE', p, o, h);

  private add<B extends ZodType | undefined, Q extends ZodType | undefined>(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, o: RouteOpts<B, Q>, h: Handler<Infer<B>, Infer<Q>>) {
    this.routes.push({ method, path, opts: o as Registered['opts'] });
    this.f.route({
      method, url: `/api/v1${path}`, handler: async (req, reply) => {
        const { app, auth } = this; await app.fresh(); const seen = app.state.seq; let noted: Promise<void> | null = null; if (!app.ready) throw new AppError(503, app.incident ? (app.incident.code ?? 'RECOVERY_INCIDENT') : 'NOT_READY', app.incident ? `The store could not be opened safely. ${app.incident.message} ${app.incident.fix}` : 'The server is starting.', { details: app.incident ?? undefined });
        const live = auth.resolve(req.cookies[COOKIE]); let user = live?.user; let session = live?.session;
        if (!o.public) {
          if (!live) throw new AppError(401, 'SIGNED_OUT', 'Sign in to continue.');
          if (!session!.locked && auth.isIdle(session!)) { await lockSession(app, live.user, session!); session = app.state.get('sessions', session!.id)!; }
          if (session!.locked && !o.whileLocked) throw new AppError(401, 'LOCKED', 'This till is locked. Enter your password or PIN.');
          if (method !== 'GET') { const t = Buffer.from(String(req.headers['x-csrf-token'] ?? '')); const want = Buffer.from(session!.csrf); if (t.length !== want.length || !timingSafeEqual(t, want)) throw new AppError(403, 'CSRF', 'This page is out of date. Reload and try again.'); }
          if (o.perm && !can(user!.role, o.perm)) { if (method !== 'GET') await app.mutate({ op: 'denied', actor: actorOf(user!), requestId: req.id }, (tx) => { tx.audit('access.denied', o.op ?? path, path, {}, 'DENIED'); }).catch(() => undefined); throw denied(); }
          if (o.recent && !auth.isRecent(session!.id)) throw new AppError(403, 'REAUTH_REQUIRED', 'Confirm your password to continue.');
          if (!req.headers['x-background']) noted = auth.touch(session!.id);
        } else { user = user ?? (undefined as never); session = session ?? (undefined as never); }
        const parse = (s: ZodType | undefined, v: unknown) => { if (!s) return v; const r = s.safeParse(v); if (!r.success) throw new AppError(422, 'VALIDATION', r.error.issues[0]?.message ?? 'Check the highlighted fields.', { fields: r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) }); return r.data; };
        const key = (req.headers['idempotency-key'] as string | undefined) ?? null;
        if (o.idem && !key) throw new AppError(400, 'IDEMPOTENCY_KEY_REQUIRED', 'This request needs an Idempotency-Key header.'); if (key && !/^[\w-]{8,100}$/.test(key)) throw new AppError(400, 'IDEMPOTENCY_KEY', 'The Idempotency-Key is not valid.');
        const c = new Ctx({ app, auth, req, reply, body: (o.raw ? req.body : parse(o.body, req.body ?? {})) as Infer<B>, query: parse(o.query, req.query) as Infer<Q>, user: user!, session: session!, op: o.op ?? `${method} ${path}`, key });
        const out = await h(c); await noted; if (reply.sent || reply.raw.headersSent) return reply;
        // Pages that keep no connection open learn from the answer itself what their own change touched.
        if (app.db && method !== 'GET' && user && app.state.seq > seen) { const t = app.changedSince(seen)?.filter((x) => mayHear(user!, x)); if (t) reply.header('x-pos-changes', `${seen}-${app.state.seq} ${t.join(',')}`); }
        reply.header('cache-control', reply.getHeader('cache-control') ?? 'no-store'); return out ?? { ok: true };
      },
    });
  }
  openapi() {
    const paths: Record<string, Record<string, unknown>> = {};
    for (const r of this.routes) {
      const p = `/api/v1${r.path.replace(/:(\w+)/g, '{$1}')}`; const schema = (s: ZodType) => { const { $schema: _, ...x } = z.toJSONSchema(s, { unrepresentable: 'any', io: 'input' }) as Record<string, unknown>; return x; };
      const q = r.opts.query ? (schema(r.opts.query) as { properties?: Record<string, unknown>; required?: string[] }) : {};
      (paths[p] ??= {})[r.method.toLowerCase()] = {
        summary: r.opts.summary, tags: [r.path.split('/')[1]], ...(r.opts.public ? { security: [] } : {}), 'x-permission': r.opts.public ? 'public' : (r.opts.perm ?? 'signed-in'), 'x-recent-password': !!r.opts.recent,
        parameters: [...[...r.path.matchAll(/:(\w+)/g)].map((m) => ({ name: m[1], in: 'path', required: true, schema: { type: 'string' } })), ...Object.entries(q.properties ?? {}).map(([name, s]) => ({ name, in: 'query', required: q.required?.includes(name) ?? false, schema: s })), ...(r.method !== 'GET' && !r.opts.public ? [{ name: 'X-CSRF-Token', in: 'header', required: true, schema: { type: 'string' } }] : []), ...(r.method !== 'GET' ? [{ name: 'Idempotency-Key', in: 'header', required: !!r.opts.idem, schema: { type: 'string' } }] : [])],
        ...(r.opts.raw ? { requestBody: { content: { 'application/octet-stream': { schema: { type: 'string', format: 'binary' } } } } } : r.opts.body ? { requestBody: { required: true, content: { 'application/json': { schema: schema(r.opts.body) } } } } : {}),
        responses: { 200: { description: 'Success' }, ...Object.fromEntries([[401, 'Signed out or locked'], [403, 'Not allowed'], [409, 'Conflicts with the current state, or a reused key'], [422, 'Invalid fields'], [429, 'Too many attempts'], [503, 'The writer is unavailable; nothing was changed']].map(([k, d]) => [k, { description: d, content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } }])) },
      };
    }
    return { openapi: '3.1.0', info: { title: 'Retail POS API', version: '1.0.0', description: 'Money is an integer number of minor units. Quantities are integers scaled by the unit. Errors carry a stable `code`.' }, components: { securitySchemes: { session: { type: 'apiKey', in: 'cookie', name: COOKIE } }, schemas: { Error: { type: 'object', required: ['code', 'message'], properties: { code: { type: 'string' }, message: { type: 'string' }, requestId: { type: 'string' }, fields: { type: 'array', items: { type: 'object', properties: { path: { type: 'string' }, message: { type: 'string' } } } }, details: {} } } } }, security: [{ session: [] }], paths };
  }
}
/** Which kinds of changes an account may hear about. */
export const mayHear = (u: UserRec, topic: string) => can(u.role, 'reports') || ['products', 'variants', 'balances', 'holds', 'shifts', 'settings', 'categories', 'promotions', 'customers', 'receivables', 'link'].includes(topic);
export async function lockSession(app: App, u: UserRec, s: SessionRec) { await app.mutate({ op: 'auth.lock', actor: actorOf(u), requestId: '' }, (tx) => { const cur = tx.get('sessions', s.id); if (cur && !cur.locked) { tx.put('sessions', { ...cur, locked: true }); tx.audit('auth.lock', u.id, u.username); } }); }

const MAX_UPLOAD = 25 * 1024 * 1024;
export async function buildServer(app: App, auth: Auth): Promise<{ fastify: FastifyInstance; router: Router }> {
  const f = Fastify({ logger: false, trustProxy: app.cfg.trustProxy, bodyLimit: 6 * 1024 * 1024, genReqId: () => randomUUID(), requestTimeout: 120_000, routerOptions: { maxParamLength: 300 } });
  await f.register(cookie);
  await f.register(helmet, {
    contentSecurityPolicy: { useDefaults: false, directives: { defaultSrc: ["'none'"], scriptSrc: ["'self'"], styleSrc: ["'self'"], styleSrcAttr: ["'unsafe-inline'"], imgSrc: ["'self'", 'data:', 'blob:'], fontSrc: ["'self'"], connectSrc: ["'self'"], manifestSrc: ["'self'"], formAction: ["'self'"], frameAncestors: ["'none'"], baseUri: ["'none'"], ...(app.cfg.secureCookies ? { upgradeInsecureRequests: [] } : {}) } },
    hsts: app.cfg.secureCookies ? { maxAge: 15552000 } : false, crossOriginEmbedderPolicy: false,
  });
  f.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: MAX_UPLOAD }, (_r, b, done) => done(null, b));
  // Read an oversized upload to its end (within reason) before refusing it. Closing early would show the browser a broken connection instead of the reason.
  f.addHook('onRequest', async (req) => {
    const size = Number(req.headers['content-length'] ?? 0); if (size <= MAX_UPLOAD || size > 8 * MAX_UPLOAD) return;
    await new Promise<void>((done) => { req.raw.once('end', done).once('close', done).once('error', () => done()).resume(); }); throw new AppError(413, 'TOO_LARGE', 'That file is too large. The limit is 25 MB.');
  });
  // The Windows program listens to this PC alone. A web page that makes its own name point here still sends that name, so only the real ones are accepted.
  if (app.cfg.desktop) f.addHook('onRequest', async (req) => { if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host ?? '')) throw new AppError(403, 'ORIGIN', 'This address is only for the program on this PC.'); });
  f.addHook('onRequest', async (req) => {
    if (['GET', 'HEAD'].includes(req.method)) return; const o = req.headers.origin;
    if (o && !(app.cfg.publicOrigins.includes(o) || o === `${req.protocol}://${req.host}` || (!app.cfg.publicOrigins.length && o.replace(/^https?:\/\//, '') === req.host))) throw new AppError(403, 'ORIGIN', 'Requests from another site are not accepted.');
  });
  f.addHook('onResponse', async (req, reply) => { if (req.url.startsWith('/api/') && !req.url.endsWith('/events')) app.log('info', 'request', { id: req.id, method: req.method, route: req.routeOptions.url ?? 'unmatched', status: reply.statusCode, ms: Math.round(reply.elapsedTime) }); });
  f.setErrorHandler((e: Error & { statusCode?: number; code?: string }, req, reply) => {
    if (e instanceof AppError) return reply.status(e.status).header('cache-control', 'no-store').send({ code: e.code, message: e.message, requestId: req.id, ...(e.fields ? { fields: e.fields } : {}), ...(e.details !== undefined ? { details: e.details } : {}) });
    if (e instanceof DatabaseError || e instanceof StorageError) { app.log('error', 'The database did not do what was asked', { id: req.id, message: e.message }); return reply.status(503).header('cache-control', 'no-store').send({ code: 'DATABASE', message: `${e.message} Try again in a moment.`, requestId: req.id }); }
    const s = e.statusCode ?? 500; if (s === 413) return reply.status(413).send({ code: 'TOO_LARGE', message: 'That file is too large. The limit is 25 MB.', requestId: req.id }); if (s >= 400 && s < 500) return reply.status(s).send({ code: 'BAD_REQUEST', message: 'The request could not be read.', requestId: req.id });
    app.log('error', 'Unhandled error', { id: req.id, message: e.message, stack: e.stack }); return reply.status(500).send({ code: 'INTERNAL', message: 'Something went wrong on the server. Nothing was changed.', requestId: req.id });
  });
  const router = new Router(f, app, auth);
  f.get('/health/live', async () => ({ status: 'ok' }));
  f.get('/health/ready', async (_r, reply) => {
    await app.fresh().catch(() => undefined); const code = app.incident?.code; const incident = app.incident ? { incident: app.incident.message } : {}; if (code) return reply.status(503).send({ status: { TEMPORARY_DISK: 'temporary-disk', PREVIEW_SITE: 'preview-site', DATABASE: 'database-down' }[code], ...incident });
    const free = app.journal.freeBytes(); const freeMb = free === null ? null : Math.round(free / 1048576); const full = freeMb !== null && freeMb <= 5; const ok = app.ready && !app.journal.halted && !app.closing && !full;
    return reply.status(ok ? 200 : 503).send({ status: ok ? 'ready' : app.incident ? 'recovery-incident' : app.journal.halted ? 'writer-halted' : full ? 'disk-full' : 'not-ready', sequence: app.state.seq, freeMb, lowDisk: freeMb !== null && freeMb < app.cfg.minFreeMb, ...incident });
  });
  if (fs.existsSync(app.cfg.webDir)) await f.register(fastifyStatic, { root: app.cfg.webDir, wildcard: false, index: false, setHeaders: (r, p) => { r.header('cache-control', p.includes('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache'); } });
  f.setNotFoundHandler((req, reply) => { if (req.url.startsWith('/api/') || req.method !== 'GET' || !fs.existsSync(`${app.cfg.webDir}/index.html`)) return reply.status(404).send({ code: 'NOT_FOUND', message: 'That address does not exist.' }); return reply.header('cache-control', 'no-cache').type('text/html').send(fs.readFileSync(`${app.cfg.webDir}/index.html`)); });
  return { fastify: f, router };
}
