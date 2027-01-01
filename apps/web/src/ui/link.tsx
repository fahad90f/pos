import type { LinkStatus } from '@pos/contracts';
import { CloudAlert, CloudCheck, CloudOff, CloudUpload, HardDrive } from 'lucide-react';
import { useState } from 'react';
import { api } from '../lib/api.ts';
import { dateTime, plural } from '../lib/format.ts';
import { useAction, useGet } from '../lib/query.ts';
import { useMe } from '../lib/session.tsx';
import { Button, Dialog, ErrorNote, Notice, cx } from './kit.tsx';

/** How a Windows PC stands with the website. Selling never depends on it, so nothing here ever blocks the screen. */
export const useLink = (on = true) => useGet<LinkStatus | null>(on ? '/link' : null, ['link']);
const entries = (n: number) => plural(n, 'entry', 'entries');
export const linkWords = (l: LinkStatus): string => (!l.auto ? 'Works offline' : l.phase === 'stopped' ? 'Not linked' : l.phase === 'copying' ? 'Copying' : l.waiting ? (l.phase === 'ok' ? `Sending ${l.waiting}` : `No internet, ${l.waiting} waiting`) : l.phase === 'ok' ? 'On the website' : 'No internet');

export function LinkDetails({ l }: { l: LinkStatus }) {
  const act = useAction(); const q = useLink(); const [asked, setAsked] = useState(false); const admin = useMe().user.role === 'ADMIN';
  return (
    <div className="space-y-3" data-testid="link-details">
      {!l.auto && <Notice tone="ok" title="This PC works on its own">Everything is saved on this PC. It fetches nothing from the website and sends nothing to it, unless {admin ? 'you press the button below' : 'an admin asks for it'}.</Notice>}
      {!l.auto && !asked ? (l.waiting > 0 && <p>Only on this PC so far: {entries(l.waiting)}{l.waitingSince && `, the oldest from ${dateTime(l.waitingSince)}`}.</p>)
        : l.phase === 'stopped' ? <Notice tone="bad" title="This PC and the website are not exchanging anything">{l.message} You can keep selling here. {l.waiting > 0 && `Not on the website yet: ${entries(l.waiting)} of this PC.`}</Notice>
        : l.phase === 'ok' ? <Notice tone="ok" title={l.waiting ? `Sending ${entries(l.waiting)}` : 'Everything on this PC is on the website too'}>{l.lastAt && `Last checked: ${dateTime(l.lastAt)}.`}</Notice>
        : <Notice tone="warn" title={l.waiting ? `${entries(l.waiting)} waiting to be sent` : 'No connection to the website'}>{l.message} Keep selling as usual.{l.waitingSince && ` The oldest is from ${dateTime(l.waitingSince)}.`}{l.lastAt && ` Last connected: ${dateTime(l.lastAt)}.`}</Notice>}
      {l.clockMinutes !== 0 && <Notice tone="warn" title={`The clock of this PC is ${plural(Math.abs(l.clockMinutes), 'minute')} ${l.clockMinutes > 0 ? 'ahead' : 'behind'}`}>Put it right in the Windows settings. Receipts and reports use its time.</Notice>}
      <ErrorNote error={act.error} />
      {admin && <Button busy={act.busy} onClick={() => act.run(async () => { await api.post('/link/now'); await q.refetch(); setAsked(true); })}>{l.auto ? 'Check the website now' : 'Exchange with the website once'}</Button>}
    </div>
  );
}
/** The sign in the till's header. */
export function LinkChip() {
  const q = useLink(); const [open, setOpen] = useState(false); const l = q.data; if (!l) return null; const calm = !l.auto || l.phase === 'ok' || l.phase === 'copying'; const Icon = !l.auto ? HardDrive : l.phase === 'stopped' ? CloudAlert : !calm ? CloudOff : l.waiting ? CloudUpload : CloudCheck;
  return (
    <>
      <button type="button" data-testid="link" title="This PC and the website" className={cx('ml-auto flex min-h-11 flex-none items-center gap-1.5 rounded-md px-2 text-[0.88rem] hover:bg-white/10 md:ml-2', calm ? 'text-[#a9dccb]' : l.phase === 'stopped' ? 'bg-[#ffb4a8] font-semibold text-ink hover:bg-[#ffb4a8]' : 'text-[#ffcf70]')} onClick={() => setOpen(true)}><Icon size={18} aria-hidden /><span role="status" className={cx(calm && 'hidden xl:inline')}>{linkWords(l)}</span></button>
      {open && <Dialog title="This PC and the website" onClose={() => setOpen(false)}><LinkDetails l={l} /></Dialog>}
    </>
  );
}
