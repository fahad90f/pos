import { VIA, balanceRow, qtyText, type AdminVariantRow, type CustomerBrief, type KhataDeleted, type KhataItem, type KhataLine, type KhataProduct, type KhataSlip, type KhataView, type OnlineViaT, type Page as PageOf } from '@pos/contracts';
import { BookPlus, PackagePlus, Pencil, Printer, Trash2, X } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { api, qs } from '../lib/api.ts';
import { cash, dateTime, day, money, plural, qty } from '../lib/format.ts';
import { printNode } from '../lib/print.tsx';
import { useAction, useDebounced, useGet, useOnce } from '../lib/query.ts';
import { useCan, useMe } from '../lib/session.tsx';
import { Field, MoneyInput } from './fields.tsx';
import { OnlineFields } from './online.tsx';
import { Badge, Button, Dialog, ErrorNote, Notice, Segments, ask, cx, toast } from './kit.tsx';
import { Table } from './table.tsx';

/** What a customer owes, in words. Below zero they have paid in advance. */
export const owesText = (n: number) => (n > 0 ? `owes ${cash(n)}` : n < 0 ? `paid ${cash(-n)} in advance` : 'owes nothing');
export const Balance = ({ minor, late }: { minor: number; late?: boolean }) => <span className={cx('tab-nums', late && 'text-bad')}>{minor < 0 ? `${money(-minor)} in advance` : money(minor)}</span>;
const WHAT: Record<KhataLine['type'], string> = { OPENING: 'Old balance', SALE: 'Goods on khata', RETURN: 'Return', PAYMENT: 'Payment', ADJUST: 'Correction' };
export const whatOf = (l: Pick<KhataLine, 'type' | 'reversalOf' | 'receivedIn' | 'online'>) => `${l.reversalOf ? (l.type === 'RETURN' ? 'Goods deleted' : `${WHAT[l.type]} deleted`) : WHAT[l.type]}${l.type === 'PAYMENT' ? (l.receivedIn === 'DRAWER' ? ', cash' : l.online ? `, ${VIA[l.online.via]}${l.online.ref ? ` (${l.online.ref})` : ''}` : ', not in the drawer') : ''}`;

const goodsText = (i: KhataItem) => `${i.name}${i.optionText ? `, ${i.optionText}` : ''}${i.qty ? ` × ${qtyText(i)}` : ''}`;
/** What was taken or brought back, under an entry. */
const Goods = ({ l }: { l: Pick<KhataLine, 'items' | 'itemCount'> }) => (l.items.length ? <ul className="text-soft">{l.items.map((i, n) => <li key={n}>{goodsText(i)}</li>)}{l.itemCount > l.items.length && <li>and {l.itemCount - l.items.length} more</li>}</ul> : null);

/** One customer's khata: the newest, or an earlier one picked on the page. */
export function useKhata(id: string) {
  const [pick, setPick] = useState<{ id: string; no: number } | null>(null); const q = useGet<KhataView>(`/khata/${id}${qs({ khata: pick?.id === id ? pick.no : null })}`, ['receivables', 'customers', 'settings', 'balances', 'returns']); const old = q.isPlaceholderData && q.data?.customer.id !== id;
  return { q: { data: old ? undefined : q.data, error: q.error, refetch: q.refetch, isPlaceholderData: q.isPlaceholderData }, show: (no: number | null) => setPick(no === null ? null : { id, no }) };
}

