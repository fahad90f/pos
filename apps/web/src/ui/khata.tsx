import { balanceRow, type CustomerBrief, type KhataLine, type KhataSlip, type KhataView } from '@pos/contracts';
import { Printer } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { api } from '../lib/api.ts';
import { cash, dateTime, day, money, plural } from '../lib/format.ts';
import { printNode } from '../lib/print.tsx';
import { useAction, useOnce } from '../lib/query.ts';
import { useCan, useMe } from '../lib/session.tsx';
import { Field, MoneyInput } from './fields.tsx';
import { Badge, Button, Dialog, ErrorNote, Notice, Segments, ask, cx, toast } from './kit.tsx';
import { Table } from './table.tsx';

/** What a customer owes, in words. Below zero they have paid in advance. */
export const owesText = (n: number) => (n > 0 ? `owes ${cash(n)}` : n < 0 ? `paid ${cash(-n)} in advance` : 'owes nothing');
export const Balance = ({ minor, late }: { minor: number; late?: boolean }) => <span className={cx('tab-nums', late && 'text-bad')}>{minor < 0 ? `${money(-minor)} in advance` : money(minor)}</span>;
const WHAT: Record<KhataLine['type'], string> = { OPENING: 'Old balance', SALE: 'Sale on khata', RETURN: 'Return', PAYMENT: 'Payment', ADJUST: 'Correction' };
export const whatOf = (l: Pick<KhataLine, 'type' | 'reversalOf' | 'receivedIn'>) => `${l.reversalOf ? `${WHAT[l.type]} undone` : WHAT[l.type]}${l.type === 'PAYMENT' ? (l.receivedIn === 'DRAWER' ? ', cash' : ', not in the drawer') : ''}`;

/* ---------- Paper ---------- */
const Pair = ({ a, b, bold }: { a: ReactNode; b: ReactNode; bold?: boolean }) => <div className={cx('flex justify-between gap-2', bold && 'font-semibold')}><span>{a}</span><span className="flex-none">{b}</span></div>;
export function SlipPaper({ s, width }: { s: KhataSlip; width: '58' | '80' | 'A4' }) {
  const [label, now] = balanceRow(s.beforeMinor + s.amountMinor); const [was, before] = balanceRow(s.beforeMinor);
  return (
    <div className={`paper paper-${width} mx-auto`}>
      <div className="text-center"><div className="text-[1.35em] font-bold">{s.storeName}</div><div>{s.storeAddress}</div><div>{s.storePhone}</div><div className="mt-1 text-[1.15em] font-bold">Khata {s.type === 'PAYMENT' && s.amountMinor < 0 ? 'payment' : 'note'}</div></div><div className="my-[0.45em] border-t border-dashed border-black" />
      <Pair a="Number" b={s.number} bold /><Pair a="Date" b={dateTime(s.at)} /><Pair a="Customer" b={s.customerName} /><Pair a="Recorded by" b={s.actorName} /><div className="my-[0.45em] border-t border-dashed border-black" />
      <Pair a={was === 'Paid in advance' ? 'In advance before' : 'Owed before'} b={money(before)} /><div className="text-[1.3em]"><Pair a={s.amountMinor < 0 ? 'Received' : 'Added'} b={money(Math.abs(s.amountMinor))} bold /></div><Pair a={label} b={money(now)} bold />{s.reason && <div>{s.reason}</div>}
      <div className="h-[3em]" /><div className="border-t border-black text-center">Signature</div>
    </div>
  );
}
export const printSlip = async (id: string, width: '58' | '80' | 'A4') => printNode(<SlipPaper s={await api.get<KhataSlip>(`/khata/entries/${id}`)} width={width} />);
function Statement({ v, store }: { v: KhataView; store: string }) {
  return (
    <div className="paper paper-A4"><h1>{store}</h1><h2 className="mt-1">Khata of {v.customer.name}</h2><p>{day(new Date().toISOString())}</p>
      <table className="grid-table mt-3"><thead><tr><th>Date</th><th>Number</th><th>What</th><th className="num">Amount</th><th className="num">Balance</th></tr></thead><tbody>{[...v.lines].reverse().map((l) => <tr key={l.id}><td>{dateTime(l.at)}</td><td>{l.number}</td><td>{whatOf(l)}</td><td className="num">{money(l.amountMinor)}</td><td className="num">{money(l.balanceMinor)}</td></tr>)}</tbody></table>
      <p className="mt-3 text-right text-lg font-bold">{v.customer.name} {owesText(v.customer.balanceMinor)}</p>{v.more > 0 && <p>{plural(v.more, 'older entry', 'older entries')} not shown.</p>}
    </div>
  );
}

