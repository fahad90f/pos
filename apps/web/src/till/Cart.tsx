import { balanceRow, byVia, settled, type QuoteLine, type VariantBrief } from '@pos/contracts';
import { BookUser, Minus, Pause, Pencil, Percent, Plus, Trash2, Undo2, User, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { cash, money, percent, plural, qty } from '../lib/format.ts';
import { useCan, useMe } from '../lib/session.tsx';
import { DecimalInput } from '../ui/fields.tsx';
import { Button, Empty, Notice, Thumb, cx } from '../ui/kit.tsx';
import { owesText } from '../ui/khata.tsx';
import { ReceiptPanel, printReceipt } from '../ui/receipt.tsx';
import { useAction } from '../lib/query.ts';
import { CartDialog, LineDialog } from './dialogs.tsx';
import type { Open } from './Sell.tsx';
import { boxPrice, useCustomerNow, useTill, type Customer, type Line } from './state.tsx';

export const Key = ({ k }: { k: string }) => <kbd className="hidden rounded border border-current px-1 text-[0.78rem] opacity-85 xl:inline">{k}</kbd>;

/** What the customer in the cart owes at this moment, not when they were chosen. */
function CartKhata({ customer }: { customer: Customer }) {
  const { balanceMinor } = useCustomerNow(customer) ?? customer;
  return balanceMinor ? <div data-testid="cart-khata" className="flex-none border-b border-line bg-page px-3 py-1.5 text-[0.93rem]">{customer.name}: {owesText(balanceMinor)}</div> : null;
}
export function CartPane({ setOpen, online, onNext, onClear, onSerial, focusScan }: { setOpen: (o: Open) => void; online: boolean; onNext: () => void; onClear: () => void; onSerial: (v: VariantBrief) => void; focusScan: () => void }) {
  const t = useTill(); const { shortcuts } = useMe().config; const nav = useNavigate(); const { cart, quote } = t; const [edit, setEdit] = useState<string | null>(null); const [extras, setExtras] = useState(false); const list = useRef<HTMLUListElement>(null);
  // Bring the newest line into view without moving anything else.
  useEffect(() => { if (t.lastLine) list.current?.querySelector(`[data-line="${t.lastLine}"]`)?.scrollIntoView({ block: 'nearest' }); }, [t.lastLine, cart.lines.length]);
  if (t.finished) return <Finished onNext={onNext} />;
  const inCart = new Map<string, number>(); for (const l of cart.lines) inCart.set(l.item.id, (inCart.get(l.item.id) ?? 0) + l.qty);
  const q = quote.data; const byLine = new Map(q?.lines.map((l) => [l.lineId, l])); const totals = q?.totals; const badLine = quote.error && 'fields' in quote.error ? Number(/^lines\.(\d+)/.exec((quote.error.fields as { path: string }[])[0]?.path ?? '')?.[1] ?? -1) : -1;
  const line = cart.lines.find((l) => l.lineId === edit); const x = cart.exchange; const has = cart.lines.length > 0; const due = totals ? totals.totalMinor - (x?.creditMinor ?? 0) : null;
  return (
    <>
      <div className="flex flex-none items-center gap-1 border-b border-line px-3 py-1.5">
        <h2 className="mr-auto truncate">{x ? 'Exchange' : cart.hold ? cart.hold.nickname || cart.hold.ref : 'Cart'}</h2>
        <Button small look="quiet" className="min-h-11" icon={<User size={18} aria-hidden />} onClick={() => setOpen('customer')}><span className="max-w-28 truncate">{cart.customer?.name ?? 'Customer'}</span> <Key k={shortcuts.customer} /></Button>
        {has && !x && <Button small look="quiet" className="min-h-11" icon={<Pause size={18} aria-hidden />} onClick={() => setOpen('hold')}>Hold <Key k={shortcuts.hold} /></Button>}
        {has && <Button look="quiet" aria-label="Clear cart" icon={<Trash2 size={18} aria-hidden />} onClick={onClear} />}
      </div>
      {cart.customer && <CartKhata customer={cart.customer} />}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {x && <Notice className="m-3" title={`Returned goods from ${x.sale.number}: ${cash(x.creditMinor)}`} actions={<Button small icon={<X size={16} aria-hidden />} onClick={() => t.clear()}>Cancel exchange</Button>}>Add the replacement items. Nothing is recorded until you finish.</Notice>}
        {cart.resumed.length > 0 && <Notice tone="warn" className="m-3" title="Changed since this cart was held" actions={<Button small onClick={() => t.set({ resumed: [] })}>Got it</Button>}><ul className="list-disc pl-4">{cart.resumed.map((n) => <li key={n}>{n}</li>)}</ul></Notice>}
        {has ? <ul ref={list} data-testid="cart-lines">{cart.lines.map((l, i) => <CartLine key={l.lineId} l={l} left={l.item.available - inCart.get(l.item.id)!} q={byLine.get(l.lineId)} fresh={t.lastLine === l.lineId} short={q?.shortages.find((s) => s.variantId === l.item.id)?.available ?? null} bad={badLine === i ? quote.error!.message : null} onEdit={() => setEdit(l.lineId)} onMore={() => onSerial(l.item)} focusScan={focusScan} />)}</ul>
          : !x && <Empty title="The cart is empty">Scan an item or choose one from the products.<span className="mt-4 flex flex-wrap justify-center gap-2"><Button onClick={() => setOpen('holds')}>Held carts</Button><Button onClick={() => void nav('/cashier/receipts')}>Return an item</Button></span></Empty>}
      </div>
      {(has || x) && (
        <div className="flex-none border-t border-line px-4 pt-2.5 pb-3">
          {quote.error && badLine < 0 && <Notice tone="bad" className="mb-2">{quote.error.message}</Notice>}
          <div className={cx('space-y-0.5', !t.current && 'opacity-60')} aria-busy={!t.current}>
            {totals && (totals.discountMinor > 0 || totals.taxMinor > 0) && <Row a="Gross" b={money(totals.grossMinor)} />}
            {totals && totals.discountMinor > 0 && <Row a="Discounts" b={`-${money(totals.discountMinor)}`} />}
            {totals && totals.taxMinor > 0 && <Row a={`${q!.taxName}${q!.lines.some((l) => l.taxMode === 'INCLUSIVE') ? ' (included)' : ''}`} b={money(totals.taxMinor)} />}
            {x && <Row a="Returned goods" b={`-${money(x.creditMinor)}`} />}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-x-2">
            <Button small look="quiet" className="-ml-2.5 min-h-11" icon={<Percent size={17} aria-hidden />} onClick={() => setExtras(true)}>{cart.coupon ? `Coupon ${cart.coupon}` : 'Discount or coupon'}</Button>
            <div className="ml-auto text-right"><span className="mr-2 text-soft">{x && due !== null && due < 0 ? 'To give back' : 'Total'}</span><span data-testid="cart-total" className="text-2xl font-semibold whitespace-nowrap tab-nums">{due === null ? '–' : cash(Math.abs(due))}</span></div>
          </div>
          <Button look="main" data-testid="pay" className="mt-1.5 min-h-16 w-full justify-between! px-5! text-xl" disabled={!has || !online} onClick={() => setOpen('pay')}><span>{!online ? 'Waiting for connection' : x ? 'Finish exchange' : 'Pay'} <Key k={shortcuts.complete} /></span><span className="tab-nums">{due === null || !has ? '' : cash(Math.abs(due))}</span></Button>
        </div>
      )}
      {line && <LineDialog line={line} onClose={() => setEdit(null)} />}{extras && <CartDialog onClose={() => setExtras(false)} />}
    </>
  );
}
const Row = ({ a, b }: { a: string; b: string }) => <div className="flex justify-between text-soft"><span>{a}</span><span className="tab-nums">{b}</span></div>;

function CartLine({ l, left, q, fresh, short, bad, onEdit, onMore, focusScan }: { l: Line; /** Stock after this cart, counting every line of the same item. */ left: number; q: QuoteLine | undefined; fresh: boolean; short: number | null; bad: string | null; onEdit: () => void; onMore: () => void; focusScan: () => void }) {
  const t = useTill(); const v = l.item; const one = 10 ** v.scale; const inBox = l.box ? v.boxQty : null; const [n, again] = useState(0); const serial = v.tracking === 'SERIAL'; const step = inBox ?? (v.scale ? Math.max(v.step, 1) : one); const each = q?.unitPriceMinor ?? v.priceMinor;
  const by = (box: boolean) => { t.setLine(l.lineId, box ? { box, qty: v.boxQty! * Math.max(1, Math.round(l.qty / v.boxQty!)) } : { box }); again((k) => k + 1); };
  const change = (d: number) => { const next = l.qty + d; if (next <= 0) t.removeLine(l.lineId); else t.setLine(l.lineId, { qty: next }); };
  return (
    <li data-line={l.lineId} className={cx('border-b border-[#e8edeb] border-l-4 px-3 py-2.5', fresh ? 'border-l-accent' : 'border-l-transparent', (short !== null || bad) && 'bg-bad-wash')}>
      <div className="flex gap-2.5">
        <Thumb id={v.imageId} name={v.productName} size={40} />
        <div className="min-w-0 flex-1">
          <div className="flex justify-between gap-3"><span className="min-w-0 leading-snug font-semibold break-words">{v.productName}</span><span data-testid="line-total" className="flex-none font-semibold tab-nums">{q ? money(q.totalMinor) : '–'}</span></div>
          <div className="flex flex-wrap items-baseline gap-x-2.5 text-[0.93rem]">{v.optionText && <span className="break-words">{v.optionText}</span>}<span className="code break-all text-soft">{v.sku}</span></div>
          <div className="flex flex-wrap gap-x-2.5 text-[0.93rem] text-soft tab-nums"><span>{money(each)} each</span>{inBox && <span>{money(boxPrice(v, each))} a box</span>}{q && ['LIST', 'TIER', 'OVERRIDE'].includes(q.price.source) && <span>{q.price.detail}</span>}{!!q?.feeMinor && <span>{money(q.feeMinor)} service</span>}{!!q?.discountMinor && <span className="text-accent">-{money(q.discountMinor)} {q.promotionName ?? 'discount'}</span>}{!!q?.taxMinor && <span>{money(q.taxMinor)} tax ({percent(q.taxBps)})</span>}</div>
          {l.serials.length > 0 && <div className="text-[0.93rem] text-soft">Serial <span className="code">{l.serials.join(', ')}</span></div>}{l.note && <div className="text-[0.93rem] break-words text-soft">{l.note}</div>}
          {short === null && left >= 0 && <div data-testid="line-stock" className="text-[0.93rem] text-soft tab-nums">{qty(v.available, v.scale)} available, <strong className={cx('font-semibold', left ? 'text-ink' : 'text-warn')}>{qty(left, v.scale)} remaining</strong></div>}
          {short !== null && <div className="font-medium text-bad">{short <= 0 ? 'Sold out here now' : `Only ${qty(short, v.scale)} available`}</div>}{bad && <div className="font-medium text-bad">{bad}</div>}
        </div>
      </div>
      <div className="mt-1.5 flex items-center gap-1">
        {serial ? <Button small className="min-h-11" icon={<Plus size={17} aria-hidden />} onClick={onMore}>Another unit</Button> : <>
          <Button aria-label={`One less ${v.sku}`} icon={<Minus size={18} aria-hidden />} onClick={() => change(-step)} />
          <DecimalInput key={`${n}${inBox ? 'b' : ''}`} className="w-20" aria-label={`${inBox ? 'Boxes' : 'Quantity'} of ${v.sku}`} data-qty={l.lineId} scale={inBox ? 0 : v.scale} value={inBox ? l.qty / inBox : l.qty} onChange={(x) => { const next = x && inBox ? x * inBox : x; if (next && next % v.step === 0) t.setLine(l.lineId, { qty: next }); }} onBlur={() => again((k) => k + 1)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); (e.target as HTMLElement).blur(); focusScan(); } }} />
          <Button aria-label={`One more ${v.sku}`} icon={<Plus size={18} aria-hidden />} onClick={() => change(step)} />{v.boxQty ? <select className="input ml-1 w-auto!" aria-label={`Sell ${v.sku} by`} value={inBox ? 'box' : 'each'} onChange={(e) => by(e.target.value === 'box')}><option value="each">{v.unit === 'piece' ? 'Piece' : v.unit}</option><option value="box" disabled={!inBox && v.available < v.boxQty}>Box of {qty(v.boxQty, v.scale)}</option></select> : v.unit !== 'piece' && <span className="ml-1 text-soft">{v.unit}</span>}{inBox && <span className="ml-1 text-soft tab-nums">{plural(l.qty / 10 ** v.scale, v.unit)}</span>}</>}
        <span className="flex-1" />
        <Button small look="quiet" className="min-h-11" icon={<Pencil size={17} aria-hidden />} onClick={onEdit}>Edit</Button>
        <Button look="quiet" aria-label={`Remove ${v.sku}`} icon={<Trash2 size={18} aria-hidden />} onClick={() => t.removeLine(l.lineId)} />
      </div>
    </li>
  );
}
function Finished({ onNext }: { onNext: () => void }) {
  const { receipt: r, exchange } = useTill().finished!; const can = useCan(); const act = useAction(); const width = useMe().config.receipt.width; const nav = useNavigate(); const [more, setMore] = useState(false); const next = useRef<HTMLButtonElement>(null);
  useEffect(() => { next.current?.focus(); }, []);
  const onKhata = r.exchange?.creditMinor ?? 0; const sent = r.exchange?.online ?? null; const drawer = exchange ? exchange.differenceMinor - onKhata : 0; const big = exchange ? (drawer === 0 ? (onKhata ? 'No cash to settle' : 'Nothing to settle') : cash(Math.abs(drawer))) : cash(r.totals.totalMinor); // Cash and change have their own box above, except when part of it went on the khata.
  const rows = r.credit || onKhata || sent ? settled(r) : exchange ? (r.owedMinor ? [balanceRow(r.owedMinor)] : []) : settled(r).filter(([a]) => a !== 'Cash received' && a !== 'Change');
  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-5" data-testid="finished" role="status">
      <p className="font-medium text-ok">{exchange ? 'Exchange complete' : 'Sale complete'}</p>
      <p className="code text-soft" data-testid="sale-number">{r.number}</p>
      <div className="mt-3 text-soft">{exchange ? (drawer > 0 ? 'Difference collected' : drawer < 0 ? (sent ? `Sent back ${byVia(sent.via)}` : 'Give back') : onKhata ? 'Settled on khata' : 'Even swap') : 'Total'}</div><div className="text-3xl font-semibold tab-nums">{big}</div>
      {r.cashReceivedMinor !== null && !r.credit && <div className="mt-3 rounded-lg bg-page p-4"><div className="flex justify-between text-soft"><span>Cash received</span><span className="tab-nums">{money(r.cashReceivedMinor)}</span></div><div className="mt-1 flex items-baseline justify-between"><span className="font-medium">Change to give</span><span className="text-3xl font-semibold tab-nums">{cash(r.changeMinor)}</span></div></div>}
      {rows.length > 0 && <div className="mt-3 rounded-lg bg-page p-4" data-testid="finished-khata">{r.customerName && <div className="mb-1 font-semibold">{r.customerName}</div>}<dl className="space-y-1">{rows.map(([a, b, strong]) => <div key={a} className={cx('flex justify-between gap-3', strong ? 'text-lg font-semibold' : 'text-soft')}><dt>{a}</dt><dd className="tab-nums">{money(b)}</dd></div>)}</dl></div>}
      <div className="mt-5 grid gap-2"><Button ref={next} look="main" className="min-h-14 text-lg" onClick={onNext}>Next sale</Button><div className="grid grid-cols-2 gap-2"><Button busy={act.busy} onClick={() => act.run(() => printReceipt(r, width))}>Print receipt</Button><Button onClick={() => setMore(!more)} aria-expanded={more}>{more ? 'Hide receipt' : 'View or download'}</Button></div>{(!!r.credit || onKhata !== 0 || r.owedMinor !== 0) && r.customerId && can('credit.use') && <Button icon={<BookUser size={17} aria-hidden />} onClick={() => void nav(`/cashier/khata/${r.customerId}`)}>Open khata of {r.customerName}</Button>}<Button look="quiet" icon={<Undo2 size={17} aria-hidden />} onClick={() => void nav(`/cashier/receipts/${r.id}`)}>Open this receipt</Button></div>
      {act.error && <Notice tone="bad" className="mt-3" title="The sale is saved. Printing failed.">{act.error.message}</Notice>}
      {more && <div className="mt-4"><ReceiptPanel v={r} /></div>}
    </div>
  );
}