/* ---------- Paper ---------- */
const Pair = ({ a, b, bold }: { a: ReactNode; b: ReactNode; bold?: boolean }) => <div className={cx('flex justify-between gap-2', bold && 'font-semibold')}><span>{a}</span><span className="flex-none">{b}</span></div>;
export function SlipPaper({ s, width }: { s: KhataSlip; width: '58' | '80' | 'A4' }) {
  const [label, now] = balanceRow(s.beforeMinor + s.amountMinor); const [was, before] = balanceRow(s.beforeMinor);
  return (
    <div className={`paper paper-${width} mx-auto`}>
      <div className="text-center"><div className="text-[1.35em] font-bold">{s.storeName}</div><div>{s.storeAddress}</div><div>{s.storePhone}</div><div className="mt-1 text-[1.15em] font-bold">Khata {s.type === 'PAYMENT' && s.amountMinor < 0 ? 'payment' : 'note'}</div></div><div className="my-[0.45em] border-t border-dashed border-black" />
      <Pair a="Number" b={s.number} bold /><Pair a="Date" b={dateTime(s.at)} /><Pair a="Customer" b={s.customerName} /><Pair a="Recorded by" b={s.actorName} /><div className="my-[0.45em] border-t border-dashed border-black" />
      <Pair a={was === 'Paid in advance' ? 'In advance before' : 'Owed before'} b={money(before)} /><div className="text-[1.3em]"><Pair a={s.amountMinor < 0 ? 'Received' : 'Added'} b={money(Math.abs(s.amountMinor))} bold /></div><Pair a={label} b={money(now)} bold />{s.online && <Pair a="Paid by" b={VIA[s.online.via]} />}{s.online?.ref && <Pair a="Transaction ID" b={s.online.ref} />}{s.productName && <Pair a="For" b={s.productName} />}{s.reason && <div>{s.reason}</div>}
      <div className="h-[3em]" /><div className="border-t border-black text-center">Signature</div>
    </div>
  );
}
export const printSlip = async (id: string, width: '58' | '80' | 'A4') => printNode(<SlipPaper s={await api.get<KhataSlip>(`/khata/entries/${id}`)} width={width} />);
function Statement({ v, store }: { v: KhataView; store: string }) {
  const many = v.khatas.length > 1; const part = v.khatas.find((k) => k.no === v.no)!;
  return (
    <div className="paper paper-A4"><h1>{store}</h1><h2 className="mt-1">Khata {many ? `${v.no} ` : ''}of {v.customer.name}</h2><p>{day(new Date().toISOString())}</p>
      <table className="grid-table mt-3"><thead><tr><th>Date</th><th>Number</th><th>What</th><th className="num">Amount</th><th className="num">Balance</th></tr></thead><tbody>{v.no > 1 && !v.more && <tr><td /><td /><td>Balance from khata {v.no - 1}</td><td /><td className="num">{money(v.beforeMinor)}</td></tr>}{[...v.lines].reverse().map((l) => <tr key={l.id}><td>{dateTime(l.at)}</td><td>{l.number}</td><td>{whatOf(l)}<Goods l={l} /></td><td className="num">{money(l.amountMinor)}</td><td className="num">{money(l.balanceMinor)}</td></tr>)}</tbody></table>
      {v.products.length > 0 && <><h2 className="mt-4">Products taken</h2><table className="grid-table mt-1"><thead><tr><th>Product</th><th className="num">Quantity</th><th className="num">Amount</th></tr></thead><tbody>{v.products.map((p, n) => <tr key={n}><td>{p.name}{p.optionText && `, ${p.optionText}`}</td><td className="num">{p.qty ? qtyText(p) : ''}</td><td className="num">{money(p.totalMinor)}</td></tr>)}</tbody></table></>}
      {many && <p className="mt-3 text-right">Still to pay on khata {v.no}: {money(part.openMinor)}</p>}<p className="mt-3 text-right text-lg font-bold">{v.customer.name} {owesText(v.customer.balanceMinor)}{many && ' in all'}</p>{v.more > 0 && <p>{plural(v.more, 'older entry', 'older entries')} not shown.</p>}
    </div>
  );
}

