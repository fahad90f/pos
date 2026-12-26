import type { Me } from '@pos/contracts';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { ApiError, api, setPasswordPrompt } from '../lib/api.ts';
import { cash } from '../lib/format.ts';
import { useAction } from '../lib/query.ts';
import { useSession } from '../lib/session.tsx';
import { Field } from '../ui/fields.tsx';
import { Button, Dialog, ErrorNote } from '../ui/kit.tsx';

export interface ApprovalAsk { action: 'DISCOUNT' | 'PRICE_OVERRIDE' | 'RETURN' | 'SHIFT_VARIANCE' | 'HANDOVER' | 'CREDIT_LIMIT'; subject: string; what: ReactNode; amountMinor?: number; reason?: string }
const Ctx = createContext<(a: ApprovalAsk) => Promise<string | null>>(async () => null);
/** Asks an admin to sign in for one exact action. The cashier stays signed in throughout. */
export const useApproval = () => useContext(Ctx);

export function Prompts({ children }: { children: ReactNode }) {
  const [approval, setApproval] = useState<(ApprovalAsk & { done: (id: string | null) => void }) | null>(null);
  const [password, setPassword] = useState<((ok: boolean) => void) | null>(null);
  useEffect(() => setPasswordPrompt(() => new Promise((done) => setPassword(() => done))), []);
  const askApproval = useCallback((a: ApprovalAsk) => new Promise<string | null>((done) => setApproval({ ...a, done })), []);
  return (
    <Ctx.Provider value={askApproval}>
      {children}
      {approval && <ApprovalDialog ask={approval} done={(id) => { approval.done(id); setApproval(null); }} />}
      {password && <PasswordDialog done={(ok) => { password(ok); setPassword(null); }} />}
    </Ctx.Provider>
  );
}
function ApprovalDialog({ ask, done }: { ask: ApprovalAsk; done: (id: string | null) => void }) {
  const [f, setF] = useState({ username: '', password: '', code: '', reason: ask.reason ?? '' }); const [mfa, setMfa] = useState(false); const act = useAction();
  const go = async () => {
    const r = await act.run(async () => { try { return await api.post<{ id: string }>('/approvals', { username: f.username, password: f.password, ...(f.code ? { code: f.code } : {}), action: ask.action, subject: ask.subject, reason: f.reason }); } catch (e) { if (e instanceof ApiError && e.code === 'MFA_REQUIRED') setMfa(true); throw e; } });
    if (r) done(r.id);
  };
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <Dialog title="Admin approval" onClose={() => done(null)}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void go(); }}>
        <div className="rounded-lg bg-page p-3">{ask.what}{ask.amountMinor !== undefined && <strong className="block text-lg tab-nums">{cash(ask.amountMinor)}</strong>}</div>
        <Field label="Admin username">{(p) => <input {...p} className="input" data-autofocus autoComplete="off" value={f.username} onChange={set('username')} />}</Field>
        <Field label="Admin password">{(p) => <input {...p} className="input" type="password" autoComplete="off" value={f.password} onChange={set('password')} />}</Field>
        {mfa && <Field label="Sign-in code">{(p) => <input {...p} className="input" inputMode="numeric" autoComplete="off" value={f.code} onChange={set('code')} />}</Field>}
        <Field label="Reason" hint="Kept with the record. It covers this action only and works once.">{(p) => <input {...p} className="input" value={f.reason} onChange={set('reason')} />}</Field>
        <ErrorNote error={act.error} />
        <div className="flex gap-2"><Button type="submit" look="main" busy={act.busy} disabled={!f.username || !f.password}>Approve</Button><Button onClick={() => done(null)}>Cancel</Button></div>
      </form>
    </Dialog>
  );
}
function PasswordDialog({ done }: { done: (ok: boolean) => void }) {
  const [password, setP] = useState(''); const act = useAction(); const { setMe } = useSession();
  return (
    <Dialog title="Confirm your password" onClose={() => done(false)}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void act.run(async () => { setMe(await api.post<Me>('/auth/reauth', { password })); done(true); }); }}>
        <Field label="Password" hint="Sensitive changes ask for it again after ten minutes.">{(p) => <input {...p} className="input" data-autofocus type="password" autoComplete="current-password" value={password} onChange={(e) => setP(e.target.value)} />}</Field>
        <ErrorNote error={act.error} />
        <Button type="submit" look="main" busy={act.busy} disabled={!password}>Continue</Button>
      </form>
    </Dialog>
  );
}
