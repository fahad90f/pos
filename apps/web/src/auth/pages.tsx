import type { Me } from '@pos/contracts';
import { Lock, LogOut } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router';
import { z } from 'zod';
import { ApiError, api } from '../lib/api.ts';
import { client, useAction, useGet } from '../lib/query.ts';
import { useSession } from '../lib/session.tsx';
import { Amount, Field, Form, Pick, Text, Tick } from '../ui/fields.tsx';
import { Button, ErrorNote, Notice, Segments, Spinner, toast } from '../ui/kit.tsx';

const Bars = () => <span aria-hidden className="flex h-9 items-stretch gap-[3px]">{[2, 5, 2, 3, 6, 2, 4, 2, 5].map((w, i) => <span key={i} className="bg-ink" style={{ width: w }} />)}</span>;
function Sheet({ title, sub, children, wide }: { title: string; sub?: ReactNode; children: ReactNode; wide?: boolean }) {
  return <main className="grid min-h-dvh place-items-center p-4"><div className={`w-full ${wide ? 'max-w-2xl' : 'max-w-md'}`}><div className="mb-5"><Bars /></div><div className="panel p-6 sm:p-7"><h1>{title}</h1>{sub && <p className="mt-1 text-soft">{sub}</p>}<div className="mt-5">{children}</div></div></div></main>;
}
export const TrialNotice = ({ className }: { className?: string }) => <Notice tone="warn" {...(className ? { className } : {})}><strong>Trial.</strong> This host does not keep files. Everything here is erased without warning, so do not enter real sales.</Notice>;
export function Incident({ error, retry }: { error: ApiError; retry: () => void }) {
  const d = error.details as { file?: string; fix?: string; message?: string } | undefined;
  if (error.code === 'TEMPORARY_DISK') return <Sheet title="This host cannot keep your sales" sub="The store was not opened, so nothing can be lost." wide><Notice tone="warn" title={d?.message ?? error.message}><p className="mt-1">{d?.fix}</p></Notice><Button className="mt-4" onClick={retry}>Check again</Button></Sheet>;
  if (error.code === 'PREVIEW_SITE') return <Sheet title="This is a preview site" sub="The shop's records are not opened here, so nothing you try can reach them." wide><Notice tone="warn" title={d?.message ?? error.message}><p className="mt-1">{d?.fix}</p></Notice><Button className="mt-4" onClick={retry}>Check again</Button></Sheet>;
  if (error.code === 'DATABASE') return <Sheet title="The database cannot be reached" sub="Sales wait until it answers. Nothing is lost." wide><Notice tone="bad" title={d?.message ?? error.message}>{d?.fix && <p className="mt-1">{d.fix}</p>}</Notice><Button className="mt-4" look="main" onClick={retry}>Try again</Button></Sheet>;
  if (error.code === 'RECOVERY_INCIDENT') return <Sheet title="The store is closed for safety" sub="Saved data did not pass its checks, so nothing can be sold or changed until it is repaired." wide><Notice tone="bad" title={d?.message ?? error.message}><p className="mt-1">{d?.fix}</p>{d?.file && <p className="code mt-1 break-all">{d.file}</p>}</Notice><p className="mt-4 text-soft">The damaged data was left as it is. The restore steps are in docs/OPERATIONS.md.</p><Button className="mt-4" onClick={retry}>Check again</Button></Sheet>;
  return <Sheet title="Cannot reach the store server" sub={error.message}><p>Check that this device is on the shop network and that the server is running.</p><Button className="mt-4" look="main" onClick={retry}>Try again</Button></Sheet>;
}
export function Landing() {
  const { me, state, error, reload } = useSession(); const s = useGet<{ needsSetup: boolean; storeName: string }>(state === 'ready' ? '/setup/status' : null);
  if (state === 'failed') return <Incident error={error!} retry={() => void reload()} />; if (state === 'loading' || (!s.data && !s.error)) return <Spinner />;
  if (s.error) return <Incident error={s.error as ApiError} retry={() => void s.refetch()} />; if (s.data!.needsSetup) return <Navigate to="/setup" replace />;
  return <Sheet title={s.data!.storeName} sub="Choose where you work."><div className="grid gap-3"><Link className="btn btn-main min-h-16 text-lg" to={me ? '/cashier' : '/cashier/login'}>Open the till</Link>{me?.user.role !== 'CASHIER' && <Link className="btn min-h-14" to={me ? '/admin' : '/admin/login'}>Back office</Link>}</div></Sheet>;
}
export function Login({ admin }: { admin?: boolean }) {
  const { me, state, error: bad, reload, setMe } = useSession(); const nav = useNavigate(); const [params] = useSearchParams(); const [f, setF] = useState({ username: '', password: '', code: '' }); const [mfa, setMfa] = useState(false); const act = useAction();
  if (state === 'failed') return <Incident error={bad!} retry={() => void reload()} />;
  const next = params.get('next'); const home = (m: Me) => (next?.startsWith('/') && !next.startsWith('//') ? next : admin && m.user.role === 'ADMIN' ? '/admin' : '/cashier');
  if (me && !act.busy) return <Navigate to={home(me)} replace />;
  const go = async () => {
    const m = await act.run(async () => { try { return await api.post<Me>('/auth/login', { username: f.username, password: f.password, ...(f.code ? { code: f.code } : {}) }); } catch (e) { if (e instanceof ApiError && e.code === 'MFA_REQUIRED') setMfa(true); throw e; } });
    if (m) { setMe(m); await nav(home(m), { replace: true }); }
  };
  return (
    <Sheet title={admin ? 'Sign in to the back office' : 'Sign in to the till'}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void go(); }}>
        <Field label="Username">{(p) => <input {...p} autoFocus className="input" autoComplete="username" autoCapitalize="none" value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} />}</Field>
        <Field label="Password">{(p) => <input {...p} className="input" type="password" autoComplete="current-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />}</Field>
        {mfa && <Field label="Sign-in code" hint="From your authenticator app, or a recovery code.">{(p) => <input {...p} autoFocus className="input" autoComplete="one-time-code" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} />}</Field>}
        <ErrorNote error={act.error?.code === 'MFA_REQUIRED' && !f.code ? null : act.error} />
        <Button type="submit" look="main" className="w-full" busy={act.busy} disabled={!f.username || !f.password}>Sign in</Button>
        <p className="text-center"><Link className="linkish" to={admin ? '/cashier/login' : '/admin/login'}>{admin ? 'Go to the till instead' : 'Go to the back office instead'}</Link></p>
      </form>
    </Sheet>
  );
}
const setupSchema = (desktop: boolean) => z.object({ code: desktop ? z.string() : z.string().trim().min(6, 'Enter the installation code.'), storeName: z.string().trim().min(1, 'Enter the store name.'), address: z.string(), phone: z.string(), name: z.string().trim().min(1, 'Enter your name.'), username: z.string().trim().min(3, 'Use at least 3 characters.'), password: z.string().min(10, 'Use at least 10 characters.'), again: z.string(), timeZone: z.string().min(1), currency: z.string().length(3, 'Use a 3-letter code such as PKR.'), taxMode: z.enum(['', 'NONE', 'EXCLUSIVE', 'INCLUSIVE', 'LATER']), taxName: z.string(), taxRate: z.number().nullable() }).superRefine((v, c) => {
  if (v.password !== v.again) c.addIssue({ code: 'custom', path: ['again'], message: 'The passwords do not match.' }); if (!v.taxMode) c.addIssue({ code: 'custom', path: ['taxMode'], message: 'Choose one. You can change it later.' });
  if (['EXCLUSIVE', 'INCLUSIVE'].includes(v.taxMode)) { if (!v.taxName.trim()) c.addIssue({ code: 'custom', path: ['taxName'], message: 'Name the tax as it should print.' }); if (!v.taxRate) c.addIssue({ code: 'custom', path: ['taxRate'], message: 'Enter the rate.' }); }
});
const ConnectSchema = z.object({ site: z.string().trim().min(3, 'Enter the address of your website.'), code: z.string().trim().min(6, 'Enter the code from the website.'), name: z.string().trim().min(1, 'Give this PC a name.').max(60), auto: z.boolean() });
/** The first screen of the Windows program: take the shop from a website, or begin one that lives on this PC. */
function Connect({ back }: { back: () => void }) {
  const nav = useNavigate(); const { reload } = useSession(); const [busy, setBusy] = useState(false);
  return (
    <Sheet title="Connect to my online shop" sub="This PC gets a copy of everything in your shop, once. After that it works on its own, without internet.">
      <Notice className="mb-5">Get the code on your website: open the back office, choose <strong>Windows PCs</strong>, then <strong>Connect a PC</strong>.</Notice>
      <Form schema={ConnectSchema} defaults={{ site: '', code: '', name: 'Counter PC', auto: false }} submit="Connect" onCancel={back} onSubmit={async (v) => { setBusy(true); try { const r = await api.post<{ storeName: string }>('/link/connect', v); toast(`${r.storeName} is now on this PC. Sign in as you do on the website.`); await reload(); await client.invalidateQueries(); await nav('/', { replace: true }); } finally { setBusy(false); } }}>
        <Text name="site" label="Address of your website" placeholder="shop.example.com" autoComplete="off" autoCapitalize="none" spellCheck={false} hint="What you see at the top of the browser when your shop is open." />
        <Text name="code" label="Code from the website" placeholder="XXXX-XXXX" autoComplete="off" autoCapitalize="characters" spellCheck={false} />
        <Text name="name" label="Name of this PC" hint="Shown on the website and on receipts as the register." />
        <Tick name="auto" label="Exchange with the website by itself whenever there is internet" hint="Leave this off to work completely offline. You can change it later." />
      </Form>
      {busy && <Spinner label="Copying your shop to this PC" />}
    </Sheet>
  );
}
export function Setup() {
  const s = useGet<{ needsSetup: boolean; temporary: boolean; desktop: boolean; store: 'files' | 'database' }>('/setup/status'); const { setMe } = useSession(); const nav = useNavigate(); const zones = Intl.supportedValuesOf('timeZone'); const [way, setWay] = useState<'' | 'website' | 'alone'>('');
  if (s.error) return <Incident error={s.error as ApiError} retry={() => void s.refetch()} />; if (!s.data) return <Spinner />; if (!s.data.needsSetup) return <Navigate to={s.data.desktop ? '/' : '/admin/login'} replace />; const { desktop } = s.data;
  if (desktop && !way) return <Sheet title="Welcome" sub="How do you want to use this PC?"><div className="grid gap-3"><button type="button" className="btn btn-main h-auto min-h-16 flex-col items-start! gap-0.5 px-5! py-3! text-left whitespace-normal!" onClick={() => setWay('website')}><span className="text-lg">Connect to my online shop</span><span className="font-normal">My shop is on a website already. This PC takes a copy of it and then works offline.</span></button><button type="button" className="btn h-auto min-h-16 flex-col items-start! gap-0.5 px-5! py-3! text-left whitespace-normal!" onClick={() => setWay('alone')}><span className="text-lg">Use only on this PC</span><span className="font-normal text-soft">Start a new, empty shop that never needs the internet.</span></button></div></Sheet>;
  if (way === 'website') return <Connect back={() => setWay('')} />;
  return (
    <Sheet wide title="Set up your store" sub={desktop ? 'Create the first admin account. Everything stays on this PC.' : `Create the first admin account. ${s.data.store === 'database' ? 'The installation code is in the log of the server: on Vercel, open the project and choose Logs. If POS_SETUP_CODE is set, use that instead.' : 'The installation code was printed when the server started.'}`}>
      {s.data.temporary && <TrialNotice className="mb-5" />}
      <Form schema={setupSchema(desktop)} {...(desktop ? { onCancel: () => setWay('') } : {})} defaults={{ code: '', storeName: '', address: '', phone: '', name: '', username: '', password: '', again: '', timeZone: 'Asia/Karachi', currency: 'PKR', taxMode: '', taxName: '', taxRate: null }} submit="Create store"
        onSubmit={async (v) => { const { again: _a, taxMode, taxName, taxRate, ...rest } = v; setMe(await api.post<Me>('/setup', { ...rest, tax: taxMode === 'NONE' || taxMode === 'LATER' ? { mode: taxMode } : { mode: taxMode, name: taxName, rateBps: taxRate } })); await nav('/admin', { replace: true }); }}>
        {(f) => { const mode = f.watch('taxMode'); return <>
          {!desktop && <Text name="code" label="Installation code" autoComplete="off" placeholder="XXXX-XXXX-XXXX" />}
          <div className="grid gap-4 sm:grid-cols-2"><Text name="storeName" label="Store name" /><Text name="phone" label="Store phone (optional)" /><Text name="address" label="Address (optional)" className="sm:col-span-2" /><Text name="name" label="Your name" /><Text name="username" label="Username" autoComplete="username" autoCapitalize="none" /><Text name="password" label="Password" type="password" autoComplete="new-password" hint="At least 10 characters." /><Text name="again" label="Password again" type="password" autoComplete="new-password" /><Pick name="timeZone" label="Time zone" options={zones.map((z0) => [z0, z0])} /><Text name="currency" label="Currency" maxLength={3} hint="Cannot change once products exist." /></div>
          <Pick name="taxMode" label="Sales tax" hint="Nothing is assumed. Ask your accountant if you are not sure. Selling stays off until you choose." options={[['', 'Choose…'], ['NONE', 'This store does not charge tax'], ['EXCLUSIVE', 'Tax is added on top of prices'], ['INCLUSIVE', 'Prices already include tax'], ['LATER', 'Decide later']]} />
          {(mode === 'EXCLUSIVE' || mode === 'INCLUSIVE') && <div className="grid gap-4 sm:grid-cols-2"><Text name="taxName" label="Tax name on receipts" /><Amount name="taxRate" kind="percent" label="Rate, %" /></div>}
        </>; }}
      </Form>
    </Sheet>
  );
}
/** Covers the screen until the same person unlocks it, without unmounting it, so the cart is still there. Browsers close a dialog on a second Escape even when the first was refused, so it opens itself again. */
export function LockScreen() {
  const { me, setMe } = useSession(); const [kind, setKind] = useState<'pin' | 'password'>(me!.user.hasPin ? 'pin' : 'password'); const [secret, setSecret] = useState(''); const act = useAction(); const box = useRef<HTMLInputElement>(null);
  const ref = useRef<HTMLDialogElement>(null); useEffect(() => { const d = ref.current!; d.showModal(); return () => d.close(); }, []); useEffect(() => { box.current?.focus(); }, [kind]);
  return (
    <dialog ref={ref} aria-label="Till locked" onCancel={(e) => e.preventDefault()} onClose={() => { if (ref.current?.isConnected && !ref.current.open) ref.current.showModal(); }} className="m-0 h-dvh max-h-none w-screen max-w-none border-0 bg-page p-4 text-ink open:grid open:place-items-center">
      <form className="panel w-full max-w-sm space-y-4 p-6" onSubmit={(e) => { e.preventDefault(); const typed = secret; setSecret(''); void act.run(async () => setMe(await api.post<Me>('/auth/unlock', { secret: typed, kind }))); }}>
        <div className="flex items-center gap-3"><Lock aria-hidden /><div><h1>Locked</h1><p className="text-soft">Signed in as {me!.user.name}</p></div></div>
        {me!.user.hasPin && <Segments label="Unlock with" value={kind} onChange={setKind} options={[['pin', 'PIN'], ['password', 'Password']]} />}
        <Field label={kind === 'pin' ? 'PIN' : 'Password'}>{(p) => <input {...p} ref={box} className="input" type="password" inputMode={kind === 'pin' ? 'numeric' : undefined} autoComplete="off" value={secret} onChange={(e) => setSecret(e.target.value)} />}</Field>
        <ErrorNote error={act.error} />
        <div className="flex justify-between gap-2"><Button type="submit" look="main" busy={act.busy} disabled={!secret}>Unlock</Button><Button look="quiet" icon={<LogOut size={18} aria-hidden />} onClick={() => act.run(async () => { await api.post('/auth/logout'); setMe(null); })}>Sign out</Button></div>
      </form>
    </dialog>
  );
}