/* ---------- Taking a payment ---------- */
type Where = 'DRAWER' | 'ONLINE' | 'OTHER';
const paidHow = (w: Where, via: OnlineViaT, refNo: string) => ({ receivedIn: w === 'DRAWER' ? 'DRAWER' : 'OTHER', online: w === 'ONLINE' ? { via, ref: refNo.trim() } : null });
/** Cash goes into the drawer only while the person has a shift open. Everything else is recorded as received another way. */
export const useDrawer = () => { const me = useMe(); return me.shift?.status === 'OPEN' && me.shift.operatorId === me.user.id ? me.shift.id : null; };
export function PaymentDialog({ customer: c, onClose }: { customer: CustomerBrief; onClose: () => void }) {
  const shiftId = useDrawer(); const manage = useCan()('credit.manage'); const width = useMe().config.receipt.width; const [amount, setAmount] = useState<number | null>(null); const [where, setWhere] = useState<Where>(shiftId ? 'DRAWER' : 'OTHER'); const [via, setVia] = useState<OnlineViaT>('EASYPAISA'); const [refNo, setRefNo] = useState(''); const [reason, setReason] = useState(''); const [slip, setSlip] = useState<KhataSlip | null>(null); const act = useAction(); const once = useOnce();
  const owed = Math.max(0, c.balanceMinor); const extra = amount ? Math.max(0, amount - owed) : 0;
  if (slip) { const now = slip.beforeMinor + slip.amountMinor; return (
    <Dialog title="Payment recorded" onClose={onClose}><div className="space-y-4" data-testid="khata-paid"><p className="font-medium text-ok">{cash(-slip.amountMinor)} received from {slip.customerName}</p><div className="rounded-lg bg-page p-4"><div className="text-soft">{now < 0 ? 'Paid in advance' : 'Still owes'}</div><div className="text-3xl font-semibold tab-nums">{cash(Math.abs(now))}</div></div><ErrorNote error={act.error && `The payment is saved. Printing failed: ${act.error.message}`} />
      <div className="flex gap-2"><Button look="main" data-autofocus onClick={onClose}>Done</Button><Button busy={act.busy} icon={<Printer size={18} aria-hidden />} onClick={() => act.run(() => printSlip(slip.id, width))}>Print slip</Button></div></div></Dialog>); }
  const send = async () => {
    if (extra && !(await ask('Keep the rest as an advance?', <>{c.name} {owesText(c.balanceMinor)}. <strong className="tab-nums">{cash(extra)}</strong> is kept for the next purchase.</>, 'Keep as advance'))) return;
    await act.run(async () => { const r = await once((key) => api.post<{ slip: KhataSlip }>(`/khata/${c.id}/payments`, { amountMinor: amount, ...paidHow(where, via, refNo), shiftId: where === 'OTHER' ? null : shiftId, reason: reason.trim(), allowAdvance: extra > 0 }, { key })); setSlip(r.slip); });
  };
  return (
    <Dialog title={`Payment from ${c.name}`} onClose={onClose}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void send(); }}>
        <div className="rounded-lg bg-page p-3">{c.name} {owesText(c.balanceMinor)}.</div>
        {!shiftId && !manage ? <Notice tone="warn">Open a shift first, so the cash has a drawer to go into.</Notice> : <>
          <Field label="Amount received">{(p) => <MoneyInput {...p} data-autofocus value={amount} onChange={setAmount} />}</Field>{owed > 0 && <div><Button small className="min-h-11" onClick={() => setAmount(owed)}>All of it, {money(owed)}</Button></div>}
          <Segments label="How it was paid" value={where} onChange={setWhere} options={[...(shiftId ? [['DRAWER', 'Cash in the drawer'] as [Where, string]] : []), ['ONLINE', 'Online'], ...(manage ? [['OTHER', 'Another way'] as [Where, string]] : [])]} />{where === 'ONLINE' && <OnlineFields via={via} onVia={setVia} refNo={refNo} onRef={setRefNo} />}
          <Field label={where === 'OTHER' ? 'How was it paid?' : 'Note (optional)'} hint={where === 'OTHER' ? 'For example cash you kept yourself. The drawer does not change.' : undefined}>{(p) => <input {...p} className="input" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
          {amount !== null && amount > 0 && <p className="text-lg">After this: <strong className="tab-nums">{owesText(c.balanceMinor - amount)}</strong></p>}
          <ErrorNote error={act.error} /><Button type="submit" look="main" className="min-h-14 w-full text-lg" busy={act.busy} disabled={!amount || (where === 'OTHER' && !reason.trim())}>{amount ? `Receive ${cash(amount)}` : 'Receive payment'}</Button></>}
      </form>
    </Dialog>
  );
}
/** Names the product an amount was for. Nothing happens to its stock. */
function ProductField({ value, onChange }: { value: { id: string; name: string } | null; onChange: (v: { id: string; name: string } | null) => void }) {
  const [q, setQ] = useState(''); const term = useDebounced(q.trim(), 160); const found = useGet<PageOf<{ id: string; name: string; code: string; active: boolean }>>(term && !value ? `/products${qs({ q: term, status: 'all', pageSize: 6 })}` : null, ['products']); const list = term ? (found.data?.items.filter((p) => p.active) ?? []) : [];
  if (value) return <div><div className="mb-1 font-medium">Product</div><div className="flex min-h-11 items-center justify-between gap-3 rounded-lg bg-page px-3"><span>{value.name}</span><Button small look="quiet" aria-label={`Remove ${value.name}`} icon={<X size={17} aria-hidden />} onClick={() => onChange(null)} /></div></div>;
  return (
    <Field label="Product (optional)" hint="What it was for. Its stock does not change.">{(p) => <><input {...p} className="input" autoComplete="off" placeholder="Name or code" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (list.length === 1) onChange(list[0]!); } }} />
      {list.length > 0 && <ul aria-label="Matching products" className="mt-1 divide-y divide-[#e8edeb] rounded-lg border border-line">{list.map((x) => <li key={x.id}><button type="button" className="flex min-h-11 w-full items-center justify-between gap-3 px-3 text-left hover:bg-page" onClick={() => { onChange({ id: x.id, name: x.name }); setQ(''); }}><span>{x.name}</span><span className="code text-soft">{x.code}</span></button></li>)}</ul>}</>}</Field>
  );
}
function EntryDialog({ customer: c, type, onClose }: { customer: CustomerBrief; type: 'OPENING' | 'ADJUST'; onClose: () => void }) {
  const [amount, setAmount] = useState<number | null>(null); const [way, setWay] = useState<'more' | 'less'>('more'); const [reason, setReason] = useState(type === 'OPENING' ? 'Balance from the old khata book' : ''); const [product, setProduct] = useState<{ id: string; name: string } | null>(null); const act = useAction(); const once = useOnce(); const signed = (amount ?? 0) * (way === 'more' ? 1 : -1);
  return (
    <Dialog title={type === 'OPENING' ? 'Add an old balance' : 'Correct the khata'} onClose={onClose}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void act.run(async () => { await once((key) => api.post(`/khata/${c.id}/entries`, { type, amountMinor: signed, reason: reason.trim(), productId: product?.id ?? null }, { key })); toast('Khata updated.'); onClose(); }); }}>
        <p className="text-soft">{type === 'OPENING' ? 'What was already open before you used this app. It is not counted as a sale.' : 'Use this only to fix a mistake. It stays visible in the khata and does not touch the drawer.'}</p>
        <Segments label="Direction" value={way} onChange={setWay} options={[['more', type === 'OPENING' ? 'They owe the store' : 'They owe more'], ['less', type === 'OPENING' ? 'They paid in advance' : 'They owe less']]} />
        <Field label="Amount">{(p) => <MoneyInput {...p} data-autofocus value={amount} onChange={setAmount} />}</Field><Field label="Reason">{(p) => <input {...p} className="input" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field><ProductField value={product} onChange={setProduct} />
        {!!amount && <p className="text-lg">After this: <strong className="tab-nums">{owesText(c.balanceMinor + signed)}</strong></p>}<ErrorNote error={act.error} /><Button type="submit" look="main" busy={act.busy} disabled={!amount || reason.trim().length < 3}>Save</Button>
      </form>
    </Dialog>
  );
}
/* ---------- Putting mistakes right ---------- */
const MISTAKE = 'Entered by mistake';
/** The goods of one entry as they stand now, for deleting or editing them. */
export interface GoodsNow { entryId: string; number: string; note: string; locationId: string; totalMinor: number; paidMinor: number; lines: { item: AdminVariantRow; qty: number; box: boolean }[] }
/** What happens to the drawer when a cash payment is changed or deleted. */
const DrawerNote = ({ minor, shift }: { /** Below zero it comes out. */ minor: number; shift: boolean }) => (!shift ? <Notice tone="bad">This cash went through a drawer. Open a shift at the till first.</Notice> : minor ? <Notice tone="warn">{minor < 0 ? `Take ${cash(-minor)} out of the drawer.` : `Put ${cash(minor)} more into the drawer.`}</Notice> : null);
function DeleteDialog({ line, customer: c, onClose }: { line: KhataLine; customer: CustomerBrief; onClose: () => void }) {
  const shiftId = useDrawer(); const [reason, setReason] = useState(MISTAKE); const act = useAction(); const once = useOnce(); const drawer = line.receivedIn === 'DRAWER'; const goods = line.type === 'SALE'; const now = useGet<GoodsNow>(goods ? `/khata/entries/${line.id}/goods` : null, ['returns', 'receivables']).data; const off = goods ? now?.totalMinor : line.amountMinor;
  return (
    <Dialog title={`Delete ${line.number}?`} onClose={onClose}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void act.run(async () => { await once((key) => api.post(`/khata/entries/${line.id}/reverse`, { reason: reason.trim(), shiftId: drawer ? shiftId : null }, { key })); toast(goods ? 'Deleted. The goods are back in stock.' : 'Entry deleted.'); onClose(); }); }}>
        <p>{whatOf(line)}, <strong className="tab-nums">{cash(Math.abs(line.amountMinor))}</strong>, {day(line.at)}.</p>
        {goods && now && <div className="rounded-lg bg-page p-3"><div className="font-medium">Goes back to stock</div><ul className="text-soft">{now.lines.map((l) => <li key={l.item.id}>{l.item.productName}{l.item.optionText && `, ${l.item.optionText}`} × {qty(l.qty, l.item.scale)}</li>)}</ul></div>}
        {goods && !!now?.paidMinor && <Notice>{cash(now.paidMinor)} was paid when these goods were taken. It stays on the khata as money received.</Notice>}{drawer && <DrawerNote minor={line.amountMinor} shift={!!shiftId} />}
        {off !== undefined && <p className="text-lg">After this: <strong className="tab-nums">{owesText(c.balanceMinor - off)}</strong></p>}
        <Field label="Reason">{(p) => <input {...p} data-autofocus className="input" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field><ErrorNote error={act.error} /><Button type="submit" look="bad" busy={act.busy} disabled={reason.trim().length < 3 || (drawer && !shiftId)}>Delete this entry</Button>
      </form>
    </Dialog>
  );
}
function EditDialog({ line, customer: c, onClose }: { line: KhataLine; customer: CustomerBrief; onClose: () => void }) {
  const shiftId = useDrawer(); const pays = line.type === 'PAYMENT'; const [amount, setAmount] = useState<number | null>(Math.abs(line.amountMinor)); const [way, setWay] = useState<'more' | 'less'>(line.amountMinor > 0 ? 'more' : 'less'); const [where, setWhere] = useState<Where>(line.online ? 'ONLINE' : line.receivedIn ?? 'OTHER'); const [via, setVia] = useState<OnlineViaT>(line.online?.via ?? 'EASYPAISA'); const [refNo, setRefNo] = useState(line.online?.ref ?? ''); const [note, setNote] = useState(line.reason); const [product, setProduct] = useState(line.productId ? { id: line.productId, name: line.items[0]?.name ?? '' } : null); const act = useAction(); const once = useOnce();
  const signed = (amount ?? 0) * (pays || way === 'less' ? -1 : 1); const cashWas = line.receivedIn === 'DRAWER' ? -line.amountMinor : 0; const cashNow = pays && where === 'DRAWER' ? (amount ?? 0) : 0; const drawer = line.receivedIn === 'DRAWER' || (pays && where === 'DRAWER');
  const save = () => act.run(async () => { await once((key) => api.post(`/khata/entries/${line.id}/edit`, { amountMinor: signed, note: note.trim(), ...(pays ? paidHow(where, via, refNo) : {}), productId: product?.id ?? null, shiftId: drawer ? shiftId : null }, { key })); toast('Khata updated.'); onClose(); });
  return (
    <Dialog title={`Edit ${line.number}`} onClose={onClose}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <p className="text-soft">{whatOf(line)} of {day(line.at)}. The new version takes its place, and the balance follows by itself.</p>
        {pays ? <><Segments label="How it was paid" value={where} onChange={setWhere} options={[['DRAWER', 'Cash in the drawer'], ['ONLINE', 'Online'], ['OTHER', 'Another way']]} />{where === 'ONLINE' && <OnlineFields via={via} onVia={setVia} refNo={refNo} onRef={setRefNo} />}</> : <Segments label="Direction" value={way} onChange={setWay} options={[['more', 'They owe the store'], ['less', line.type === 'OPENING' ? 'They paid in advance' : 'They owe less']]} />}
        <Field label="Amount">{(p) => <MoneyInput {...p} data-autofocus value={amount} onChange={setAmount} />}</Field><Field label={!pays ? 'Reason' : where === 'OTHER' ? 'How was it paid?' : 'Note (optional)'}>{(p) => <input {...p} className="input" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />}</Field>{!pays && <ProductField value={product} onChange={setProduct} />}
        {drawer && <DrawerNote minor={cashNow - cashWas} shift={!!shiftId} />}{!!amount && <p className="text-lg">After this: <strong className="tab-nums">{owesText(c.balanceMinor - line.amountMinor + signed)}</strong></p>}
        <ErrorNote error={act.error} /><Button type="submit" look="main" busy={act.busy} disabled={!amount || (drawer && !shiftId) || ((!pays || where === 'OTHER') && !note.trim())}>Save the change</Button>
      </form>
    </Dialog>
  );
}
function DeleteKhataDialog({ v, onClose, onDone }: { v: KhataView; onClose: () => void; onDone: () => void }) {
  const shiftId = useDrawer(); const [reason, setReason] = useState(MISTAKE); const act = useAction(); const once = useOnce(); const many = v.khatas.length > 1; const name = many ? `khata ${v.no}` : 'the khata'; const drawer = v.lines.filter((l) => l.receivedIn === 'DRAWER'); const paid = drawer.reduce((a, l) => a - l.amountMinor, 0); const n = v.khatas.find((k) => k.no === v.no)!.entries;
  return (
    <Dialog title={`Delete ${name} of ${v.customer.name}?`} onClose={onClose}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void act.run(async () => { await once((key) => api.post(`/khata/${v.customer.id}/delete`, { khata: v.no, reason: reason.trim(), shiftId: drawer.length ? shiftId : null }, { key })); toast('Khata deleted. The goods are back in stock.'); onDone(); onClose(); }); }}>
        <Notice tone="warn" title={`${n === 1 ? 'Its one entry is' : `All ${n} entries are`} deleted`}>Goods go back to stock, and nothing in it counts any more: no goods, no payments, no old balance. To fix one mistake, delete or edit only that entry.</Notice><p>{v.customer.name} stays in your customers. You can still see what was deleted at the bottom of the khata.</p>
        {v.lines.some((l) => l.type === 'SALE' && l.items.reduce((n, x) => n + x.totalMinor, 0) > l.amountMinor) && <Notice>Some goods were partly paid when they were taken. That money stays on the khata as received, to use later or give back.</Notice>}{drawer.length > 0 && <DrawerNote minor={-paid} shift={!!shiftId} />}
        <Field label="Reason">{(p) => <input {...p} data-autofocus className="input" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field><ErrorNote error={act.error} /><Button type="submit" look="bad" busy={act.busy} disabled={reason.trim().length < 3 || (drawer.length > 0 && !shiftId)}>Delete {name}</Button>
      </form>
    </Dialog>
  );
}
/** What no longer counts, so everyone can see what was changed and by whom. */
const Deleted = ({ list }: { list: KhataDeleted[] }) => (
  <details className="panel overflow-hidden" data-testid="khata-deleted"><summary className="min-h-11 cursor-pointer px-4 py-3 font-semibold">Deleted and edited entries ({list.length})</summary><Table caption="Deleted entries" rows={list} id={(l) => l.id} empty="" cols={[
    { key: 'a', label: 'Date', cell: (l) => dateTime(l.at) }, { key: 'w', label: 'What it was', cell: (l) => <><span className="line-through">{whatOf({ ...l, reversalOf: null })}</span> <span className="code text-soft">{l.number}</span><Goods l={l} /></> }, { key: 'm', label: 'Amount', num: true, cell: (l) => <span className="line-through">{money(l.amountMinor)}</span> },
    { key: 'b', label: 'What happened', cell: (l) => <>{l.edited ? 'Edited' : 'Deleted'} by {l.byName}, {dateTime(l.deletedAt)}{l.reason && l.reason !== 'Edited' && <span className="block text-soft">{l.reason}</span>}</> },
  ]} /></details>
);

