import { byVia, type OnlineViaT, type ReceiptView } from '@pos/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useApproval } from '../auth/prompts.tsx';
import { ApiError, api, isNetwork, newKey } from '../lib/api.ts';
import { cash, money, percent } from '../lib/format.ts';
import { useAction } from '../lib/query.ts';
import { useCan, useMe, useSession } from '../lib/session.tsx';
import { Field, MoneyInput } from '../ui/fields.tsx';
import { NewKhataDialog, owesText } from '../ui/khata.tsx';
import { Button, Dialog, ErrorNote, Notice, Segments, Spinner, toast } from '../ui/kit.tsx';
import { OnlineFields, PaidBySegments, RefField, type PaidBy } from '../ui/online.tsx';
import { CustomerDialog } from './dialogs.tsx';
import { useCustomerNow, useScanGuard, useTill, type Finished, type ServerQuote } from './state.tsx';

interface Pending { op: 'sale' | 'exchange'; key: string; user: string; path: string; body: unknown }
const PENDING = 'pos.pending';
export const readPending = (user: string): Pending | null => { try { const p = JSON.parse(sessionStorage.getItem(PENDING) ?? 'null') as Pending | null; return p?.user === user ? p : null; } catch { return null; } };
const setPending = (p: Pending | null) => { if (p) sessionStorage.setItem(PENDING, JSON.stringify(p)); else sessionStorage.removeItem(PENDING); };
type SaleReply = { receipt: ReceiptView; exchange?: { differenceMinor: number } };
const done = (r: SaleReply): Finished => ({ receipt: r.receipt, exchange: r.exchange ?? r.receipt.exchange });

