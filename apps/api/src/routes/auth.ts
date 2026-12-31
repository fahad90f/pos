import { z } from 'zod';
import { AppError, ROLE_PERMISSIONS, can, cleanText, conflict, invalid, normKey, type Me, type PublicConfig, type ShiftBrief, type ShiftRec, type UserRec } from '@pos/contracts';
import { SYSTEM, activeTax, creditRules, elsewhere, newId, stamp, type State } from '@pos/domain';
import { actorOf, checkPasswordStrength, hashSecret, newTotpSecret, registersFor, totpStep, type SessionRec } from '../auth.ts';
import { digestOf, type App } from '../app.ts';
import { COOKIE, lockSession, type Ctx, type Router } from '../http.ts';
import { Stash } from '../services/jobs.ts';
import { showSetupCode } from '../setup-code.ts';
import { randomBytes } from 'node:crypto';

export const shiftBrief = (s: ShiftRec): ShiftBrief => ({ id: s.id, number: s.number, status: s.status, operatorId: s.operatorId, operatorName: s.operatorName, openedAt: s.createdAt, openingMinor: s.openingMinor, registerId: s.registerId, registerName: s.registerName });
export function publicConfig(s: State): PublicConfig { const x = s.settings!; return { store: x.store, storeCode: x.storeCode, currency: x.currency, timeZone: x.timeZone, receipt: x.receipt, discounts: x.discounts, returns: x.returns, shift: x.shift, scanner: x.scanner, shortcuts: x.shortcuts, units: x.units, priceLists: x.priceLists, expenseCategories: x.expenseCategories, credit: creditRules(s), idleLockMinutes: x.security.idleLockMinutes }; }
/** Data that disappears when the host stops the server. */
const isTrial = (app: App) => app.cfg.temporaryDisk && !app.db;
export function meOf(app: App, u: UserRec, s: SessionRec, recentAuth: boolean): Me {
  const st = app.state; const reg = s.registerId ? st.get('registers', s.registerId) : null; const shiftId = reg ? st.openShiftByRegister.get(reg.id) : undefined;
  return {
    user: { id: u.id, username: u.username, name: u.name, role: u.role, prefs: u.prefs, mfa: !!u.mfa, hasPin: !!u.pinHash, registerIds: u.registerIds, locationIds: u.locationIds }, permissions: [...ROLE_PERMISSIONS[u.role]], csrf: s.csrf, locked: s.locked,
    register: reg ? { id: reg.id, name: reg.name, locationId: reg.locationId, locationName: st.get('locations', reg.locationId)!.name } : null, shift: shiftId ? shiftBrief(st.get('shifts', shiftId)!) : null, recentAuth, config: publicConfig(st), temporary: isTrial(app), store: app.journal.kind, desktop: app.cfg.desktop, linked: !!st.get('link', 'link'), sequence: st.seq,
    pendingTax: !activeTax(st, stamp(new Date(), st.settings!.timeZone).businessDate),
  };
}
const Password = z.string().min(1).max(200);
export function authRoutes(r: Router) {
  const setCookie = (c: Ctx, token: string | null) => c.reply.setCookie(COOKIE, token ?? '', { path: '/', httpOnly: true, sameSite: 'strict', secure: c.app.cfg.secureCookies, ...(token ? { maxAge: c.state.settings!.security.sessionHours * 3600 } : { maxAge: 0 }) });
  const me = (c: Ctx<unknown, unknown>, s = c.session) => { const session = c.state.get('sessions', s.id)!; return meOf(c.app, c.state.get('users', session.userId)!, session, c.auth.isRecent(s.id)); };

  r.get('/setup/status', { summary: 'Whether the first admin still has to be created', public: true }, async (c) => { if (c.app.db) await showSetupCode(c.auth); return { desktop: c.app.cfg.desktop, needsSetup: c.auth.needsSetup, storeName: c.auth.needsSetup ? '' : c.state.settings!.store.name, temporary: isTrial(c.app), store: c.app.journal.kind }; });
  r.post('/setup', {
    summary: 'Create the first admin with the one-use installation code', public: true,
    body: z.object({ code: z.string().max(100).default(''), name: z.string().min(1).max(80), username: z.string().min(3).max(60), password: Password, storeName: z.string().min(1).max(120), address: z.string().max(300).default(''), phone: z.string().max(60).default(''), timeZone: z.string().default('Asia/Karachi'), currency: z.string().length(3).default('PKR'), tax: z.discriminatedUnion('mode', [z.object({ mode: z.literal('LATER') }), z.object({ mode: z.literal('NONE') }), z.object({ mode: z.enum(['EXCLUSIVE', 'INCLUSIVE']), name: z.string().min(1).max(80), rateBps: z.number().int().min(1).max(10000) })]) }),
  }, async (c) => {
    if (!c.auth.needsSetup) throw conflict('ALREADY_SET_UP', 'This store already has an admin. Sign in instead.');
    const guess = `setup:${c.req.ip}`; await c.auth.checkBackoff(guess);
    // The Windows program answers to this PC alone, and whoever sits at it when it is new is its owner. A site on the network needs the code from its log.
    if (!c.app.cfg.desktop && !(await c.auth.setupCodeOk(c.body.code))) { await c.auth.failed(guess); throw new AppError(403, 'SETUP_CODE', `That installation code is wrong or has expired. ${c.app.db ? 'Reload this page, then look for the newest code in the server log.' : 'Restart the server to get a new one.'}`); }
    checkPasswordStrength(c.body.password, c.body.username); checkZone(c.body.timeZone); const passwordHash = await hashSecret(c.body.password);
    const id = await c.app.mutate({ op: 'setup', actor: SYSTEM, requestId: c.req.id }, (tx) => {
      if (!c.auth.needsSetup) throw conflict('ALREADY_SET_UP', 'This store already has an admin.');
      const u = tx.put('users', { id: newId('usr'), username: cleanText(c.body.username), usernameNorm: normKey(c.body.username), name: cleanText(c.body.name), role: 'ADMIN', passwordHash, pinHash: null, active: true, registerIds: ['reg_01'], locationIds: ['MAIN'], mfa: null, prefs: {}, ...tx.fresh() });
      const st = tx.get('settings', 'settings')!; const t = c.body.tax; const from = tx.stamp.businessDate;
      tx.update('settings', st, { timeZone: c.body.timeZone, currency: c.body.currency === st.currency.code ? st.currency : { code: c.body.currency.toUpperCase(), decimals: decimalsOf(c.body.currency), symbol: c.body.currency.toUpperCase() }, store: { ...st.store, name: c.body.storeName, address: c.body.address, phone: c.body.phone }, tax: t.mode === 'LATER' ? st.tax : { configured: true, versions: [t.mode === 'NONE' ? { id: newId('tax'), name: 'No tax', mode: 'NONE', rateBps: 0, effectiveFrom: from } : { id: newId('tax'), name: t.name, mode: t.mode, rateBps: t.rateBps, effectiveFrom: from }] } });
      tx.audit('setup.admin', u.id, u.username); return u.id;
    });
    c.auth.setupSecret = null; const { token, session } = await c.auth.createSession(c.state.get('users', id.result)!, null); setCookie(c, token); return meOf(c.app, c.state.get('users', id.result)!, session, true);
  });
  r.post('/auth/login', { summary: 'Sign in', public: true, body: z.object({ username: z.string().min(1).max(60), password: Password, code: z.string().max(30).optional() }) }, async (c) => {
    const u = await c.auth.verifyUser(c.body.username, c.body.password, c.body.code, c.req.ip); const { token, session } = await c.auth.createSession(u, c.session?.id ?? null); setCookie(c, token); return meOf(c.app, u, session, true);
  });
  r.get('/auth/me', { summary: 'The signed-in account, register and shift', whileLocked: true }, (c) => me(c));
  r.post('/auth/lock', { summary: 'Lock this till', whileLocked: true }, async (c) => { await lockSession(c.app, c.user, c.session); return me(c); });
  r.post('/auth/unlock', { summary: 'Unlock with a password or quick PIN', whileLocked: true, body: z.object({ secret: z.string().min(1).max(200), kind: z.enum(['password', 'pin']) }) }, async (c) => {
    await c.auth.unlock(c.session, c.user, c.body.secret, c.body.kind); await c.app.mutate({ op: 'auth.unlock', actor: c.actor, requestId: c.req.id }, (tx) => { tx.put('sessions', { ...tx.must('sessions', c.session.id, 'Session'), locked: false }); tx.audit('auth.unlock', c.user.id, c.user.username, { with: c.body.kind }); }); return me(c);
  });
  r.post('/auth/logout', { summary: 'Sign out', whileLocked: true }, async (c) => { await c.app.mutate({ op: 'auth.logout', actor: c.actor, requestId: c.req.id }, (tx) => { tx.del('sessions', c.session.id); tx.audit('auth.logout', c.user.id, c.user.username); }); setCookie(c, null); c.reply.header('clear-site-data', '"cache"'); return { ok: true }; });
  r.post('/auth/reauth', { summary: 'Confirm the password before a sensitive action', body: z.object({ password: Password }) }, async (c) => { await c.auth.unlock(c.session, c.user, c.body.password, 'password'); return me(c); });
  r.post('/auth/password', { summary: 'Change your own password', body: z.object({ current: Password, password: Password }) }, async (c) => {
    await c.auth.unlock(c.session, c.user, c.body.current, 'password'); checkPasswordStrength(c.body.password, c.user.username); const passwordHash = await hashSecret(c.body.password);
    await c.write((tx) => { tx.update('users', tx.must('users', c.user.id, 'Account'), { passwordHash }); for (const s of tx.state.sessionsByUser.get(c.user.id) ?? []) if (s !== c.session.id) tx.del('sessions', s); tx.audit('auth.password', c.user.id, c.user.username); return { ok: true }; }); return me(c);
  });
  r.post('/auth/pin', { summary: 'Set or remove the quick unlock PIN', recent: true, body: z.object({ pin: z.string().regex(/^\d{4,8}$/, 'Use 4 to 8 digits.').nullable() }) }, async (c) => { if (c.body.pin && new Set(c.body.pin).size < 2) throw invalid('pin', 'Use more than one digit.'); const pinHash = c.body.pin ? await hashSecret(c.body.pin) : null; await c.app.mutate({ op: 'auth.pin', actor: c.actor, requestId: c.req.id }, (tx) => { tx.update('users', tx.must('users', c.user.id, 'Account'), { pinHash }); tx.audit('auth.pin', c.user.id, c.user.username, { set: !!pinHash }); }); return me(c); });
  const pendingMfa = new Stash<string>(r.app, 'mfa', 15);
  r.post('/auth/mfa/start', { summary: 'Begin two-step sign-in setup', recent: true }, async (c) => { const secret = newTotpSecret(); await pendingMfa.put(c.user.id, secret, c.user.id); return { secret, uri: `otpauth://totp/${encodeURIComponent(`${c.state.settings!.store.name}:${c.user.username}`)}?secret=${secret}&issuer=${encodeURIComponent(c.state.settings!.store.name)}` }; });
  r.post('/auth/mfa/confirm', { summary: 'Finish two-step setup and get recovery codes', recent: true, body: z.object({ code: z.string().regex(/^\d{6}$/) }) }, async (c) => {
    const secret = await pendingMfa.peek(c.user.id, c.user.id, { latest: true }); const step = secret ? totpStep(secret, c.body.code, 0) : null; if (!secret || step === null) throw invalid('code', 'That code does not match. Check the phone clock and try again.');
    const recovery = Array.from({ length: 8 }, () => randomBytes(5).toString('hex').toUpperCase()); await c.app.mutate({ op: 'auth.mfa', actor: c.actor, requestId: c.req.id }, (tx) => { tx.update('users', tx.must('users', c.user.id, 'Account'), { mfa: { secret, lastStep: step, recovery: recovery.map((x) => digestOf(x)) } }); tx.audit('auth.mfa_on', c.user.id, c.user.username); }); await pendingMfa.drop(c.user.id); return { recovery: recovery.map((x) => `${x.slice(0, 5)}-${x.slice(5)}`) };
  });
  r.post('/auth/mfa/disable', { summary: 'Turn off two-step sign-in', recent: true }, async (c) => { await c.write((tx) => { tx.update('users', tx.must('users', c.user.id, 'Account'), { mfa: null }); tx.audit('auth.mfa_off', c.user.id, c.user.username); return { ok: true }; }); return me(c); });
  r.post('/auth/prefs', { summary: 'Save personal display preferences and filter presets', body: z.object({ key: z.string().regex(/^[\w.-]{1,60}$/), value: z.unknown() }) }, async (c) => { if (JSON.stringify(c.body.value ?? null).length > 20_000) throw invalid('value', 'Too much to save.'); await c.app.mutate({ op: 'prefs', actor: c.actor, requestId: c.req.id }, (tx) => { const u = tx.must('users', c.user.id, 'Account'); tx.put('users', { ...u, prefs: { ...u.prefs, [c.body.key]: c.body.value ?? null } }); }); return { ok: true }; });
  r.get('/registers/available', { summary: 'Registers this account may use' }, (c) => registersFor(c.state, c.user, c.can('shift.any')).map((id) => { const x = c.state.get('registers', id)!; const sh = c.state.openShiftByRegister.get(x.id); const other = [...c.state.all('sessions')].find((s) => s.registerId === x.id && s.id !== c.session.id && !s.revokedAt && s.expiresAt > new Date().toISOString()); return { id: x.id, name: x.name, code: x.code, location: c.state.get('locations', x.locationId)!.name, shift: sh ? shiftBrief(c.state.get('shifts', sh)!) : null, inUseBy: other ? c.state.get('users', other.userId)!.name : null }; }));
  r.post('/auth/register', { summary: 'Work on a register from this browser', body: z.object({ registerId: z.string().nullable(), takeOver: z.boolean().default(false) }) }, async (c) => {
    const id = c.body.registerId; if (id) { const x = c.state.get('registers', id); if (!x?.active) throw new AppError(404, 'NOT_FOUND', 'Register was not found.'); const away = elsewhere(c.state, id); if (away) throw conflict('USED_ELSEWHERE', away); if (!registersFor(c.state, c.user, can(c.user.role, 'shift.any')).includes(id)) throw new AppError(403, 'FORBIDDEN', 'You are not assigned to that register.'); }
    await c.app.mutate({ op: 'auth.register', actor: actorOf(c.user), requestId: c.req.id }, (tx) => {
      if (id) for (const s of tx.state.all('sessions')) if (s.registerId === id && s.id !== c.session.id && !s.revokedAt && s.expiresAt > tx.stamp.at) { if (!c.body.takeOver) throw conflict('REGISTER_IN_USE', `${tx.get('users', s.userId)!.name} is signed in on this register in another browser.`); tx.put('sessions', { ...s, registerId: null }); }
      tx.put('sessions', { ...tx.must('sessions', c.session.id, 'Session'), registerId: id }); tx.audit('register.select', id ?? '', id ? tx.get('registers', id)!.name : 'none', { takeOver: c.body.takeOver });
    }); return me(c);
  });
  r.post('/approvals', { summary: 'Admin approval for one exact action', body: z.object({ username: z.string().min(1).max(60), password: Password, code: z.string().max(30).optional(), action: z.enum(['DISCOUNT', 'PRICE_OVERRIDE', 'RETURN', 'SHIFT_VARIANCE', 'HANDOVER', 'CREDIT_LIMIT']), subject: z.string().min(1).max(300), reason: z.string().trim().min(3, 'Give a reason.').max(300) }) }, async (c) => { const a = await c.auth.approve(c.user, c.body, c.req.ip); return { id: a.id, action: a.action, approverName: a.approverName, expiresAt: new Date(a.expiresAt).toISOString() }; });
}
export const checkZone = (z: string) => { try { new Intl.DateTimeFormat('en', { timeZone: z }); } catch { throw invalid('timeZone', 'That time zone is not recognised.'); } };
export const decimalsOf = (code: string) => { try { return new Intl.NumberFormat('en', { style: 'currency', currency: code }).resolvedOptions().maximumFractionDigits ?? 2; } catch { throw invalid('currency', 'That currency code is not recognised.'); } };