/* ---------- Taking a payment ---------- */
/** Cash goes into the drawer only while the person has a shift open. Everything else is recorded as received another way. */
export const useDrawer = () => { const me = useMe(); return me.shift?.status === 'OPEN' && me.shift.operatorId === me.user.id ? me.shift.id : null; };
export function PaymentDialog({ customer: c, onClose }: { customer: CustomerBrief; onClose: () => void }) {
  const shiftId = useDrawer(); const manage = useCan()('credit.manage'); const width = useMe().config.receipt.width; const [amount, setAmount] = useState<number | null>(null); const [where, setWhere] = useState<'DRAWER' | 'OTHER'>(shiftId ? 'DRAWER' : 'OTHER'); const [reason, setReason] = useState(''); const [slip, setSlip] = useState<KhataSlip | null>(null); const act = useAction(); const once = useOnce();
  const owed = Math.max(0, c.balanceMinor); const extra = amount ? Math.max(0, amount - owed) : 0;
  if (slip) { const now = slip.beforeMinor + slip.amountMinor; return (
    <Dialog title="Payment recorded" onClose={onClose}><div className="space-y-4" data-testid="khata-paid"><p className="font-medium text-ok">{cash(-slip.amountMinor)} received from {slip.customerName}</p><div className="rounded-lg bg-page p-4"><div className="text-soft">{now < 0 ? 'Paid in advance' : 'Still owes'}</div><div className="text-3xl font-semibold tab-nums">{cash(Math.abs(now))}</div></div><ErrorNote error={act.error && `The payment is saved. Printing failed: ${act.error.message}`} />
      <div className="flex gap-2"><Button look="main" data-autofocus onClick={onClose}>Done</Button><Button busy={act.busy} icon={<Printer size={18} aria-hidden />} onClick={() => act.run(() => printSlip(slip.id, width))}>Print slip</Button></div></div></Dialog>); }
  const send = async () => {
    if (extra && !(await ask('Keep the rest as an advance?', <>{c.name} {owesText(c.balanceMinor)}. <strong className="tab-nums">{cash(extra)}</strong> is kept for the next purchase.</>, 'Keep as advance'))) return;
    await act.run(async () => { const r = await once((key) => api.post<{ slip: KhataSlip }>(`/khata/${c.id}/payments`, { amountMinor: amount, receivedIn: where, shiftId: where === 'DRAWER' ? shiftId : null, reason: reason.trim(), allowAdvance: extra > 0 }, { key })); setSlip(r.slip); });
  };
  return (
    <Dialog title={`Payment from ${c.name}`} onClose={onClose}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void send(); }}>
        <div className="rounded-lg bg-page p-3">{c.name} {owesText(c.balanceMinor)}.</div>
        {!shiftId && !manage ? <Notice tone="warn">Open a shift first, so the cash has a drawer to go into.</Notice> : <>
          <Field label="Amount received">{(p) => <MoneyInput {...p} data-autofocus value={amount} onChange={setAmount} />}</Field>{owed > 0 && <Button small className="min-h-11" onClick={() => setAmount(owed)}>All of it, {money(owed)}</Button>}
          {manage && <Segments label="How it was paid" value={where} onChange={setWhere} options={[...(shiftId ? [['DRAWER', 'Cash in the drawer'] as ['DRAWER', string]] : []), ['OTHER', 'Another way']]} />}
          <Field label={where === 'OTHER' ? 'How was it paid?' : 'Note (optional)'} hint={where === 'OTHER' ? 'Bank transfer, wallet, or cash you kept yourself. The drawer does not change.' : undefined}>{(p) => <input {...p} className="input" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
          {amount !== null && amount > 0 && <p className="text-lg">After this: <strong className="tab-nums">{owesText(c.balanceMinor - amount)}</strong></p>}
          <ErrorNote error={act.error} /><Button type="submit" look="main" className="min-h-14 w-full text-lg" busy={act.busy} disabled={!amount || (where === 'OTHER' && !reason.trim())}>{amount ? `Receive ${cash(amount)}` : 'Receive payment'}</Button></>}
      </form>
    </Dialog>
  );
}
function EntryDialog({ customer: c, type, onClose }: { customer: CustomerBrief; type: 'OPENING' | 'ADJUST'; onClose: () => void }) {
  const [amount, setAmount] = useState<number | null>(null); const [way, setWay] = useState<'more' | 'less'>('more'); const [reason, setReason] = useState(type === 'OPENING' ? 'Balance from the old khata book' : ''); const act = useAction(); const once = useOnce(); const signed = (amount ?? 0) * (way === 'more' ? 1 : -1);
  return (
    <Dialog title={type === 'OPENING' ? 'Add an old balance' : 'Correct the khata'} onClose={onClose}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void act.run(async () => { await once((key) => api.post(`/khata/${c.id}/entries`, { type, amountMinor: signed, reason: reason.trim() }, { key })); toast('Khata updated.'); onClose(); }); }}>
        <p className="text-soft">{type === 'OPENING' ? 'What was already open before you used this app. It is not counted as a sale.' : 'Use this only to fix a mistake. It stays visible in the khata and does not touch the drawer.'}</p>
        <Segments label="Direction" value={way} onChange={setWay} options={[['more', type === 'OPENING' ? 'They owe the store' : 'They owe more'], ['less', type === 'OPENING' ? 'They paid in advance' : 'They owe less']]} />
        <Field label="Amount">{(p) => <MoneyInput {...p} data-autofocus value={amount} onChange={setAmount} />}</Field><Field label="Reason">{(p) => <input {...p} className="input" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
        {!!amount && <p className="text-lg">After this: <strong className="tab-nums">{owesText(c.balanceMinor + signed)}</strong></p>}<ErrorNote error={act.error} /><Button type="submit" look="main" busy={act.busy} disabled={!amount || reason.trim().length < 3}>Save</Button>
      </form>
    </Dialog>
  );
}
function UndoDialog({ line, onClose }: { line: KhataLine; onClose: () => void }) {
  const shiftId = useDrawer(); const [reason, setReason] = useState(''); const act = useAction(); const once = useOnce(); const cashOut = line.receivedIn === 'DRAWER';
  return (
    <Dialog title={`Undo ${line.number}`} onClose={onClose}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void act.run(async () => { await once((key) => api.post(`/khata/entries/${line.id}/reverse`, { reason: reason.trim(), shiftId: cashOut ? shiftId : null }, { key })); toast('Entry undone.'); onClose(); }); }}>
        <p>{whatOf(line)}, <strong className="tab-nums">{cash(Math.abs(line.amountMinor))}</strong>. A second entry cancels it; both stay in the khata.</p>{cashOut && (shiftId ? <Notice tone="warn">Take {cash(-line.amountMinor)} out of the drawer.</Notice> : <Notice tone="bad">This cash went into a drawer. Open a shift at the till to take it back out.</Notice>)}
        <Field label="Reason">{(p) => <input {...p} data-autofocus className="input" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field><ErrorNote error={act.error} /><Button type="submit" look="bad" busy={act.busy} disabled={reason.trim().length < 3 || (cashOut && !shiftId)}>Undo this entry</Button>
      </form>
    </Dialog>
  );
}

