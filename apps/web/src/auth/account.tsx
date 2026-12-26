import type { Me } from '@pos/contracts';
import { useState } from 'react';
import { api } from '../lib/api.ts';
import { useCode } from '../lib/barcode.ts';
import { useAction } from '../lib/query.ts';
import { useMe, useSession } from '../lib/session.tsx';
import { Field } from '../ui/fields.tsx';
import { Badge, Button, Dialog, ErrorNote, Notice, ask, toast } from '../ui/kit.tsx';

/** Password, PIN and two-step sign-in for whoever is signed in. */
export function AccountDialog({ onClose }: { onClose: () => void }) {
  const me = useMe(); const { setMe, reload } = useSession(); const pw = useAction(); const pin = useAction(); const mfa = useAction();
  const [f, setF] = useState({ current: '', password: '', again: '' }); const [code, setCode] = useState(''); const [setup, setSetup] = useState<{ secret: string; uri: string } | null>(null); const [token, setToken] = useState(''); const [recovery, setRecovery] = useState<string[] | null>(null);
  const box = (k: keyof typeof f, label: string, auto: string) => <Field label={label}>{(p) => <input {...p} type="password" autoComplete={auto} className="input" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} />}</Field>;
  return (
    <Dialog title={me.user.name} onClose={onClose}>
      <div className="space-y-7">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void pw.run(async () => { setMe(await api.post<Me>('/auth/password', { current: f.current, password: f.password })); setF({ current: '', password: '', again: '' }); toast('Password changed. Other devices were signed out.'); }); }}>
          <h3>Password</h3>{box('current', 'Current password', 'current-password')}{box('password', 'New password, at least 10 characters', 'new-password')}{box('again', 'New password again', 'new-password')}<ErrorNote error={pw.error} />
          <Button type="submit" busy={pw.busy} disabled={!f.current || f.password.length < 10 || f.password !== f.again}>Change password</Button>
        </form>
        <form className="space-y-3 border-t border-line pt-5" onSubmit={(e) => { e.preventDefault(); void pin.run(async () => { setMe(await api.post<Me>('/auth/pin', { pin: code })); setCode(''); toast('PIN saved.'); }); }}>
          <h3>Unlock PIN {me.user.hasPin && <Badge tone="ok">Set</Badge>}</h3><Field label="New PIN, 4 to 8 digits" hint="Only unlocks a screen you are already signed in on.">{(p) => <input {...p} type="password" inputMode="numeric" autoComplete="off" className="input" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 8))} />}</Field><ErrorNote error={pin.error} />
          <div className="flex gap-2"><Button type="submit" busy={pin.busy} disabled={code.length < 4}>Save PIN</Button>{me.user.hasPin && <Button look="bad" onClick={() => pin.run(async () => setMe(await api.post<Me>('/auth/pin', { pin: null })))}>Remove PIN</Button>}</div>
        </form>
        <div className="space-y-3 border-t border-line pt-5">
          <h3>Two-step sign-in <Badge tone={me.user.mfa ? 'ok' : 'info'}>{me.user.mfa ? 'On' : 'Off'}</Badge></h3>
          {recovery ? <Notice tone="warn" title="Save these recovery codes now"><p>Each works once if you lose your phone. They are not shown again.</p><ul className="code mt-2 grid grid-cols-2 gap-1">{recovery.map((r) => <li key={r}>{r}</li>)}</ul></Notice>
            : setup ? <Enroll {...setup} token={token} setToken={setToken} busy={mfa.busy} go={() => void mfa.run(async () => { setRecovery((await api.post<{ recovery: string[] }>('/auth/mfa/confirm', { code: token })).recovery); await reload(); })} />
              : me.user.mfa ? <Button look="bad" busy={mfa.busy} onClick={async () => { if (await ask('Turn off two-step sign-in?', 'Your password alone will be enough to sign in.', 'Turn off', true)) await mfa.run(async () => setMe(await api.post<Me>('/auth/mfa/disable'))); }}>Turn off</Button>
                : <><p className="text-soft">Asks for a code from your phone as well as your password. Recommended for admins.</p><Button busy={mfa.busy} onClick={() => mfa.run(async () => setSetup(await api.post('/auth/mfa/start')))}>Turn on</Button></>}
          <ErrorNote error={mfa.error} />
        </div>
      </div>
    </Dialog>
  );
}
function Enroll({ secret, uri, token, setToken, go, busy }: { secret: string; uri: string; token: string; setToken: (s: string) => void; go: () => void; busy: boolean }) {
  const qr = useCode('qrcode', uri);
  return <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); go(); }}><p>Scan this with an authenticator app, or type the key.</p>{qr && <img src={qr} alt="Setup code" className="w-44" />}<p className="code break-all">{secret.replace(/(.{4})/g, '$1 ')}</p><Field label="6-digit code from the app">{(p) => <input {...p} className="input" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={token} onChange={(e) => setToken(e.target.value.replace(/\D/g, ''))} />}</Field><Button type="submit" look="main" busy={busy} disabled={token.length !== 6}>Confirm</Button></form>;
}
