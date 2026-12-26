import type { ReceiptView } from '@pos/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useApproval } from '../auth/prompts.tsx';
import { ApiError, api, isNetwork, newKey } from '../lib/api.ts';
import { cash, money, percent } from '../lib/format.ts';
import { useAction } from '../lib/query.ts';
import { useMe, useSession } from '../lib/session.tsx';
import { Field, MoneyInput } from '../ui/fields.tsx';
import { Button, Dialog, ErrorNote, Notice, Spinner, toast } from '../ui/kit.tsx';
import { useScanGuard, useTill, type Finished, type ServerQuote } from './state.tsx';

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
  const q = t.quote.data; const x = t.cart.exchange; const guard = useScanGuard(useCallback(() => toast('Scan ignored while the payment screen is open.', 'warn'), []));
  // Always settle on a total worked out just now.
  const { refetch } = t.quote; useEffect(() => { void refetch(); }, [refetch]);
  if (lost) return <LostReply p={lost} onRecorded={(r) => { t.clear(); t.finish(done(r)); onClose(); }} onBack={() => { key.current = newKey(); setLost(null); }} />;
  if (!q || !t.current) return <Dialog title="Payment" onClose={onClose}>{t.quote.error ? <ErrorNote error={t.quote.error} /> : <Spinner label="Working out the total" />}</Dialog>;

  const have = approvals.fp === q.fingerprint ? approvals : { fp: q.fingerprint, ids: [], actions: [] }; const needs = q.needs.filter((n) => !have.actions.includes(n.action));
  const manual = q.lines.some((l) => l.price.source === 'OVERRIDE'); const needReason = manual && !t.cart.reason.trim() && !have.ids.length;
  const total = q.totals.totalMinor; const due = x ? total - x.creditMinor : total; const short = !x && received !== null && received < total;
  const quick = [...new Set(me.config.shift.denominations.filter((d) => d > 0).flatMap((d) => { const up = Math.ceil(total / d) * d; return up > total ? [up] : []; }))].sort((a, b) => a - b).slice(-4);

  const complete = () => act.run(async () => {
    const base = { quoteId: q.quoteId, registerId: me.register!.id, shiftId: me.shift!.id }; const ids = [...(returnOk ? [returnOk] : []), ...have.ids];
    const p: Pending = { op: x ? 'exchange' : 'sale', key: key.current, user: me.user.id, path: x ? '/exchanges' : '/sales', body: x ? { ...base, saleId: x.sale.id, lines: x.lines, reason: x.reason, approvalIds: ids } : { ...base, cashReceivedMinor: received, approvalIds: ids } };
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
  const label = x ? (due > 0 ? `Collect ${cash(due)}` : due < 0 ? `Give back ${cash(-due)}` : 'Complete the swap') : `Complete sale, ${cash(total)}`;
  return (
    <Dialog title={x ? 'Finish the exchange' : 'Payment'} onClose={onClose}>
      <div onKeyDownCapture={guard} className="space-y-4">
        <div className="rounded-lg bg-ink px-4 py-3 text-white"><div className="text-[#c4d2ce]">{x ? (due >= 0 ? 'Difference to collect' : 'Difference to give back') : 'Amount due'}</div><div data-testid="amount-due" className="text-[2.1rem] leading-tight font-semibold tab-nums">{cash(Math.abs(due))}</div>{x && <div className="mt-1 text-[#c4d2ce] tab-nums">New items {money(total)}, returned goods {money(x.creditMinor)}</div>}</div>
        {changed.length > 0 && <Notice tone="warn" title="The total changed. Check it with the customer."><ul className="list-disc pl-4">{changed.map((c) => <li key={c}>{c}</li>)}</ul></Notice>}
        {q.shortages.length > 0 && <Notice tone="bad" title="Not enough stock">{q.shortages.map((s) => <div key={s.variantId}>{s.sku}: {s.available} available, {s.requested} in the cart</div>)}</Notice>}
        {!x && <>
          <Field label="Cash received (optional)" hint="Fill this in to work out the change." error={short ? 'This is less than the amount due.' : bad || undefined}>{(p) => <MoneyInput {...p} data-autofocus value={received} onChange={(v, b) => { setReceived(v); setBad(b ?? ''); }} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }} />}</Field>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Quick amounts"><Button onClick={() => setReceived(total)}>Exact</Button>{quick.map((n) => <Button key={n} className="tab-nums" onClick={() => setReceived(n)}>{money(n)}</Button>)}</div>
          <div className="flex items-baseline justify-between border-t border-line pt-3"><span className="text-lg font-medium">Change</span><span data-testid="change" className="text-2xl font-semibold tab-nums">{received === null || short ? '–' : cash(received - total)}</span></div>
        </>}
        {needReason && <Notice tone="warn">Add a reason for the changed price on the cart line first.</Notice>}
        {needs.map((n) => <Notice key={n.action} tone="warn" title="Needs an admin" actions={<Button small onClick={async () => { const id = await approve({ action: n.action, subject: q.fingerprint, what: n.text, amountMinor: total, reason: t.cart.reason }); if (id) setApprovals({ fp: q.fingerprint, ids: [...have.ids, id], actions: [...have.actions, n.action] }); }}>Get approval</Button>}>{n.text}</Notice>)}
        {x?.approval && !returnOk && <Notice tone="warn" title="Needs an admin" actions={<Button small onClick={async () => setReturnOk(await approve({ action: 'RETURN', subject: x.approval!.subject, what: x.approval!.text, amountMinor: x.creditMinor, reason: x.reason }))}>Get approval</Button>}>{x.approval.text}</Notice>}
        {!online && <Notice tone="bad">Not connected to the store server. The cart is kept; sales resume when the connection is back.</Notice>}
        <ErrorNote error={act.error} />
        <Button look="main" className="min-h-16 w-full text-xl tab-nums" busy={act.busy} disabled={!online || short || !!bad || needs.length > 0 || (!!x?.approval && !returnOk) || needReason || q.shortages.length > 0} onClick={() => void complete()}>{label}</Button>
      </div>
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