/* ---------- A second khata ---------- */
/** For a khata that is full. What they owe stays as it is; new goods go on the new khata. */
export function NewKhataDialog({ customer: c, onClose, onDone }: { customer: CustomerBrief; onClose: () => void; onDone?: () => void }) {
  const manage = useCan()('credit.manage'); const [note, setNote] = useState(''); const [limit, setLimit] = useState<number | null>(c.limitMinor); const act = useAction(); const once = useOnce(); const next = c.khataNo + 1;
  const save = () => act.run(async () => { await once((key) => api.post(`/khata/${c.id}/start`, { note: note.trim(), ...(manage && limit !== null && limit !== c.limitMinor ? { limitMinor: limit } : {}) }, { key })); toast(`Khata ${next} started for ${c.name}.`); onDone?.(); onClose(); });
  return (
    <Dialog title={`Start khata ${next} for ${c.name}`} onClose={onClose}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <p>New goods go on khata {next}. Khata {c.khataNo} stays here with everything in it, and payments clear the oldest khata first.</p><div className="rounded-lg bg-page p-3">{c.name} {owesText(c.balanceMinor)}. This does not change.</div>
        {manage && <Field label="Limit for this customer" hint="The most they may owe on all their khata together.">{(p) => <MoneyInput {...p} value={limit} onChange={setLimit} />}</Field>}
        <Field label="Note (optional)">{(p) => <input {...p} data-autofocus className="input" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />}</Field><ErrorNote error={act.error} /><Button type="submit" look="main" busy={act.busy} disabled={manage && limit === null}>Start khata {next}</Button>
      </form>
    </Dialog>
  );
}

