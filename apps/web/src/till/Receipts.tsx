import { useQuery } from '@tanstack/react-query';
import { VIA, byVia } from '@pos/contracts';
import type { Page, ReceiptLine, ReceiptView, ReturnView, SaleRow } from '@pos/contracts';
import { ArrowLeft, Printer, Search } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useApproval } from '../auth/prompts.tsx';
import { api, qs } from '../lib/api.ts';
import { cash, dateTime, day, money, qty } from '../lib/format.ts';
import { useAction, useDebounced, useGet, useOnce } from '../lib/query.ts';
import { useCan, useMe } from '../lib/session.tsx';
import { DecimalInput, Field } from '../ui/fields.tsx';
import { owesText } from '../ui/khata.tsx';
import { Badge, Button, ErrorNote, Loaded, Notice, ask, toast } from '../ui/kit.tsx';
import { PaidBySegments, RefField, type PaidBy } from '../ui/online.tsx';
import { ReceiptPanel, printReturn } from '../ui/receipt.tsx';
import { Pager, Table } from '../ui/table.tsx';
import { useTill, type Customer, type ReturnPick } from './state.tsx';

const Shell = ({ children }: { children: React.ReactNode }) => <main className="min-h-0 flex-1 overflow-y-auto p-4"><div className="mx-auto max-w-5xl space-y-4">{children}</div></main>;
export function ReceiptList() {
  const [q, setQ] = useState(''); const [date, setDate] = useState(''); const [page, setPage] = useState(1); const term = useDebounced(q.trim()); const nav = useNavigate();
  const list = useGet<Page<SaleRow>>(`/sales${qs({ q: term, from: date, to: date, page, pageSize: 25 })}`, ['sales', 'returns']);
  return (
    <Shell>
      <h1>Receipts and returns</h1>
      <div className="flex flex-wrap items-end gap-3">
        <div className="relative min-w-60 flex-1"><label htmlFor="rq" className="mb-1 block font-medium">Scan the receipt code, or search</label><Search size={18} aria-hidden className="pointer-events-none absolute bottom-3.5 left-3 text-soft" /><input id="rq" autoFocus className="input pl-10!" autoComplete="off" placeholder="Receipt number, item, customer" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} onKeyDown={(e) => { if (e.key === 'Enter') void api.get<Page<SaleRow>>(`/sales${qs({ q: q.trim() })}`).then((r) => { if (r.total === 1) void nav(`/cashier/receipts/${r.items[0]!.id}`); }, () => undefined); }} /></div>
        <Field label="Date">{(p) => <input {...p} type="date" className="input" value={date} onChange={(e) => { setDate(e.target.value); setPage(1); }} />}</Field>
      </div>
      <section className="panel overflow-hidden"><Loaded q={list}>{(r) => <><Table caption="Receipts" rows={r.items} id={(s) => s.id} label={(s) => `Open ${s.number}`} onOpen={(s) => void nav(`/cashier/receipts/${s.id}`)} empty={term || date ? 'No receipt matches' : 'No sales today yet'} cols={[{ key: 'no', label: 'Receipt', cell: (s) => <span className="code">{s.number}</span> }, { key: 'at', label: 'Time', cell: (s) => dateTime(s.at) }, { key: 'cust', label: 'Customer', cell: (s) => s.customerName ?? '' }, { key: 'by', label: 'Served by', cell: (s) => s.cashierName }, { key: 'ret', label: '', cell: (s) => <>{s.creditMinor > 0 && <Badge>Khata</Badge>} {s.onlineVia && <Badge>{VIA[s.onlineVia]}</Badge>} {s.returnedMinor ? <Badge tone="warn">{s.returnedMinor >= s.totalMinor ? 'Returned' : 'Part returned'}</Badge> : null}</> }, { key: 'tot', label: 'Total', num: true, cell: (s) => money(s.totalMinor) }]} />{r.total > 0 && <Pager {...r} onPage={setPage} noun="receipts" />}</>}</Loaded></section>
    </Shell>
  );
}
export function ReceiptPage({ base = '/cashier/receipts', canReturn = true }: { base?: string; canReturn?: boolean }) {
  const { id } = useParams(); const q = useGet<ReceiptView>(`/sales/${id}/receipt`, ['sales', 'returns', 'prints']); const nav = useNavigate(); const act = useAction(); const { width } = useMe().config.receipt;
  return (
    <Shell>
      <Link to={base} className="linkish inline-flex min-h-11 items-center gap-1.5"><ArrowLeft size={17} aria-hidden />All receipts</Link>
      <Loaded q={q}>{(v) => { const left = v.lines.some((l) => l.qty > l.returned); return (
        <div className="grid items-start gap-4 lg:grid-cols-[1fr_auto]">
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-3"><h1 className="mr-auto font-mono">{v.number}</h1>{canReturn && <Button look="main" disabled={!left} onClick={() => void nav(`/cashier/return/${v.id}`)}>{left ? 'Return or exchange' : 'Everything was returned'}</Button>}</div>
            {v.exchange && <Notice>This sale replaced goods returned on {v.exchange.returnNumber}.</Notice>}
            <section className="panel overflow-hidden"><Table caption="Items" rows={v.lines} id={(l) => l.id} empty="" cols={[{ key: 'i', label: 'Item', cell: (l) => <><div className="font-medium">{l.productName}</div><div className="text-soft">{l.optionText} <span className="code">{l.sku}</span></div></> }, { key: 'q', label: 'Sold', num: true, cell: (l) => qty(l.qty, l.scale) }, { key: 'r', label: 'Returned', num: true, cell: (l) => (l.returned ? qty(l.returned, l.scale) : '') }, { key: 't', label: 'Total', num: true, cell: (l) => money(l.totalMinor), foot: money(v.totals.totalMinor) }]} /></section>
            {v.returns.length > 0 && <section className="panel overflow-hidden"><h2 className="px-4 py-3">Returns on this receipt</h2><Table caption="Returns" rows={v.returns} id={(r) => r.id} empty="" cols={[{ key: 'n', label: 'Return', cell: (r) => <span className="code">{r.number}</span> }, { key: 'a', label: 'Time', cell: (r) => dateTime(r.at) }, { key: 'w', label: 'Reason', cell: (r) => <>{r.reason}{r.newSaleId && <>, <Link className="linkish" to={`${base}/${r.newSaleId}`}>see the replacement</Link></>}</> }, { key: 't', label: 'Value', num: true, cell: (r) => money(r.totalMinor) }, { key: 'p', label: '', cell: (r) => <Button small look="quiet" aria-label={`Print ${r.number}`} icon={<Printer size={18} aria-hidden />} onClick={() => act.run(async () => printReturn(await api.get<ReturnView>(`/returns/${r.id}`), width))} /> }]} /></section>}
            <ErrorNote error={act.error} /><p className="text-soft">{v.windowExpired ? `The return period ended on ${day(v.returnableUntil)}.` : `Returnable until ${day(v.returnableUntil)}.`} {v.copies > 0 && `Printed ${v.copies === 1 ? 'once' : `${v.copies} times`}.`}</p>
          </div>
          <div className="min-w-0"><ReceiptPanel v={v} /></div>
        </div>); }}</Loaded>
    </Shell>
  );
}

