import { hash, verify } from '@node-rs/argon2';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { AppError, can, conflict, normKey, type ApprovalUseRec, type Permission, type Rec, type UserRec } from '@pos/contracts';
import { elsewhere, newId, type Actor, type State, type Tx } from '@pos/domain';
import { digestOf, type App } from './app.ts';

// OWASP baseline for Argon2id: 19 MiB, 2 passes, 1 lane.
const ARGON = { algorithm: 2, memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;
export const hashSecret = (s: string) => hash(s, ARGON);
const DUMMY = hashSecret(randomBytes(16).toString('hex'));
export function checkPasswordStrength(pw: string, username: string) {
  const weak = pw.length < 10 ? 'Use at least 10 characters.' : pw.length > 200 ? 'Use at most 200 characters.' : new Set(pw).size < 5 ? 'Use a less repetitive password.' : normKey(pw).includes(normKey(username)) && username.length > 2 ? 'Do not include the username.'
    : /^(password|qwerty|letmein|welcome|admin|pakistan|123456)/i.test(pw) ? 'That password is too easy to guess.' : null;
  if (weak) throw new AppError(422, 'WEAK_PASSWORD', weak, { fields: [{ path: 'password', message: weak }] });
}

/* ---------- TOTP (RFC 6238) ---------- */
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const newTotpSecret = () => [...randomBytes(32)].map((b) => B32[b & 31]).join('');
const b32 = (s: string) => { let bits = ''; for (const c of s) bits += B32.indexOf(c).toString(2).padStart(5, '0'); return Buffer.from(bits.match(/.{8}/g)!.map((x) => parseInt(x, 2))); };
export function totp(secret: string, step: number) { const m = Buffer.alloc(8); m.writeBigUInt64BE(BigInt(step)); const h = createHmac('sha1', b32(secret)).update(m).digest(); const o = h[19]! & 15; return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0'); }
/** The matching time step, or null. A step can be used once. */
export function totpStep(secret: string, code: string, last: number): number | null { const now = Math.floor(Date.now() / 30_000); for (const s of [now, now - 1, now + 1]) if (s > last && timingSafeEqual(Buffer.from(totp(secret, s)), Buffer.from(code.padStart(6, '0').slice(0, 6)))) return s; return null; }

export type SessionRec = Rec<'sessions'>;
export interface Approval extends ApprovalUseRec { subject: string; requesterId: string; expiresAt: number }

export class Auth {
  private fails = new Map<string, { n: number; until: number }>(); readonly seen = new Map<string, number>(); private recent = new Map<string, number>(); private noted = new Map<string, number>(); private asked = 0; readonly approvals = new Map<string, Approval>(); private started = Date.now(); readonly app: App;
  setupSecret: { hash: string; until: number } | null = null;
  constructor(app: App) {
    this.app = app; if (!app.db) return;
    // Whoever worked on another copy of the server must not find the till locked here. Each look at the database brings that along.
    app.db.along = { ask: () => ['SELECT id, seen, recent, at FROM pos_seen WHERE at > ?', this.asked], got: ({ rows }) => { for (const [id, seen, recent, at] of rows as [string, number, number, number][]) { this.seen.set(id, Math.max(seen, this.seen.get(id) ?? 0)); this.recent.set(id, Math.max(recent, this.recent.get(id) ?? 0)); this.asked = Math.max(this.asked, at - 5000); } } };
  }
  /** Tell the other copies of the server. A few times per idle period is enough for a till in use. */
  private async note(id: string, now = false) {
    const { db, state } = this.app; if (!db) return; const at = Date.now(); const every = Math.min(60_000, (state.settings!.security.idleLockMinutes * 60_000) / 4); if (!now && at - (this.noted.get(id) ?? 0) < every) return; this.noted.set(id, at);
    await db.sql(['INSERT INTO pos_seen (id, seen, recent, at) VALUES (?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET seen = max(seen, excluded.seen), recent = max(recent, excluded.recent), at = max(at, excluded.at)', id, this.seen.get(id) ?? at, this.recent.get(id) ?? 0, at]).catch(() => { this.noted.delete(id); });
  }
  get needsSetup() { return ![...this.app.state.all('users')].some((u) => u.role === 'ADMIN' && u.active); }

  /** Wrong guesses are counted per name and per address. With a shared database the count is kept there, as digests, so another copy of the server or a restart does not start it again. */
  async checkBackoff(...keys: string[]) {
    const { db } = this.app; if (db) for (const [k, n, until] of (await db.sql([`SELECT k, n, until FROM pos_attempts WHERE k IN (${keys.map(() => '?').join(', ')})`, ...keys.map(digestOf)]))[0]!.rows) this.fails.set(keys.find((x) => digestOf(x) === k)!, { n: Number(n), until: Number(until) });
    for (const k of keys) { const f = this.fails.get(k); if (f && f.until > Date.now()) throw new AppError(429, 'TOO_MANY_ATTEMPTS', `Too many attempts. Wait ${Math.ceil((f.until - Date.now()) / 1000)} seconds.`); }
  }
  async failed(...keys: string[]) {
    const { db } = this.app; const wait = (n: number) => (n >= 5 ? Math.min(15 * 60_000, 15_000 * 2 ** (n - 5)) : 0);
    for (const k of keys) { const f = this.fails.get(k) ?? { n: 0, until: 0 }; f.n++; f.until = Date.now() + wait(f.n); this.fails.set(k, f); } if (this.fails.size > 10_000) this.fails.clear();
    if (db) await db.sql(...keys.map((k) => ['INSERT INTO pos_attempts (k, n, until) VALUES (?, 1, ?) ON CONFLICT (k) DO UPDATE SET n = n + 1, until = excluded.until + CASE WHEN n < 4 THEN 0 ELSE min(900000, 15000 * (1 << min(n - 4, 10))) END', digestOf(k), Date.now()] as const));
  }
  private async passed(...keys: string[]) { const some = keys.filter((k) => this.fails.delete(k)).length > 0; if (some && this.app.db) await this.app.db.sql([`DELETE FROM pos_attempts WHERE k IN (${keys.map(() => '?').join(', ')})`, ...keys.map(digestOf)]); }

  /** Check a username and password (and second factor) without revealing which part was wrong. */
  async verifyUser(username: string, password: string, code: string | undefined, ip: string): Promise<UserRec> {
    const norm = normKey(username); const keys = [`u:${norm}`, `ip:${ip}`]; await this.checkBackoff(...keys);
    const u = this.app.state.get('users', this.app.state.userByName.get(norm) ?? ''); const ok = await verify(u?.passwordHash ?? (await DUMMY), password).catch(() => false);
    if (!u || !ok || !u.active) { await this.failed(...keys); await this.app.mutate({ op: 'auth.failed', actor: { id: 'anonymous', name: 'Not signed in', role: 'CASHIER' }, requestId: '' }, (tx) => { tx.audit('auth.login', u?.id ?? '', u ? u.username : 'unknown user', {}, 'DENIED'); }); throw new AppError(401, 'BAD_LOGIN', 'The username or password is not correct.'); }
    if (u.mfa) {
      if (!code) throw new AppError(401, 'MFA_REQUIRED', 'Enter the 6-digit code from your authenticator app.');
      const step = /^\d{6}$/.test(code) ? totpStep(u.mfa.secret, code, u.mfa.lastStep) : null; const rec = step === null ? u.mfa.recovery.find((h) => h === digestOf(normKey(code).replace(/-/g, ''))) : undefined;
      if (step === null && !rec) { await this.failed(...keys); throw new AppError(401, 'BAD_CODE', 'That code is not correct or was already used.'); }
      await this.app.mutate({ op: 'auth.mfa', actor: actorOf(u), requestId: '' }, (tx) => {
        const c = tx.must('users', u.id, 'Account'); if (!c.mfa) return;
        // Another copy of the server may have accepted the same code a moment ago.
        if (step !== null ? step <= c.mfa.lastStep : !c.mfa.recovery.includes(rec!)) throw new AppError(401, 'BAD_CODE', 'That code is not correct or was already used.');
        tx.update('users', c, { mfa: { ...c.mfa, lastStep: step ?? c.mfa.lastStep, recovery: c.mfa.recovery.filter((h) => h !== rec) } }); });
    }
    await this.passed(...keys); return this.app.state.get('users', u.id)!;
  }
  async createSession(u: UserRec, replaces: string | null): Promise<{ token: string; session: SessionRec }> {
    const token = randomBytes(32).toString('base64url'); const id = digestOf(token); const hours = this.app.state.settings!.security.sessionHours;
    await this.app.mutate({ op: 'auth.login', actor: actorOf(u), requestId: '' }, (tx) => {
      if (replaces) { const old = tx.get('sessions', replaces); if (old) tx.del('sessions', replaces); }
      for (const s of tx.state.all('sessions')) if (s.expiresAt < tx.stamp.at || s.revokedAt) tx.del('sessions', s.id);
      // The Windows program has one window. Whoever signed in before and never signed out is not working on this register any more.
      if (this.app.cfg.desktop) for (const s of tx.state.all('sessions')) if (s.registerId && s.id !== replaces && tx.get('sessions', s.id)) tx.put('sessions', { ...s, registerId: null });
      const used = this.app.cfg.desktop ? new Set() : new Set([...tx.state.all('sessions')].filter((s) => s.id !== replaces && !s.revokedAt && s.expiresAt > tx.stamp.at).map((s) => s.registerId)); const regs = registersFor(tx.state, u);
      const mine = regs.find((r) => { const sh = tx.state.openShiftByRegister.get(r); return sh && tx.get('shifts', sh)!.operatorId === u.id; });
      tx.put('sessions', { id, userId: u.id, createdAt: tx.stamp.at, expiresAt: new Date(tx.now.getTime() + hours * 3_600_000).toISOString(), csrf: randomBytes(24).toString('base64url'), locked: false, revokedAt: null, registerId: mine && !used.has(mine) ? mine : regs.length === 1 && !used.has(regs[0]!) ? regs[0]! : null });
      tx.audit('auth.login', u.id, u.username);
    });
    this.seen.set(id, Date.now()); this.recent.set(id, Date.now()); await this.note(id, true); return { token, session: this.app.state.get('sessions', id)! };
  }
  /** Resolve a cookie to a live session. Disabled users and revoked or expired sessions stop working on their next request. */
  resolve(token: string | undefined): { session: SessionRec; user: UserRec } | null {
    if (!token) return null; const session = this.app.state.get('sessions', digestOf(token)); if (!session || session.revokedAt || session.expiresAt <= new Date().toISOString()) return null;
    const user = this.app.state.get('users', session.userId); return user?.active ? { session, user } : null;
  }
  isIdle(s: SessionRec) { return Date.now() - (this.seen.get(s.id) ?? (this.app.db ? Date.parse(s.createdAt) : this.started)) > this.app.state.settings!.security.idleLockMinutes * 60_000; }
  touch(id: string) { this.seen.set(id, Date.now()); return this.note(id); }
  isRecent(id: string) { return Date.now() - (this.recent.get(id) ?? 0) < 10 * 60_000; }
  async unlock(s: SessionRec, u: UserRec, secret: string, kind: 'password' | 'pin') {
    const k = `unlock:${s.id}`; await this.checkBackoff(k); if (kind === 'pin' && !u.pinHash) throw conflict('NO_PIN', 'No quick PIN is set. Use your password.');
    if (!(await verify(kind === 'pin' ? u.pinHash! : u.passwordHash, secret).catch(() => false))) { await this.failed(k); throw new AppError(401, 'BAD_LOGIN', kind === 'pin' ? 'That PIN is not correct.' : 'That password is not correct.'); }
    await this.passed(k); this.seen.set(s.id, Date.now()); if (kind === 'password') this.recent.set(s.id, Date.now()); await this.note(s.id, true);
  }

  /* ---------- Approvals ---------- */
  /** An admin signs one exact action with their own credentials. No session is created for them on this till. */
  async approve(requester: UserRec, i: { username: string; password: string; code?: string; action: string; subject: string; reason: string }, ip: string): Promise<Approval> {
    const u = await this.verifyUser(i.username, i.password, i.code, ip); const s = this.app.state;
    const outgoing = i.action === 'HANDOVER' && s.get('shifts', i.subject)?.operatorId === u.id;
    if (!can(u.role, 'approve') && !outgoing) { await this.app.mutate({ op: 'approval.denied', actor: actorOf(u), requestId: '' }, (tx) => { tx.audit('approval.denied', requester.id, i.action, { requester: requester.name }, 'DENIED'); }); throw new AppError(403, 'CANNOT_APPROVE', 'That account cannot approve this.'); }
    const a: Approval = { id: newId('apr'), action: i.action, subject: i.subject, reason: i.reason, approverId: u.id, approverName: u.name, requesterId: requester.id, expiresAt: Date.now() + 5 * 60_000 };
    for (const [k, v] of this.approvals) if (v.expiresAt < Date.now()) this.approvals.delete(k);
    this.approvals.set(a.id, a); await this.app.db?.putBlob('shared', `approval/${a.id}`, Buffer.from(JSON.stringify(a)), { owner: requester.id, expires: a.expiresAt }); await this.app.mutate({ op: 'approval.create', actor: actorOf(u), requestId: '' }, (tx) => { tx.audit('approval.create', a.id, i.action, { requester: requester.name, reason: i.reason }); }); return a;
  }
  /** Fetch approvals that were given through another copy of the server. Call before entering the writer. */
  async bring(ids: string[], requesterId: string) { const { db } = this.app; if (db) for (const id of ids) if (!this.approvals.has(id)) { const b = await db.blob('shared', `approval/${id}`, requesterId); if (b) this.approvals.set(id, JSON.parse(b.toString('utf8')) as Approval); } }
  /** Approvals that match this exact subject. Called inside the writer, which records their use, so each one counts once whichever server is asked. */
  collect(tx: Tx, ids: string[], requesterId: string, subject: string): ApprovalUseRec[] {
    return ids.map((id) => {
      const used = `approval:${id}`; const a = this.approvals.get(id); if (!a || a.expiresAt < Date.now() || a.requesterId !== requesterId || tx.get('idempotency', used)) throw new AppError(403, 'APPROVAL_EXPIRED', 'That approval has expired or was already used. Ask again.');
      if (a.subject !== subject) throw new AppError(403, 'APPROVAL_MISMATCH', 'Something changed after the approval was given. Ask again.');
      tx.put('idempotency', { id: used, digest: '', userId: requesterId, op: 'approval', at: tx.stamp.at, result: null });
      return { id: a.id, action: a.action, approverId: a.approverId, approverName: a.approverName, reason: a.reason };
    });
  }
  consume(ids: string[]) { for (const id of ids) this.approvals.delete(id); }

  /* ---------- First run ---------- */
  /** Whether this is a code that was printed by any copy of the server in the last hour, or the one the owner set. */
  async setupCodeOk(code: string): Promise<boolean> {
    const hash = digestOf(code.trim()); const own = this.app.cfg.setupCode; const s = this.setupSecret; if (own && own.length >= 16 && timingSafeEqual(Buffer.from(hash), Buffer.from(digestOf(own)))) return true;
    return (!!s && s.until > Date.now() && s.hash === hash) || !!(await this.app.db?.blob('shared', `setup/${hash}`));
  }
}
/** The registers someone may work on here. A linked PC has one of its own, open to everybody who can sign in there. Everywhere else it depends on the account. */
export function registersFor(s: State, u: UserRec, all = false): string[] {
  const l = s.get('link', 'link'); const ids = l ? [l.registerId] : all ? [...s.all('registers')].map((x) => x.id) : u.registerIds; return ids.filter((r) => s.get('registers', r)?.active && !elsewhere(s, r));
}
export const actorOf = (u: UserRec): Actor => ({ id: u.id, name: u.name, role: u.role });
export function requirePerm(u: UserRec, p: Permission) { if (!can(u.role, p)) throw new AppError(403, 'FORBIDDEN', 'You do not have permission to do this.'); }