/* ---------- One customer's khata, shown at the till and in the back office ---------- */
const FEW = 12;
/** What they have taken, item by item, and what is left of it in the shop. */
function Products({ v }: { v: KhataView }) {
  const [all, setAll] = useState(false); const [find, setFind] = useState(''); const many = v.products.length > FEW; const words = find.trim().toLowerCase().split(/\s+/); const hits = many && find.trim() ? v.products.filter((p) => { const t = `${p.name} ${p.optionText} ${p.sku}`.toLowerCase(); return words.every((w) => t.includes(w)); }) : v.products; const rows = all ? hits : hits.slice(0, FEW);
  return (
    <section className="panel overflow-hidden" data-testid="khata-products"><div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"><h2>Products taken{v.khatas.length > 1 && ` on khata ${v.no}`}</h2>{many && <input aria-label="Find a product on this khata" className="input max-w-64" placeholder="Name, color or code" value={find} onChange={(e) => setFind(e.target.value)} />}</div>
      <Table<KhataProduct> caption="Products taken" rows={rows} id={(p) => `${p.variantId ?? p.name}${p.sku}`} empty="No product matches" cols={[
        { key: 'n', label: 'Product', cell: (p) => <><div className="font-medium">{p.name}</div><div className="text-soft">{p.optionText} <span className="code">{p.sku}</span></div></> }, { key: 'q', label: 'Quantity', num: true, cell: (p) => (p.qty ? qtyText(p) : '') }, { key: 't', label: 'Amount', num: true, cell: (p) => money(p.totalMinor) },
        { key: 'a', label: 'Last taken', cell: (p) => dateTime(p.lastAt) }, { key: 's', label: 'In stock now', num: true, cell: (p) => (p.inStock === null ? '' : <span className={p.inStock <= 0 ? 'text-bad' : ''}>{qty(p.inStock, p.scale)}</span>) },
      ]} />{(hits.length > rows.length || v.moreProducts > 0) && <p className="flex flex-wrap items-center gap-3 px-4 py-3 text-soft">{hits.length > rows.length ? <Button small onClick={() => setAll(true)}>Show all {hits.length}</Button> : `${plural(v.moreProducts, 'more product')} in the report “Khata: products taken”.`}</p>}</section>
  );
}
export function KhataBook({ v, receipts, onShow, onGoods, onEditGoods }: { v: KhataView; /** Where receipts open, such as /cashier/receipts. */ receipts: string; /** Shows another khata of this customer; null is the newest. */ onShow: (no: number | null) => void; /** Starts giving this customer goods on khata. */ onGoods: () => void; /** Opens the goods of an entry to put them right. Without it they can only be deleted. */ onEditGoods?: (l: KhataLine) => void }) {
  const me = useMe(); const manage = useCan()('credit.manage'); const [open, setOpen] = useState<'pay' | 'new' | 'drop' | 'OPENING' | 'ADJUST' | null>(null); const [gone, setGone] = useState<KhataLine | null>(null); const [edit, setEdit] = useState<KhataLine | null>(null); const act = useAction(); const c = v.customer; const close = () => setOpen(null); const on = me.config.credit.enabled; const many = v.khatas.length > 1; const last = v.khatas.at(-1)!; const part = v.khatas.find((k) => k.no === v.no)!;
  const join = async () => { if (!(await ask(`Put khata ${last.no} back into khata ${last.no - 1}?`, `Its entries move to khata ${last.no - 1}. What ${c.name} owes does not change.`, 'Put it back'))) return; await act.run(async () => { await api.post(`/khata/${c.id}/join`, {}); onShow(null); toast(`Khata ${last.no} is part of khata ${last.no - 1} again.`); }); };
  return (
    <div className="space-y-4" data-testid="khata">
      <section className="panel flex flex-wrap items-end gap-x-8 gap-y-3 p-4">
        <div><div className="text-soft">{c.balanceMinor < 0 ? 'Paid in advance' : 'Owes now'}</div><div data-testid="khata-balance" className="text-3xl font-semibold tab-nums">{cash(Math.abs(c.balanceMinor))}</div></div>
        {v.overdueMinor > 0 && <div><div className="text-soft">Late</div><div className="text-xl font-semibold text-bad tab-nums">{cash(v.overdueMinor)}</div></div>}<div><div className="text-soft">Limit</div><div className="text-xl tab-nums">{cash(c.limitMinor)}</div></div>
        <div className="ml-auto flex flex-wrap gap-2">{on && <Button look="main" icon={<PackagePlus size={18} aria-hidden />} onClick={onGoods}>Add products</Button>}<Button look={on ? 'plain' : 'main'} onClick={() => setOpen('pay')}>Receive payment</Button>{on && last.entries > 0 && <Button icon={<BookPlus size={18} aria-hidden />} onClick={() => setOpen('new')}>New khata</Button>}{v.lines.length > 0 && <Button icon={<Printer size={18} aria-hidden />} onClick={() => act.run(() => printNode(<Statement v={v} store={me.config.store.name} />))}>Print khata</Button>}{manage && <><Button onClick={() => setOpen('OPENING')}>Old balance</Button><Button onClick={() => setOpen('ADJUST')}>Correct</Button></>}</div>
      </section>
      <ErrorNote error={act.error} />
      {many && <section className="panel space-y-3 p-4" data-testid="khatas"><Segments label="Which khata" value={String(v.no)} onChange={(k) => onShow(Number(k) === last.no ? null : Number(k))} options={v.khatas.map((k) => [String(k.no), <>Khata {k.no}{k.no === last.no && ' (in use)'} <span className="ml-1 font-normal tab-nums">{k.openMinor ? money(k.openMinor) : k.entries ? 'paid' : 'empty'}</span></>])} />
        <div className="flex flex-wrap items-center justify-between gap-3"><p>{part.startedAt && <>Started {dateTime(part.startedAt)} by {part.byName}{part.note && `, “${part.note}”`}. </>}Goods and old balances <span className="tab-nums">{cash(part.takenMinor)}</span>, still to pay <strong className="tab-nums">{cash(part.openMinor)}</strong>.</p>{manage && v.no === last.no && <Button small look="quiet" busy={act.busy} onClick={() => void join()}>Join with khata {last.no - 1}</Button>}</div></section>}
      {v.products.length > 0 && <Products key={v.no} v={v} />}
      {v.bills.length > 0 && <section className="panel overflow-hidden"><h2 className="px-4 py-3">Still to pay{many && ` on khata ${v.no}`}</h2><Table caption="Open bills" rows={v.bills} id={(b) => b.id} empty="" cols={[{ key: 'n', label: 'Number', cell: (b) => (b.saleId ? <Link className="linkish code" to={`${receipts}/${b.saleId}`}>{b.number}</Link> : <span className="code">{b.number}</span>) }, { key: 'a', label: 'Date', cell: (b) => dateTime(b.at) }, { key: 'd', label: 'Pay by', cell: (b) => <>{day(b.dueOn)} {b.lateDays > 0 && <Badge tone="bad">{plural(b.lateDays, 'day')} late</Badge>}</> }, { key: 't', label: 'Amount', num: true, cell: (b) => money(b.amountMinor) }, { key: 'o', label: 'Still open', num: true, cell: (b) => <strong>{money(b.openMinor)}</strong> }]} /></section>}
      <section className="panel overflow-hidden"><h2 className="px-4 py-3">{many ? `Khata ${v.no} entries` : 'Khata entries'}</h2><Table caption="Khata entries" rows={v.lines} id={(l) => l.id} empty={many ? `Nothing on khata ${v.no} yet. New goods go here.` : 'Nothing on this khata yet'} cols={[
        { key: 'a', label: 'Date and number', className: 'whitespace-nowrap', cell: (l) => <><div>{dateTime(l.at)}</div>{l.saleId ? <Link className="linkish code" to={`${receipts}/${l.saleId}`}>{l.number}</Link> : <span className="code text-soft">{l.number}</span>}</> },
        { key: 'w', label: 'What', cell: (l) => <div className="min-w-40">{whatOf(l)} <span className="text-soft">by {l.actorName}</span>{l.was && <span className="block text-soft">Edited by {l.was.byName}, {day(l.was.at)}{l.was.amountMinor !== l.amountMinor && <>, was <span className="tab-nums">{money(l.was.amountMinor)}</span></>}</span>}{l.reason && <span className="block text-soft">{l.reason}</span>}<Goods l={l} /></div> },
        { key: 'm', label: 'Amount', num: true, cell: (l) => <span className={l.amountMinor < 0 ? 'text-ok' : ''}>{l.amountMinor > 0 ? '+' : ''}{money(l.amountMinor)}</span> }, { key: 't', label: 'Balance', num: true, cell: (l) => money(l.balanceMinor) },
{ key: 'x', label: '', cell: (l) => <span className="flex justify-end gap-1">{!l.saleId && <Button small look="quiet" aria-label={`Print ${l.number}`} icon={<Printer size={18} aria-hidden />} onClick={() => act.run(() => printSlip(l.id, me.config.receipt.width))} />}{manage && l.edit && <>{(l.edit === 'AMOUNT' || onEditGoods) && <Button small look="quiet" aria-label={`Edit ${l.number}`} icon={<Pencil size={17} aria-hidden />} onClick={() => (l.edit === 'GOODS' ? onEditGoods!(l) : setEdit(l))}>Edit</Button>}<Button small look="quiet" aria-label={`Delete ${l.number}`} icon={<Trash2 size={17} aria-hidden />} onClick={() => setGone(l)}>Delete</Button></>}</span> },
      ]} />{v.more > 0 && <p className="px-4 py-3 text-soft">{plural(v.more, 'older entry', 'older entries')} not shown. The khata report has all of them.</p>}{v.no > 1 && <p className="border-t border-line px-4 py-3 text-soft">Khata {v.no} began with <span className="tab-nums">{cash(Math.abs(v.beforeMinor))}</span> {v.beforeMinor < 0 ? 'paid in advance' : `still to pay from ${v.no > 2 ? 'the earlier khata' : 'khata 1'}`}.</p>}</section>
      {v.deleted.length > 0 && <Deleted list={v.deleted} />}
      {manage && part.entries > 0 && <div className="flex justify-end"><Button look="bad" small icon={<Trash2 size={17} aria-hidden />} onClick={() => setOpen('drop')}>Delete {many ? `khata ${v.no}` : 'this khata'}</Button></div>}
      {open === 'pay' && <PaymentDialog customer={c} onClose={close} />}{open === 'new' && <NewKhataDialog customer={c} onClose={close} onDone={() => onShow(null)} />}{(open === 'OPENING' || open === 'ADJUST') && <EntryDialog customer={c} type={open} onClose={close} />}{open === 'drop' && <DeleteKhataDialog v={v} onClose={close} onDone={() => onShow(null)} />}{gone && <DeleteDialog line={gone} customer={c} onClose={() => setGone(null)} />}{edit && <EditDialog line={edit} customer={c} onClose={() => setEdit(null)} />}
    </div>
  );
}