/* ---------- One customer's khata, shown at the till and in the back office ---------- */
export function KhataBook({ v, receipts }: { v: KhataView; /** Where receipts open, such as /cashier/receipts. */ receipts: string }) {
  const me = useMe(); const manage = useCan()('credit.manage'); const [open, setOpen] = useState<'pay' | 'OPENING' | 'ADJUST' | null>(null); const [undo, setUndo] = useState<KhataLine | null>(null); const act = useAction(); const c = v.customer; const close = () => setOpen(null);
  return (
    <div className="space-y-4" data-testid="khata">
      <section className="panel flex flex-wrap items-end gap-x-8 gap-y-3 p-4">
        <div><div className="text-soft">{c.balanceMinor < 0 ? 'Paid in advance' : 'Owes now'}</div><div data-testid="khata-balance" className="text-3xl font-semibold tab-nums">{cash(Math.abs(c.balanceMinor))}</div></div>
        {v.overdueMinor > 0 && <div><div className="text-soft">Late</div><div className="text-xl font-semibold text-bad tab-nums">{cash(v.overdueMinor)}</div></div>}<div><div className="text-soft">Limit</div><div className="text-xl tab-nums">{cash(c.limitMinor)}</div></div>
        <div className="ml-auto flex flex-wrap gap-2"><Button look="main" onClick={() => setOpen('pay')}>Receive payment</Button>{v.lines.length > 0 && <Button icon={<Printer size={18} aria-hidden />} onClick={() => act.run(() => printNode(<Statement v={v} store={me.config.store.name} />))}>Print khata</Button>}{manage && <><Button onClick={() => setOpen('OPENING')}>Old balance</Button><Button onClick={() => setOpen('ADJUST')}>Correct</Button></>}</div>
      </section>
      <ErrorNote error={act.error} />
      {v.bills.length > 0 && <section className="panel overflow-hidden"><h2 className="px-4 py-3">Still to pay</h2><Table caption="Open bills" rows={v.bills} id={(b) => b.id} empty="" cols={[{ key: 'n', label: 'Number', cell: (b) => (b.saleId ? <Link className="linkish code" to={`${receipts}/${b.saleId}`}>{b.number}</Link> : <span className="code">{b.number}</span>) }, { key: 'a', label: 'Date', cell: (b) => dateTime(b.at) }, { key: 'd', label: 'Pay by', cell: (b) => <>{day(b.dueOn)} {b.lateDays > 0 && <Badge tone="bad">{plural(b.lateDays, 'day')} late</Badge>}</> }, { key: 't', label: 'Amount', num: true, cell: (b) => money(b.amountMinor) }, { key: 'o', label: 'Still open', num: true, cell: (b) => <strong>{money(b.openMinor)}</strong> }]} /></section>}
      <section className="panel overflow-hidden"><h2 className="px-4 py-3">Khata entries</h2><Table caption="Khata entries" rows={v.lines} id={(l) => l.id} empty="Nothing on this khata yet" cols={[
        { key: 'a', label: 'Date', cell: (l) => dateTime(l.at) }, { key: 'n', label: 'Number', cell: (l) => (l.saleId ? <Link className="linkish code" to={`${receipts}/${l.saleId}`}>{l.number}</Link> : <span className="code">{l.number}</span>) },
        { key: 'w', label: 'What', cell: (l) => <div className={l.reversed ? 'text-soft line-through' : ''}>{whatOf(l)}{l.reason && <span className="block text-soft">{l.reason}</span>}</div> }, { key: 'b', label: 'By', cell: (l) => l.actorName },
        { key: 'm', label: 'Amount', num: true, cell: (l) => <span className={l.amountMinor < 0 ? 'text-ok' : ''}>{l.amountMinor > 0 ? '+' : ''}{money(l.amountMinor)}</span> }, { key: 't', label: 'Balance', num: true, cell: (l) => money(l.balanceMinor) },
        { key: 'x', label: '', cell: (l) => (l.saleId ? null : <span className="flex justify-end gap-1"><Button small look="quiet" aria-label={`Print ${l.number}`} icon={<Printer size={18} aria-hidden />} onClick={() => act.run(() => printSlip(l.id, me.config.receipt.width))} />{manage && !l.reversalOf && !l.reversed && <Button small look="quiet" aria-label={`Undo ${l.number}`} onClick={() => setUndo(l)}>Undo</Button>}</span>) },
      ]} />{v.more > 0 && <p className="px-4 py-3 text-soft">{plural(v.more, 'older entry', 'older entries')} not shown. The khata report has all of them.</p>}</section>
      {open === 'pay' && <PaymentDialog customer={c} onClose={close} />}{(open === 'OPENING' || open === 'ADJUST') && <EntryDialog customer={c} type={open} onClose={close} />}{undo && <UndoDialog line={undo} onClose={() => setUndo(null)} />}
    </div>
  );
}