export function PayDialog({ onClose }: { onClose: () => void }) {
  const t = useTill(); const me = useMe(); const { online } = useSession(); const approve = useApproval(); const act = useAction();
  const [received, setReceived] = useState<number | null>(null); const [bad, setBad] = useState(''); const [approvals, setApprovals] = useState<{ fp: string; ids: string[]; actions: string[] }>({ fp: '', ids: [], actions: [] });
  const [returnOk, setReturnOk] = useState<string | null>(null); const [changed, setChanged] = useState<string[]>([]); const [lost, setLost] = useState<Pending | null>(null); const key = useRef(newKey());
  const can = useCan(); const [way, setWay] = useState<'cash' | 'online' | 'khata'>(t.cart.khataFor && t.cart.khataFor === t.cart.customer?.id ? 'khata' : 'cash'); const [fresher, setFresher] = useState(false); const [now, setNow] = useState<number | null>(null); const [limitOk, setLimitOk] = useState<{ subject: string; id: string } | null>(null); const [choosing, setChoosing] = useState(false);
  const [via, setVia] = useState<OnlineViaT>('EASYPAISA'); const [refNo, setRefNo] = useState(''); const [sent, setSent] = useState<number | null>(null); const [nowBy, setNowBy] = useState<PaidBy>('CASH');
  const q = t.quote.data; const x = t.cart.exchange; const guard = useScanGuard(useCallback(() => toast('Scan ignored while the payment screen is open.', 'warn'), []));
  // Always settle on a total worked out just now.
  const { refetch } = t.quote; useEffect(() => { void refetch(); }, [refetch]);
  // Money going back belongs to whoever bought the goods; money still to pay belongs to the customer on this cart.
  const back = !!x && !!q && q.totals.totalMinor < x.creditMinor; const who = back ? x.customer : t.cart.customer; const fresh = useCustomerNow(who);
  if (lost) return <LostReply p={lost} onRecorded={(r) => { t.clear(); t.finish(done(r)); onClose(); }} onBack={() => { key.current = newKey(); setLost(null); }} />;
  if (!q || !t.current) return <Dialog title="Payment" onClose={onClose}>{t.quote.error ? <ErrorNote error={t.quote.error} /> : <Spinner label="Working out the total" />}</Dialog>;

  const have = approvals.fp === q.fingerprint ? approvals : { fp: q.fingerprint, ids: [], actions: [] }; const needs = q.needs.filter((n) => !have.actions.includes(n.action));
  const manual = q.lines.some((l) => l.price.source === 'OVERRIDE'); const needReason = manual && !t.cart.reason.trim() && !have.ids.length;
  const total = q.totals.totalMinor; const due = x ? total - x.creditMinor : total; const short = !x && way === 'cash' && received !== null && received < total;
  const offered = me.config.credit.enabled && can('credit.use') && due > 0; const khata = offered && way === 'khata'; const paid = khata ? now ?? 0 : 0; const onKhata = khata ? due - paid : 0; const owed = fresh?.balanceMinor ?? 0; const after = owed + onKhata; const tooMuch = khata && onKhata <= 0;
  const over = khata && !!fresh && onKhata > 0 && after > fresh.limitMinor; const subject = `${q.fingerprint}:${onKhata}`; const askLimit = over && !can('credit.manage') && limitOk?.subject !== subject; const offKhata = back ? Math.min(-due, Math.max(0, owed)) : 0; const giveBack = back ? -due - offKhata : 0;
  // Only what is really sent counts as online. The rest is cash, so the drawer count stays right.
  const payable = x ? due > 0 || giveBack > 0 : total > 0; const wallet = way === 'online' && payable; const byWallet = wallet ? (sent ?? total) : 0; const badSent = wallet && !x && (byWallet > total || byWallet <= 0); const online_ = x ? (wallet ? { via, ref: refNo.trim() } : null) : wallet ? { via, ref: refNo.trim(), amountMinor: byWallet } : khata && paid > 0 && nowBy !== 'CASH' ? { via: nowBy, ref: refNo.trim(), amountMinor: paid } : null;
  const quick = [...new Set(me.config.shift.denominations.filter((d) => d > 0).flatMap((d) => { const up = Math.ceil(total / d) * d; return up > total ? [up] : []; }))].sort((a, b) => a - b).slice(-4);

  const complete = () => act.run(async () => {
    const base = { quoteId: q.quoteId, registerId: me.register!.id, shiftId: me.shift!.id }; const ids = [...(returnOk ? [returnOk] : []), ...have.ids, ...(over && limitOk?.subject === subject ? [limitOk.id] : [])];
    const p: Pending = { op: x ? 'exchange' : 'sale', key: key.current, user: me.user.id, path: x ? '/exchanges' : '/sales', body: x ? { ...base, saleId: x.sale.id, lines: x.lines, reason: x.reason, creditMinor: onKhata, online: online_, approvalIds: ids } : { ...base, cashReceivedMinor: wallet || online_ ? null : khata ? paid || null : received, creditMinor: onKhata, online: online_, approvalIds: ids } };
    setPending(p);
    try { const r = await api.post<SaleReply>(p.path, p.body, { key: p.key }); setPending(null); t.clear(); t.finish(done(r)); onClose(); }
    catch (e) {
      if (unanswered(e)) { setLost(p); return; }
      setPending(null); key.current = newKey();
      if (e instanceof ApiError && e.code === 'QUOTE_CHANGED') { const next = (e.details as { quote: ServerQuote }).quote; setChanged(differences(q, next)); await t.quote.refetch(); return; }
      if (e instanceof ApiError && e.code === 'INSUFFICIENT_STOCK') await t.quote.refetch();
      throw e;
    }
  });
  const label = khata ? (fresh && onKhata > 0 ? `Put ${cash(onKhata)} on khata` : 'Put on khata') : x ? (due > 0 ? `Collect ${cash(due)}${wallet ? ` ${byVia(via)}` : ''}` : giveBack ? (wallet ? `Send back ${cash(giveBack)} ${byVia(via)}` : `Give back ${cash(giveBack)}`) : offKhata ? `Take ${cash(offKhata)} off the khata` : 'Complete the swap') : `Complete sale, ${cash(total)}`;
  return (
    <Dialog title={x ? 'Finish the exchange' : 'Payment'} onClose={onClose}>
      <div onKeyDownCapture={guard} className="space-y-4">
        <div className="rounded-lg bg-ink px-4 py-3 text-white"><div className="text-[#c4d2ce]">{x ? (due >= 0 ? 'Difference to collect' : 'Difference to give back') : 'Amount due'}</div><div data-testid="amount-due" className="text-[2.1rem] leading-tight font-semibold tab-nums">{cash(Math.abs(due))}</div>{x && <div className="mt-1 text-[#c4d2ce] tab-nums">New items {money(total)}, returned goods {money(x.creditMinor)}</div>}</div>
        {changed.length > 0 && <Notice tone="warn" title="The total changed. Check it with the customer."><ul className="list-disc pl-4">{changed.map((c) => <li key={c}>{c}</li>)}</ul></Notice>}
        {q.shortages.length > 0 && <Notice tone="bad" title="Not enough stock">{q.shortages.map((s) => <div key={s.variantId}>{s.sku}: {s.available} available, {s.requested} in the cart</div>)}</Notice>}
        {payable && <Segments label="How it is paid" value={way} onChange={(v) => { setWay(v); setBad(''); setReceived(null); setNow(null); setSent(null); setNowBy('CASH'); }} options={[['cash', 'Cash'], ['online', 'Online'], ...(offered ? [['khata', 'Khata (credit)'] as ['khata', string]] : [])]} />}
        {offKhata > 0 && <div className="rounded-lg bg-page p-3" data-testid="off-khata">{fresh!.name} {owesText(owed)}. <strong className="tab-nums">{cash(offKhata)}</strong> comes off the khata{giveBack ? <>, and <strong className="tab-nums">{cash(giveBack)}</strong> goes back {wallet ? byVia(via) : 'in cash'}.</> : '. No cash goes back.'}</div>}
        {khata && (!fresh ? <Notice tone="info" title="Whose khata?" actions={<Button small data-autofocus onClick={() => setChoosing(true)}>Choose customer</Button>}>Khata needs a name, so you know who owes this.</Notice> : <>
          <div className="flex items-center justify-between gap-3 rounded-lg bg-page p-3"><span><strong>{fresh.name}</strong> <span className="text-soft">{owesText(owed)}</span>{fresh.khataNo > 1 && <span className="block text-soft">Goes on khata {fresh.khataNo}</span>}</span><span className="flex flex-none gap-2"><Button small onClick={() => setFresher(true)}>New khata</Button><Button small onClick={() => setChoosing(true)}>Change</Button></span></div>
          <Field label="Paid now (optional)" hint="Leave this empty when nothing is paid now." error={tooMuch ? 'This pays everything. Choose Cash or Online instead.' : bad || undefined}>{(p) => <MoneyInput {...p} data-autofocus value={now} onChange={(v, b) => { setNow(v); setBad(b ?? ''); }} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }} />}</Field>
          {paid > 0 && !tooMuch && <><PaidBySegments label="How the part paid now came in" value={nowBy} onChange={setNowBy} />{nowBy !== 'CASH' && <RefField value={refNo} onChange={setRefNo} />}</>}
          {!tooMuch && <dl className="space-y-1 border-t border-line pt-3"><div className="flex justify-between"><dt>Goes on khata</dt><dd data-testid="on-khata" className="font-semibold tab-nums">{cash(onKhata)}</dd></div><div className="flex items-baseline justify-between"><dt className="text-lg font-medium">{after < 0 ? 'Still in advance' : 'Will owe'}</dt><dd data-testid="khata-after" className="text-2xl font-semibold tab-nums">{cash(Math.abs(after))}</dd></div></dl>}
          {over && (can('credit.manage') ? <Notice tone="warn">This goes above the limit of {cash(fresh.limitMinor)}. You can still allow it, or start a new khata with a higher limit.</Notice> : askLimit ? <Notice tone="warn" title="Needs an admin" actions={<Button small onClick={async () => { const id = await approve({ action: 'CREDIT_LIMIT', subject, what: `${fresh.name} would owe ${cash(after)}. The limit is ${cash(fresh.limitMinor)}.`, amountMinor: onKhata }); if (id) setLimitOk({ subject, id }); }}>Get approval</Button>}>{fresh.name} would owe {cash(after)}. The limit is {cash(fresh.limitMinor)}.</Notice> : <Notice tone="ok">Approved above the limit.</Notice>)}
        </>)}
        {!x && !khata && fresh && owed !== 0 && <div className="rounded-lg bg-page p-3" data-testid="pay-owes"><strong>{fresh.name}</strong> {owesText(owed)} on the khata. This payment is only for these goods.</div>}
        {wallet && <>
          <OnlineFields via={via} onVia={setVia} refNo={refNo} onRef={setRefNo} />
          {!x && <><Field label="Amount sent online" hint="Leave this empty when all of it was sent online." error={badSent ? (byWallet > total ? 'This is more than the amount due.' : 'Enter an amount, or choose Cash.') : bad || undefined}>{(p) => <MoneyInput {...p} placeholder={money(total)} value={sent} onChange={(v, b) => { setSent(v); setBad(b ?? ''); }} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }} />}</Field>
            {!badSent && byWallet < total && <div className="flex items-baseline justify-between border-t border-line pt-3"><span className="text-lg font-medium">Take in cash</span><span data-testid="rest-cash" className="text-2xl font-semibold tab-nums">{cash(total - byWallet)}</span></div>}</>}
        </>}
        {!x && !khata && !wallet && <>
          <Field label="Cash received (optional)" hint="Fill this in to work out the change." error={short ? 'This is less than the amount due.' : bad || undefined}>{(p) => <MoneyInput {...p} data-autofocus value={received} onChange={(v, b) => { setReceived(v); setBad(b ?? ''); }} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }} />}</Field>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Quick amounts"><Button onClick={() => setReceived(total)}>Exact</Button>{quick.map((n) => <Button key={n} className="tab-nums" onClick={() => setReceived(n)}>{money(n)}</Button>)}</div>
          <div className="flex items-baseline justify-between border-t border-line pt-3"><span className="text-lg font-medium">Change</span><span data-testid="change" className="text-2xl font-semibold tab-nums">{received === null || short ? '–' : cash(received - total)}</span></div>
        </>}
        {needReason && <Notice tone="warn">Add a reason for the changed price on the cart line first.</Notice>}
        {needs.map((n) => <Notice key={n.action} tone="warn" title="Needs an admin" actions={<Button small onClick={async () => { const id = await approve({ action: n.action, subject: q.fingerprint, what: n.text, amountMinor: total, reason: t.cart.reason }); if (id) setApprovals({ fp: q.fingerprint, ids: [...have.ids, id], actions: [...have.actions, n.action] }); }}>Get approval</Button>}>{n.text}</Notice>)}
        {x?.approval && !returnOk && <Notice tone="warn" title="Needs an admin" actions={<Button small onClick={async () => setReturnOk(await approve({ action: 'RETURN', subject: x.approval!.subject, what: x.approval!.text, amountMinor: x.creditMinor, reason: x.reason }))}>Get approval</Button>}>{x.approval.text}</Notice>}
        {!online && <Notice tone="bad">Not connected to the store server. The cart is kept; sales resume when the connection is back.</Notice>}
        <ErrorNote error={act.error} />
        <Button look="main" className="min-h-16 w-full text-xl tab-nums" busy={act.busy} disabled={!online || short || badSent || !!bad || needs.length > 0 || (!!x?.approval && !returnOk) || needReason || q.shortages.length > 0 || (khata && (!fresh || tooMuch || askLimit))} onClick={() => void complete()}>{label}</Button>
      </div>
      {choosing && <CustomerDialog onClose={() => setChoosing(false)} />}{fresher && fresh && <NewKhataDialog customer={fresh} onClose={() => setFresher(false)} />}
    </Dialog>
  );
}
function differences(a: ServerQuote, b: ServerQuote): string[] {
  const out: string[] = []; const old = new Map(a.lines.map((l) => [l.lineId, l]));
  for (const l of b.lines) { const o = old.get(l.lineId); if (!o) continue; if (o.unitPriceMinor !== l.unitPriceMinor) out.push(`${l.sku}: price was ${money(o.unitPriceMinor)}, now ${money(l.unitPriceMinor)}`); if (o.discountMinor !== l.discountMinor) out.push(`${l.sku}: discount was ${money(o.discountMinor)}, now ${money(l.discountMinor)}`); if (o.taxBps !== l.taxBps) out.push(`${l.sku}: tax was ${percent(o.taxBps)}, now ${percent(l.taxBps)}`); }
  if (a.totals.totalMinor !== b.totals.totalMinor) out.push(`Total was ${cash(a.totals.totalMinor)}, now ${cash(b.totals.totalMinor)}`); return out;
}
/** The server may have recorded it all the same: no answer, a broken one, or storage that did not say in time. */
const unanswered = (e: unknown) => isNetwork(e) || (e instanceof ApiError && e.status >= 500 && ['SERVER', 'UNCERTAIN', 'WRITER_HALTED'].includes(e.code));
/** The answer to a submitted sale never arrived. Ask by its key before anything is sent again. */
export function LostReply({ p: first, onRecorded, onBack }: { p: Pending; onRecorded: (r: SaleReply) => void; onBack: () => void }) {
  const [p, setP] = useState(first); const [state, setState] = useState<'asking' | 'offline' | 'absent'>('asking'); const [n, again] = useState(0); const act = useAction(); const recorded = useRef(onRecorded); recorded.current = onRecorded;
  useEffect(() => {
    if (state === 'absent') return; let on = true; let timer = 0; const later = (ms: number) => { timer = window.setTimeout(() => again((x) => x + 1), ms); }; type Answer = { status: string; receipt: ReceiptView | null };
    void (async () => {
      try {
        let r = await api.get<Answer>(`/operations/${p.key}?op=${p.op}`); if (!on) return; if (r.status === 'PENDING') return later(800);
        // The first request could still be on its way. Rule that out before offering to send it again.
        if (r.status === 'NOT_RECORDED') { r = await api.post<Answer>(`/operations/${p.key}/close`, { op: p.op }); if (!on) return; }
        if (r.status === 'COMMITTED' && r.receipt) { setPending(null); recorded.current({ receipt: r.receipt }); } else setState('absent');
      } catch { if (on) { setState('offline'); later(2000); } }
    })();
    return () => { on = false; clearTimeout(timer); };
  }, [p, n, state]);
  const resend = () => act.run(async () => {
    const next = { ...p, key: newKey() }; setPending(next);
    try { const r = await api.post<SaleReply>(next.path, next.body, { key: next.key }); setPending(null); recorded.current(r); } catch (e) { if (unanswered(e)) { setP(next); setState('offline'); return; } setPending(null); throw e; }
  });
  return (
    <Dialog title="Checking the last sale" onClose={() => { if (state === 'absent') { setPending(null); onBack(); } }}>
      {state === 'absent'
        ? <div className="space-y-4"><Notice tone="warn" title="The sale was not saved">Nothing was recorded, so it is safe to send it again.</Notice><ErrorNote error={act.error} /><div className="flex flex-wrap gap-2"><Button look="main" busy={act.busy} onClick={() => void resend()}>Send it again</Button><Button onClick={() => { setPending(null); onBack(); }}>Back to the cart</Button></div></div>
        : <div className="space-y-3"><Spinner label={state === 'offline' ? 'No connection yet. Trying again' : 'Asking the server whether it was saved'} /><Notice tone="info">Keep the goods and the cash until this finishes. The sale is never recorded twice.</Notice></div>}
    </Dialog>
  );
}