/* ---------- Return or exchange ---------- */
interface ReturnQuote { totals: { totalMinor: number }; lines: { saleLineId: string; totalMinor: number }[]; windowExpired: boolean; needsApproval: boolean; subject: string; /** Who bought it, with what they owe now. */ customer: Customer | null }
const CONDITIONS = [['sellable', 'Back on sale'], ['damaged', 'Damaged'], ['quarantine', 'Needs checking']] as const;
const REASONS = ['Wrong size', 'Changed mind', 'Faulty', 'Wrong item sold'];
type Row = { sellable: number; damaged: number; quarantine: number; serials: Record<string, (typeof CONDITIONS)[number][0]> };
export function ReturnPage() {
  const { id } = useParams(); const q = useGet<ReceiptView>(`/sales/${id}/receipt`, ['sales', 'returns']); const [done, setDone] = useState<ReturnView | null>(null); // Kept here, because the form starts afresh as soon as the new return is on the receipt.
  return <Shell><Link to={`/cashier/receipts/${id}`} className="linkish inline-flex min-h-11 items-center gap-1.5"><ArrowLeft size={17} aria-hidden />Back to the receipt</Link>{done ? <ReturnDone done={done} /> : <Loaded q={q}>{(v) => <ReturnForm key={v.returns.length} v={v} onDone={setDone} />}</Loaded>}</Shell>;
}
function ReturnDone({ done }: { done: ReturnView }) {
  const me = useMe(); const nav = useNavigate(); const act = useAction();
  return <section className="panel space-y-4 p-6" data-testid="return-done"><p className="font-medium text-ok">Return complete</p><p className="code text-soft">{done.number}</p><div><div className="text-soft">{done.online ? `Send back ${byVia(done.online.via)}` : 'Give back'}</div><div className="text-3xl font-semibold tab-nums">{cash(done.totals.totalMinor - (done.credit?.amountMinor ?? 0))}</div></div>{done.credit && <p>{cash(done.credit.amountMinor)} came off the khata. {done.customerName} {owesText(done.credit.beforeMinor - done.credit.amountMinor)}.</p>}<ErrorNote error={act.error} /><div className="flex flex-wrap gap-2"><Button look="main" onClick={() => void nav('/cashier')}>Next sale</Button><Button busy={act.busy} onClick={() => act.run(() => printReturn(done, me.config.receipt.width))}>Print return note</Button></div></section>;
}
function ReturnForm({ v, onDone }: { v: ReceiptView; onDone: (r: ReturnView) => void }) {
  const me = useMe(); const can = useCan(); const t = useTill(); const nav = useNavigate(); const approve = useApproval(); const act = useAction(); const once = useOnce(); const [rows, setRows] = useState<Record<string, Row>>({}); const [reason, setReason] = useState(''); const [by, setBy] = useState<PaidBy>(v.online?.via ?? v.exchange?.online?.via ?? 'CASH'); const [refNo, setRefNo] = useState('');
  const left = v.lines.filter((l) => l.qty > l.returned); const rowOf = (l: ReceiptLine): Row => rows[l.id] ?? { sellable: 0, damaged: 0, quarantine: 0, serials: {} }; const total = (r: Row) => r.sellable + r.damaged + r.quarantine;
  const picks: ReturnPick[] = left.flatMap((l) => { const r = rowOf(l); return CONDITIONS.flatMap(([d]) => { const serials = Object.entries(r.serials).filter(([, x]) => x === d).map(([s]) => s); const n = l.tracking === 'SERIAL' ? serials.length : r[d]; return n > 0 ? [{ saleLineId: l.id, qty: n, disposition: d, serials }] : []; }); });
  const over = left.find((l) => l.tracking !== 'SERIAL' && total(rowOf(l)) > l.qty - l.returned); const body = JSON.stringify({ saleId: v.id, lines: picks }); const stable = useDebounced(body, 120);
  const quote = useReturnQuote(picks.length && !over && stable === body ? stable : null); const rq = quote.data; const ready = !!rq && picks.length > 0 && stable === body && !quote.isPlaceholderData && reason.trim().length >= 3 && !over && !quote.error;
  const off = rq ? Math.min(rq.totals.totalMinor, Math.max(0, rq.customer?.balanceMinor ?? 0)) : 0; const give = rq ? rq.totals.totalMinor - off : 0;
  const text = v.windowExpired ? `Return on ${v.number} after the return period` : `Return on ${v.number}`;
  const set = (l: ReceiptLine, patch: Partial<Row>) => setRows((x) => ({ ...x, [l.id]: { ...rowOf(l), ...patch } }));
  const refund = async () => {
    if (!(await ask('Complete this return?', <>{off > 0 && <><strong className="tab-nums">{cash(off)}</strong> comes off the khata of {rq!.customer!.name}. </>}{give && by !== 'CASH' ? <>Send back <strong className="tab-nums">{cash(give)}</strong> {byVia(by)}. The drawer does not change.</> : give || !off ? <>Give back <strong className="tab-nums">{cash(give)}</strong> from the drawer.</> : 'No cash goes back.'}</>, 'Complete return'))) return;
    await act.run(async () => { const ids: string[] = []; if (rq!.needsApproval) { const a = await approve({ action: 'RETURN', subject: rq!.subject, what: text, amountMinor: rq!.totals.totalMinor, reason }); if (!a) return; ids.push(a); } onDone(await once((key) => api.post<ReturnView>('/returns', { saleId: v.id, lines: picks, reason: reason.trim(), registerId: me.register!.id, shiftId: me.shift!.id, online: give && by !== 'CASH' ? { via: by, ref: refNo.trim() } : null, approvalIds: ids }, { key }))); });
  };
  const exchange = async () => {
    if (t.cart.lines.length && !(await ask('Replace the current cart?', 'The cart on the selling screen is cleared to start this exchange. Hold it first if you need it.', 'Start exchange'))) return;
    t.clear(); t.finish(null); t.set({ customer: rq!.customer, exchange: { customer: rq!.customer, sale: v, lines: picks, reason: reason.trim(), creditMinor: rq!.totals.totalMinor, approval: rq!.needsApproval ? { subject: rq!.subject, text } : null } }); toast('Scan or choose the replacement items.', 'info'); await nav('/cashier');
  };
  return (
    <div className="space-y-4">
      <div><h1>Return or exchange</h1><p className="text-soft"><span className="code">{v.number}</span>, {dateTime(v.at)}{v.customerName && `, ${v.customerName}`}</p></div>
      {v.windowExpired && <Notice tone="warn">The return period ended on {day(v.returnableUntil)}. {can('return.post') ? 'You can still accept it.' : 'An admin has to approve it.'}</Notice>}
      <section className="panel divide-y divide-[#e8edeb]">
        {left.map((l) => { const r = rowOf(l); const max = l.qty - l.returned; const amount = rq && picks.some((p) => p.saleLineId === l.id) ? rq.lines.filter((x) => x.saleLineId === l.id).reduce((a, x) => a + x.totalMinor, 0) : null; return (
          <div key={l.id} className="p-4">
            <div className="flex flex-wrap justify-between gap-x-4"><div><div className="font-semibold">{l.productName}</div><div className="text-soft">{l.optionText} <span className="code">{l.sku}</span></div></div><div className="text-right"><div>{qty(max, l.scale)} can be returned</div><div className="font-semibold tab-nums">{amount === null ? '' : money(amount)}</div></div></div>
            {l.tracking === 'SERIAL'
              ? <ul className="mt-2 space-y-1">{l.serials.map((s) => <li key={s} className="flex flex-wrap items-center gap-3"><span className="code min-w-40">{s}</span><select aria-label={`Serial ${s}`} className="input w-auto!" value={r.serials[s] ?? ''} onChange={(e) => { const next = { ...r.serials }; if (e.target.value) next[s] = e.target.value as never; else delete next[s]; set(l, { serials: next }); }}><option value="">Keep</option>{CONDITIONS.map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></li>)}</ul>
              : <div className="mt-2 flex flex-wrap items-end gap-3">{CONDITIONS.map(([k, n]) => <label key={k} className="w-32"><span className="mb-1 block text-soft">{n}</span><DecimalInput aria-label={`${n}, ${l.sku}`} scale={l.scale} value={r[k] || null} onChange={(x) => set(l, { [k]: x ?? 0 })} /></label>)}<Button small className="min-h-11" onClick={() => set(l, { sellable: max, damaged: 0, quarantine: 0 })}>All</Button></div>}
            {over === l && <p className="mt-1 text-bad">Only {qty(max, l.scale)} can still be returned.</p>}
          </div>); })}
      </section>
      <section className="panel space-y-4 p-4">
        <Field label="Reason">{(p) => <input {...p} className="input" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Common reasons">{REASONS.map((x) => <Button key={x} small className="min-h-11" onClick={() => setReason(x)}>{x}</Button>)}</div>
        <div className="flex items-baseline justify-between border-t border-line pt-3"><span className="text-lg font-medium">Value of returned goods</span><span data-testid="return-total" className="text-2xl font-semibold tab-nums">{rq && picks.length && !over ? cash(rq.totals.totalMinor) : '–'}</span></div>
        {off > 0 && picks.length > 0 && !over && <div className="rounded-lg bg-page p-3" data-testid="off-khata">{rq!.customer!.name} {owesText(rq!.customer!.balanceMinor)}. <strong className="tab-nums">{cash(off)}</strong> comes off the khata first{give ? <>, and <strong className="tab-nums">{cash(give)}</strong> goes back {by === 'CASH' ? 'in cash' : byVia(by)}.</> : '. No cash goes back.'}</div>}
        {give > 0 && picks.length > 0 && !over && <><div><div className="mb-1 font-medium">How the money goes back</div><PaidBySegments label="How the money goes back" value={by} onChange={setBy} /></div>{by !== 'CASH' && <RefField value={refNo} onChange={setRefNo} />}</>}
        <ErrorNote error={quote.error ?? act.error} />
        {rq?.needsApproval && picks.length > 0 && <p className="text-soft">An admin approves this before it is recorded.</p>}
        <div className="flex flex-wrap gap-2"><Button look="main" className="min-h-14 px-6" disabled={!ready} busy={act.busy} onClick={() => void refund()}>{off > 0 && !give ? 'Return and lower the khata' : by === 'CASH' ? 'Return and give back cash' : `Return and send back ${byVia(by)}`}</Button><Button className="min-h-14 px-6" disabled={!ready} onClick={() => void exchange()}>Exchange for other items</Button></div>
      </section>
    </div>
  );
}
const useReturnQuote = (body: string | null) => useQuery<ReturnQuote>({ queryKey: ['return-quote', body], enabled: body !== null, placeholderData: (p) => p, retry: false, queryFn: ({ signal }) => api.post<ReturnQuote>('/returns/quote', JSON.parse(body!), { signal }) });
