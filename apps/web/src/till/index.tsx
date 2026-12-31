import type { HoldRow } from '@pos/contracts';
import { CircleHelp, Lock, LogOut, Menu, Settings2, UserCog, Wifi, WifiOff } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, NavLink, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router';
import { AccountDialog } from '../auth/account.tsx';
import { api } from '../lib/api.ts';
import { useGet } from '../lib/query.ts';
import { useMe, useSession } from '../lib/session.tsx';
import { TrialNotice } from '../auth/pages.tsx';
import { Guard, Notice, ask, cx, toast } from '../ui/kit.tsx';
import { LinkChip } from '../ui/link.tsx';
import { KhataList, KhataPage } from './Khata.tsx';
import { LostReply, readPending } from './Pay.tsx';
import { ReceiptList, ReceiptPage, ReturnPage } from './Receipts.tsx';
import { Sell, type Open } from './Sell.tsx';
import { ChooseRegister, Handover, OpenShift, ShiftPage } from './Shift.tsx';
import { TillProvider, useTill } from './state.tsx';

export default function Till() { return <TillProvider><Screen /></TillProvider>; }

function Screen() {
  const me = useMe(); const { online } = useSession(); const t = useTill(); const nav = useNavigate(); const at = useLocation(); const [open, setOpen] = useState<Open>(null); const [account, setAccount] = useState(false);
  const holds = useGet<HoldRow[]>(me.register ? '/holds' : null, ['holds']); const [pending, setPending] = useState(() => readPending(me.user.id));
  const show = (o: Open) => { setOpen(o); if (at.pathname !== '/cashier') void nav('/cashier'); };
  // A short pause before the warning, so a normal page load does not flash it.
  const [slow, setSlow] = useState(false); useEffect(() => { if (online) { setSlow(false); return; } const x = setTimeout(() => setSlow(true), 1500); return () => clearTimeout(x); }, [online]);
  const mine = me.shift?.operatorId === me.user.id; const ready = !!me.register && !!me.shift && mine;
  let body: ReactNode;
  if (!me.register) body = <ChooseRegister />; else if (!me.shift) body = <OpenShift />; else if (!mine) body = <Handover />; else if (me.shift.status === 'COUNTING') body = <ShiftPage />;
  else body = <Guard at={at.pathname}><Routes><Route index element={<Sell open={open} setOpen={setOpen} />} /><Route path="receipts" element={<ReceiptList />} /><Route path="receipts/:id" element={<ReceiptPage />} /><Route path="return/:id" element={<ReturnPage />} /><Route path="khata" element={<KhataList />} /><Route path="khata/:id" element={<KhataPage />} /><Route path="shift" element={<ShiftPage />} /><Route path="*" element={<Navigate to="/cashier" replace />} /></Routes></Guard>;
  const tab = ({ isActive }: { isActive: boolean }) => cx('flex min-h-11 flex-none items-center rounded-md px-2 font-medium sm:px-3', isActive ? 'bg-white text-ink' : 'text-[#dbe5e2] hover:bg-white/10');
  return (
    <div className="flex h-dvh flex-col">
      <header className="flex flex-none items-center gap-1 bg-ink px-2 py-1 text-white sm:gap-2 sm:px-3">
        {ready && <nav aria-label="Till" className="flex min-w-0 gap-0.5 overflow-x-auto"><NavLink end to="/cashier" className={tab}>Sell</NavLink><button type="button" className={tab({ isActive: false })} onClick={() => show('holds')}>Held{holds.data?.length ? <span className="ml-1.5 rounded bg-white/20 px-1.5 tab-nums">{holds.data.length}</span> : null}</button><NavLink to="/cashier/receipts" className={tab}>Receipts</NavLink>{me.config.credit.enabled && <NavLink to="/cashier/khata" className={tab}>Khata</NavLink>}<NavLink to="/cashier/shift" className={tab}>Shift</NavLink></nav>}
        <div className="ml-auto hidden min-w-0 text-right text-[0.88rem] leading-tight text-[#dbe5e2] md:block"><div className="truncate font-medium text-white">{me.register ? `${me.config.store.name}, ${me.register.name}` : me.config.store.name}</div><div className="truncate">{me.user.name}{me.shift && `, shift ${me.shift.number}`}</div></div>
        {me.linked && online && <LinkChip />}
        {!(me.linked && online) && <span role="status" className={cx('ml-auto flex-none items-center gap-1.5 rounded px-2 py-1 text-[0.88rem] md:ml-0', online ? 'hidden sm:flex' : 'flex', online ? 'text-[#a9dccb]' : slow ? 'bg-[#ffcf70] font-semibold text-ink' : 'text-[#dbe5e2]')}>{online || !slow ? <Wifi size={17} aria-hidden /> : <WifiOff size={17} aria-hidden />}<span className={online ? 'hidden xl:inline' : ''}>{online ? 'Connected' : slow ? 'Offline' : 'Connecting'}</span></span>}
        <UserMenu online={online} onAccount={() => setAccount(true)} onHelp={() => show('help')} />
      </header>
      {me.temporary && <TrialNotice className="rounded-none border-x-0" />}
      {me.pendingTax && <Notice tone="warn" className="rounded-none border-x-0">Sales are off until an admin chooses how this store handles tax. {me.user.role === 'ADMIN' && <Link className="linkish" to="/admin/settings?tab=tax">Choose now</Link>}</Notice>}
      {slow && !online && <Notice tone="bad" className="rounded-none border-x-0" title="No connection to the store server">Sales are paused. Your cart is kept on this screen and nothing is recorded until the connection returns.</Notice>}
      {body}
      {account && <AccountDialog onClose={() => setAccount(false)} />}
      {pending && ready && <LostReply p={pending} onRecorded={(r) => { setPending(null); t.clear(); t.finish({ receipt: r.receipt, exchange: r.receipt.exchange }); void nav('/cashier'); toast('The last sale was saved.'); }} onBack={() => setPending(null)} />}
    </div>
  );
}
function UserMenu({ online, onAccount, onHelp }: { online: boolean; onAccount: () => void; onHelp: () => void }) {
  const me = useMe(); const { setMe } = useSession(); const t = useTill(); const nav = useNavigate(); const [open, setOpen] = useState(false); const box = useRef<HTMLDivElement>(null);
  useEffect(() => { if (!open) return; const out = (e: Event) => { if (!box.current?.contains(e.target as Node)) setOpen(false); }; const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); }; document.addEventListener('pointerdown', out); document.addEventListener('keydown', esc); return () => { document.removeEventListener('pointerdown', out); document.removeEventListener('keydown', esc); }; }, [open]);
  const lock = () => void api.post('/auth/lock').then((m) => setMe(m as never), (e: Error) => toast(e.message, 'bad'));
  const leave = async (then: () => Promise<unknown>) => { if (t.cart.lines.length && !(await ask('Leave with items in the cart?', 'The cart on this screen will be cleared. Hold it first to keep it.', 'Leave', true))) return; t.clear(); await then().catch((e: Error) => toast(e.message, 'bad')); };
  const item = (icon: ReactNode, label: string, run: () => void) => <button type="button" className="flex min-h-12 w-full items-center gap-3 px-4 text-left hover:bg-page" onClick={() => { setOpen(false); run(); }}>{icon}{label}</button>;
  return (
    <div ref={box} className={cx('relative flex flex-none sm:ml-0', online && 'ml-auto')}>
      <button type="button" aria-label="Lock the till" title="Lock the till" className="hidden size-11 place-items-center rounded-md hover:bg-white/10 sm:grid" onClick={lock}><Lock size={19} aria-hidden /></button>
      <button type="button" aria-label="Menu" aria-expanded={open} className="grid size-11 place-items-center rounded-md hover:bg-white/10" onClick={() => setOpen(!open)}><Menu size={21} aria-hidden /></button>
      {open && <div className="absolute top-12 right-0 z-30 w-64 overflow-hidden rounded-lg border border-line bg-paper py-1 text-ink shadow-xl">
        <div className="border-b border-line px-4 py-2 md:hidden"><div className="font-medium">{me.user.name}</div><div className="text-soft">{me.register?.name}{me.shift && `, shift ${me.shift.number}`}</div></div>
        {item(<Lock size={18} aria-hidden />, 'Lock the till', lock)}{item(<CircleHelp size={18} aria-hidden />, 'Keys and scanning', onHelp)}{item(<UserCog size={18} aria-hidden />, 'My password and PIN', onAccount)}
        {me.register && item(<Settings2 size={18} aria-hidden />, 'Change register', () => void leave(async () => setMe(await api.post('/auth/register', { registerId: null }))))}
        {me.user.role === 'ADMIN' && item(<Settings2 size={18} aria-hidden />, 'Back office', () => void nav('/admin'))}
        {item(<LogOut size={18} aria-hidden />, 'Sign out', () => void leave(async () => { await api.post('/auth/logout'); setMe(null); }))}
      </div>}
    </div>
  );
}
