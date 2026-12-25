import { hash, verify } from '@node-rs/argon2';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { AppError, can, conflict, normKey, type ApprovalUseRec, type Permission, type Rec, type UserRec } from '@pos/contracts';
import { newId, type Actor } from '@pos/domain';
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
  private fails = new Map<string, { n: number; until: number }>(); readonly seen = new Map<string, number>(); private recent = new Map<string, number>(); readonly approvals = new Map<string, Approval>(); private started = Date.now(); readonly app: App;
  setupSecret: { hash: string; until: number } | null = null;
  constructor(app: App) { this.app = app; }
  get needsSetup() { return ![...this.app.state.all('users')].some((u) => u.role === 'ADMIN' && u.active); }

  private checkBackoff(k: string) { const f = this.fails.get(k); if (f && f.until > Date.now()) throw new AppError(429, 'TOO_MANY_ATTEMPTS', `Too many attempts. Wait ${Math.ceil((f.until - Date.now()) / 1000)} seconds.`); }
  private failed(k: string) { const f = this.fails.get(k) ?? { n: 0, until: 0 }; f.n++; if (f.n >= 5) f.until = Date.now() + Math.min(15 * 60_000, 15_000 * 2 ** (f.n - 5)); this.fails.set(k, f); if (this.fails.size > 10_000) this.fails.clear(); }

  /** Check a username and password (and second factor) without revealing which part was wrong. */
  async verifyUser(username: string, password: string, code: string | undefined, ip: string): Promise<UserRec> {
    const norm = normKey(username); const keys = [`u:${norm}`, `ip:${ip}`]; keys.forEach((k) => this.checkBackoff(k));
    const u = this.app.state.get('users', this.app.state.userByName.get(norm) ?? ''); const ok = await verify(u?.passwordHash ?? (await DUMMY), password).catch(() => false);
    if (!u || !ok || !u.active) { keys.forEach((k) => this.failed(k)); await this.app.mutate({ op: 'auth.failed', actor: { id: 'anonymous', name: 'Not signed in', role: 'CASHIER' }, requestId: '' }, (tx) => { tx.audit('auth.login', u?.id ?? '', u ? u.username : 'unknown user', {}, 'DENIED'); }); throw new AppError(401, 'BAD_LOGIN', 'The username or password is not correct.'); }
    if (u.mfa) {
      if (!code) throw new AppError(401, 'MFA_REQUIRED', 'Enter the 6-digit code from your authenticator app.');
      const step = /^\d{6}$/.test(code) ? totpStep(u.mfa.secret, code, u.mfa.lastStep) : null; const rec = step === null ? u.mfa.recovery.find((h) => h === digestOf(normKey(code).replace(/-/g, ''))) : undefined;
      if (step === null && !rec) { keys.forEach((k) => this.failed(k)); throw new AppError(401, 'BAD_CODE', 'That code is not correct or was already used.'); }
      await this.app.mutate({ op: 'auth.mfa', actor: actorOf(u), requestId: '' }, (tx) => { const c = tx.must('users', u.id, 'Account'); if (!c.mfa) return; tx.update('users', c, { mfa: { ...c.mfa, lastStep: step ?? c.mfa.lastStep, recovery: c.mfa.recovery.filter((h) => h !== rec) } }); });
    }
    keys.forEach((k) => this.fails.delete(k)); return this.app.state.get('users', u.id)!;
  }
  async createSession(u: UserRec, replaces: string | null): Promise<{ token: string; session: SessionRec }> {
    const token = randomBytes(32).toString('base64url'); const id = digestOf(token); const hours = this.app.state.settings!.security.sessionHours;
    await this.app.mutate({ op: 'auth.login', actor: actorOf(u), requestId: '' }, (tx) => {
      if (replaces) { const old = tx.get('sessions', replaces); if (old) tx.del('sessions', replaces); }
      for (const s of tx.state.all('sessions')) if (s.expiresAt < tx.stamp.at || s.revokedAt) tx.del('sessions', s.id);
      const used = new Set([...tx.state.all('sessions')].filter((s) => s.id !== replaces && !s.revokedAt && s.expiresAt > tx.stamp.at).map((s) => s.registerId)); const regs = u.registerIds.filter((r) => tx.get('registers', r)?.active);
      const mine = regs.find((r) => { const sh = tx.state.openShiftByRegister.get(r); return sh && tx.get('shifts', sh)!.operatorId === u.id; });
      tx.put('sessions', { id, userId: u.id, createdAt: tx.stamp.at, expiresAt: new Date(tx.now.getTime() + hours * 3_600_000).toISOString(), csrf: randomBytes(24).toString('base64url'), locked: false, revokedAt: null, registerId: mine && !used.has(mine) ? mine : regs.length === 1 && !used.has(regs[0]!) ? regs[0]! : null });
      tx.audit('auth.login', u.id, u.username);
    });
    this.seen.set(id, Date.now()); this.recent.set(id, Date.now()); return { token, session: this.app.state.get('sessions', id)! };
  }
  /** Resolve a cookie to a live session. Disabled users and revoked or expired sessions stop working on their next request. */
  resolve(token: string | undefined): { session: SessionRec; user: UserRec } | null {
    if (!token) return null; const session = this.app.state.get('sessions', digestOf(token)); if (!session || session.revokedAt || session.expiresAt <= new Date().toISOString()) return null;
    const user = this.app.state.get('users', session.userId); return user?.active ? { session, user } : null;
  }
  isIdle(s: SessionRec) { return Date.now() - (this.seen.get(s.id) ?? this.started) > this.app.state.settings!.security.idleLockMinutes * 60_000; }
  touch(id: string) { this.seen.set(id, Date.now()); }
  markRecent(id: string) { this.recent.set(id, Date.now()); }
  isRecent(id: string) { return Date.now() - (this.recent.get(id) ?? 0) < 10 * 60_000; }
  async unlock(s: SessionRec, u: UserRec, secret: string, kind: 'password' | 'pin') {
    const k = `unlock:${s.id}`; this.checkBackoff(k); if (kind === 'pin' && !u.pinHash) throw conflict('NO_PIN', 'No quick PIN is set. Use your password.');
    if (!(await verify(kind === 'pin' ? u.pinHash! : u.passwordHash, secret).catch(() => false))) { this.failed(k); throw new AppError(401, 'BAD_LOGIN', kind === 'pin' ? 'That PIN is not correct.' : 'That password is not correct.'); }
    this.fails.delete(k); this.touch(s.id); if (kind === 'password') this.markRecent(s.id);
  }

  /* ---------- Approvals ---------- */
  /** An admin signs one exact action with their own credentials. No session is created for them on this till. */
  async approve(requester: UserRec, i: { username: string; password: string; code?: string; action: string; subject: string; reason: string }, ip: string): Promise<Approval> {
    const u = await this.verifyUser(i.username, i.password, i.code, ip); const s = this.app.state;
    const outgoing = i.action === 'HANDOVER' && s.get('shifts', i.subject)?.operatorId === u.id;
    if (!can(u.role, 'approve') && !outgoing) { await this.app.mutate({ op: 'approval.denied', actor: actorOf(u), requestId: '' }, (tx) => { tx.audit('approval.denied', requester.id, i.action, { requester: requester.name }, 'DENIED'); }); throw new AppError(403, 'CANNOT_APPROVE', 'That account cannot approve this.'); }
    const a: Approval = { id: newId('apr'), action: i.action, subject: i.subject, reason: i.reason, approverId: u.id, approverName: u.name, requesterId: requester.id, expiresAt: Date.now() + 5 * 60_000 };
    for (const [k, v] of this.approvals) if (v.expiresAt < Date.now()) this.approvals.delete(k);
    this.approvals.set(a.id, a); await this.app.mutate({ op: 'approval.create', actor: actorOf(u), requestId: '' }, (tx) => { tx.audit('approval.create', a.id, i.action, { requester: requester.name, reason: i.reason }); }); return a;
  }
  /** Approvals that match this exact subject. Called inside the writer; `consume` runs once the commit is durable. */
  collect(ids: string[], requesterId: string, subject: string): ApprovalUseRec[] {
    return ids.map((id) => {
      const a = this.approvals.get(id); if (!a || a.expiresAt < Date.now() || a.requesterId !== requesterId) throw new AppError(403, 'APPROVAL_EXPIRED', 'That approval has expired or was already used. Ask again.');
      if (a.subject !== subject) throw new AppError(403, 'APPROVAL_MISMATCH', 'Something changed after the approval was given. Ask again.');
      return { id: a.id, action: a.action, approverId: a.approverId, approverName: a.approverName, reason: a.reason };
    });
  }
  consume(ids: string[]) { for (const id of ids) this.approvals.delete(id); }
}
export const actorOf = (u: UserRec): Actor => ({ id: u.id, name: u.name, role: u.role });
export function requirePerm(u: UserRec, p: Permission) { if (!can(u.role, p)) throw new AppError(403, 'FORBIDDEN', 'You do not have permission to do this.'); }
