import { qtyScaleHint } from './text.ts';
import type { HoldRow, VariantBrief } from '@pos/contracts';
import { Pause, Trash2, UserPlus } from 'lucide-react';
import { useState } from 'react';
import { ApiError, api, qs } from '../lib/api.ts';
import { cash, dateTime, money, percent, plural, qty } from '../lib/format.ts';
import { useAction, useDebounced, useGet, useOnce } from '../lib/query.ts';
import { useMe } from '../lib/session.tsx';
import { DecimalInput, Field, MoneyInput, PercentInput } from '../ui/fields.tsx';
import { Button, Dialog, Empty, ErrorNote, Loaded, Notice, Segments, Spinner, ask, toast } from '../ui/kit.tsx';
import { owesText } from '../ui/khata.tsx';
import { StockText } from './Picker.tsx';
import { boxPrice, toInput, useTill, type CartState, type Customer, type Discount, type Line, type ServerQuote } from './state.tsx';

/* ---------- One cart line ---------- */
export function DiscountFields({ value, onChange, label }: { value: Discount; onChange: (d: Discount, bad: boolean) => void; label: string }) {
  const [type, setType] = useState<'PERCENT' | 'FIXED'>(value?.type ?? 'PERCENT');
  const set = (v: number | null, bad?: string) => onChange(v ? { type, value: v } : null, !!bad);
  return (
    <Field label={label}>
      {(p) => (
        <div className="flex gap-2">
          <Segments label="Kind of discount" value={type} onChange={(t) => { setType(t); onChange(null, false); }} options={[['PERCENT', '%'], ['FIXED', 'Amount']]} />
          <div className="flex-1" key={type}>{type === 'PERCENT' ? <PercentInput {...p} value={value?.value ?? null} onChange={set} /> : <MoneyInput {...p} value={value?.value ?? null} onChange={set} />}</div>
        </div>
      )}
    </Field>
  );
}
export function LineDialog({ line, onClose }: { line: Line; onClose: () => void }) {
  const t = useTill(); const { discounts } = useMe().config;
  const [d, setD] = useState({ qty: line.qty as number | null, note: line.note, discount: line.discount, overrideMinor: line.overrideMinor, feeMinor: line.feeMinor as number | null, reason: t.cart.reason }); const [bad, setBad] = useState<Record<string, boolean>>({});
  const mark = (k: string, b: unknown) => setBad((x) => ({ ...x, [k]: !!b }));
  const save = () => { t.setLine(line.lineId, { qty: d.qty!, note: d.note.trim(), discount: d.discount, overrideMinor: d.overrideMinor, feeMinor: d.feeMinor ?? 0 }); t.set({ reason: d.reason.trim() }); onClose(); };
  const wrongQty = d.qty === null || d.qty <= 0 || d.qty % line.item.step !== 0; const inBox = line.box ? line.item.boxQty : null;
  return (
    <Dialog title={line.item.productName} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button look="main" disabled={wrongQty || Object.values(bad).some(Boolean) || (d.overrideMinor !== null && !d.reason.trim())} onClick={save}>Update line</Button></>}>
      <div className="space-y-4">
        <p className="text-soft">{line.item.optionText} <span className="code">{line.item.sku}</span></p>
        {line.item.tracking === 'SERIAL' ? <p>Serial: <span className="code">{line.serials.join(', ')}</span></p> : inBox ? <Field label={`Boxes of ${qty(inBox, line.item.scale)}`} error={wrongQty && d.qty !== null ? 'Enter a whole number of boxes.' : undefined}>{(p) => <DecimalInput {...p} scale={0} value={d.qty === null ? null : d.qty / inBox} onChange={(n) => setD({ ...d, qty: n === null ? null : n * inBox })} />}</Field>
          : <Field label="Quantity" hint={qtyScaleHint(line.item)} error={wrongQty && d.qty !== null ? 'Enter a quantity this item can be sold in.' : undefined}>{(p) => <DecimalInput {...p} scale={line.item.scale} value={d.qty} onChange={(qty) => setD({ ...d, qty })} />}</Field>}
        <DiscountFields label="Discount on this line" value={d.discount} onChange={(discount, b) => { setD({ ...d, discount }); mark('discount', b); }} />
        <p className="-mt-2 text-soft">You can give up to {percent(discounts.cashierMaxBps)} without approval.</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Change the price" hint={`Catalog price ${money(line.item.priceMinor)}`}>{(p) => <MoneyInput {...p} value={d.overrideMinor} onChange={(overrideMinor, b) => { setD({ ...d, overrideMinor }); mark('price', b); }} />}</Field>
          <Field label="Service charge" hint="Alteration, engraving, gift wrap">{(p) => <MoneyInput {...p} value={d.feeMinor || null} onChange={(feeMinor, b) => { setD({ ...d, feeMinor }); mark('fee', b); }} />}</Field>
        </div>
        {d.overrideMinor !== null && <Field label="Reason for the new price">{(p) => <input {...p} className="input" value={d.reason} onChange={(e) => setD({ ...d, reason: e.target.value })} />}</Field>}
        <Field label="Note on the receipt">{(p) => <input {...p} className="input" maxLength={200} value={d.note} onChange={(e) => setD({ ...d, note: e.target.value })} />}</Field>
      </div>
    </Dialog>
  );
}
export function CartDialog({ onClose }: { onClose: () => void }) {
  const t = useTill(); const [d, setD] = useState({ orderDiscount: t.cart.orderDiscount, coupon: t.cart.coupon, note: t.cart.note }); const [bad, setBad] = useState(false);
  return (
    <Dialog title="Discount, coupon and note" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button look="main" disabled={bad} onClick={() => { t.set({ ...d, coupon: d.coupon.trim(), note: d.note.trim() }); onClose(); }}>Apply</Button></>}>
      <div className="space-y-4">
        <DiscountFields label="Discount on the whole cart" value={d.orderDiscount} onChange={(orderDiscount, b) => { setD({ ...d, orderDiscount }); setBad(b); }} />
        <Field label="Coupon code">{(p) => <input {...p} className="input" autoCapitalize="characters" maxLength={40} value={d.coupon} onChange={(e) => setD({ ...d, coupon: e.target.value })} />}</Field>
        <Field label="Note on the receipt">{(p) => <input {...p} className="input" maxLength={300} value={d.note} onChange={(e) => setD({ ...d, note: e.target.value })} />}</Field>
      </div>
    </Dialog>
  );
}
export function SerialDialog({ item, onDone, onClose }: { item: VariantBrief; onDone: (serial: string) => void; onClose: () => void }) {
  const [v, setV] = useState('');
  return (
    <Dialog title="Serial number" onClose={onClose}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (v.trim()) onDone(v.trim()); }}>
        <p>{item.productName} {item.optionText} <span className="code text-soft">{item.sku}</span></p>
        <Field label="Scan or type the serial of this unit">{(p) => <input {...p} data-autofocus className="input code" autoComplete="off" value={v} onChange={(e) => setV(e.target.value)} />}</Field>
        <Button type="submit" look="main" disabled={!v.trim()}>Add to cart</Button>
      </form>
    </Dialog>
  );
}

/* ---------- Customer ---------- */
export function CustomerDialog({ onClose }: { onClose: () => void }) {
  const t = useTill(); const [q, setQ] = useState(''); const term = useDebounced(q.trim()); const [adding, setAdding] = useState(false);
  const found = useGet<Customer[]>(term.length >= 2 ? `/customers/search${qs({ q: term })}` : null, ['customers', 'receivables']);
  const pick = (customer: Customer) => { t.set({ customer }); onClose(); };
  if (adding) return <NewCustomer start={q} onDone={pick} onClose={() => setAdding(false)} />;
  return (
    <Dialog title="Customer" onClose={onClose} footer={<>{t.cart.customer && <Button className="mr-auto" look="bad" onClick={() => { t.set({ customer: null }); onClose(); }}>Remove {t.cart.customer.name}</Button>}<Button icon={<UserPlus size={18} aria-hidden />} onClick={() => setAdding(true)}>New customer</Button></>}>
      <Field label="Name or phone">{(p) => <input {...p} data-autofocus className="input" autoComplete="off" value={q} onChange={(e) => setQ(e.target.value)} />}</Field>
      <div className="mt-3 min-h-40">
        {term.length < 2 ? <p className="text-soft">Type at least two letters or four digits of the phone number.</p> : <Loaded q={found}>{(l) => l.length ? <ul className="divide-y divide-[#e8edeb]">{l.map((c) => <li key={c.id}><button type="button" className="flex min-h-14 w-full items-center justify-between gap-3 rounded px-2 text-left hover:bg-page" onClick={() => pick(c)}><span className="font-medium">{c.name}{c.priceList && <span className="ml-2 font-normal text-soft">{c.priceList}</span>}</span><span className="text-right"><span className="block text-soft tab-nums">{c.phone}</span>{!!c.balanceMinor && <span className="block text-[0.93rem] font-medium tab-nums">{owesText(c.balanceMinor)}</span>}</span></button></li>)}</ul> : <Empty title={`No customer matches “${term}”`}>Add them as a new customer.</Empty>}</Loaded>}
      </div>
    </Dialog>
  );
}
function NewCustomer({ start, onDone, onClose }: { start: string; onDone: (c: Customer) => void; onClose: () => void }) {
  const digits = /^[\d\s+-]+$/.test(start.trim()); const [f, setF] = useState({ name: digits ? '' : start.trim(), phone: digits ? start.trim() : '' }); const act = useAction(); const once = useOnce();
  const same = act.error?.code === 'CUSTOMER_EXISTS' ? (act.error.details as { customer: Customer }).customer : null;
  return (
    <Dialog title="New customer" onClose={onClose}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void act.run(async () => onDone(await once((key) => api.post<Customer>('/customers/quick', f, { key })))); }}>
        <Field label="Name">{(p) => <input {...p} data-autofocus className="input" autoComplete="off" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />}</Field>
        <Field label="Phone (optional)">{(p) => <input {...p} className="input" inputMode="tel" autoComplete="off" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />}</Field>
        {same ? <Notice tone="warn" title="This phone number is already saved" actions={<Button small onClick={() => onDone(same)}>Use {same.name}</Button>} /> : <ErrorNote error={act.error} />}
        <div className="flex gap-2"><Button type="submit" look="main" busy={act.busy} disabled={!f.name.trim()}>Save and attach</Button><Button onClick={onClose}>Back</Button></div>
      </form>
    </Dialog>
  );
}

/* ---------- Held carts ---------- */
export function HoldDialog({ onClose }: { onClose: () => void }) {
  const t = useTill(); const [nickname, setN] = useState(t.cart.hold?.nickname ?? ''); const act = useAction(); const once = useOnce();
  return (
    <Dialog title="Hold this cart" onClose={onClose}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void act.run(async () => { const h = await once((key) => api.post<{ ref: string }>('/holds', { cart: toInput(t.cart), nickname: nickname.trim(), holdId: t.cart.hold?.id ?? null }, { key })); t.clear(); toast(`Held as ${h.ref}.`); onClose(); }); }}>
        <Field label="Name to recognise it by (optional)" hint="Holding a cart does not reserve its stock.">{(p) => <input {...p} data-autofocus className="input" maxLength={60} placeholder="Blue jacket, back in ten minutes" value={nickname} onChange={(e) => setN(e.target.value)} />}</Field>
        <ErrorNote error={act.error} />
        <Button type="submit" look="main" busy={act.busy} icon={<Pause size={18} aria-hidden />}>Hold cart</Button>
      </form>
    </Dialog>
  );
}
interface Claimed { id: string; ref: string; nickname: string; cart: { lines: { lineId: string; variantId: string; qty: number; note: string; feeMinor: number; discount: Discount; overrideMinor: number | null; serials: string[]; box?: boolean }[]; coupon: string | null; orderDiscount: Discount; reason: string; note: string }; totalWhenHeld: number; items: VariantBrief[]; customer: Customer | null }
export function HoldsDialog({ onClose }: { onClose: () => void }) {
  const t = useTill(); const me = useMe(); const list = useGet<HoldRow[]>('/holds', ['holds']); const act = useAction(); const busyCart = t.cart.lines.length > 0;
  const resume = (h: HoldRow) => act.run(async () => {
    const c = await api.post<Claimed>(`/holds/${h.id}/claim`); const items = new Map(c.items.map((i) => [i.id, i])); const notes: string[] = [];
    const lines: Line[] = c.cart.lines.flatMap((l) => { const item = items.get(l.variantId); if (!item) { notes.push('An item is no longer in the catalog and was left out.'); return []; } if (!item.active) notes.push(`${item.sku} is no longer for sale. Remove it to continue.`); return [{ lineId: l.lineId, item, qty: l.qty, note: l.note, feeMinor: l.feeMinor, discount: l.discount, overrideMinor: l.overrideMinor, serials: l.serials, ...(l.box && item.boxQty && l.qty % item.boxQty === 0 ? { box: true } : {}) }]; });
    const next: CartState = { lines, customer: c.customer, coupon: c.cart.coupon ?? '', orderDiscount: c.cart.orderDiscount, reason: c.cart.reason, note: c.cart.note, hold: { id: c.id, ref: c.ref, nickname: c.nickname }, resumed: [], exchange: null, khataFor: null };
    if (lines.length) try {
      const q = await api.post<ServerQuote>('/quotes', { cart: toInput(next), holdId: c.id });
      for (const s of q.shortages) notes.push(`${s.sku}: ${s.available} available now, ${s.requested} in this cart.`);
      if (q.totals.totalMinor !== c.totalWhenHeld) notes.push(`The total was ${cash(c.totalWhenHeld)} when held. It is ${cash(q.totals.totalMinor)} now.`);
    } catch (e) { if (e instanceof ApiError) notes.push(e.message); }
    t.set({ ...next, resumed: notes }); t.finish(null); onClose(); if (!notes.length) toast(`${c.ref} is back. Prices and stock have not changed.`);
  });
  return (
    <Dialog title="Held carts" onClose={onClose} wide>
      {busyCart && <Notice tone="info" className="mb-3">Hold or clear the current cart before resuming another.</Notice>}<ErrorNote error={act.error} className="mb-3" />
      <Loaded q={list}>{(l) => l.length ? (
        <ul className="divide-y divide-[#e8edeb]">{l.map((h) => (
          <li key={h.id} className="flex flex-wrap items-center gap-3 py-2.5">
            <div className="min-w-0 flex-1"><div className="font-semibold">{h.nickname || h.ref}{h.nickname && <span className="code ml-2 font-normal text-soft">{h.ref}</span>}</div><div className="text-soft">{plural(h.lines, 'line')}, held by {h.ownerId === me.user.id ? 'you' : h.ownerName}, {dateTime(h.createdAt)}</div></div>
            <span className="font-semibold tab-nums">{money(h.totalMinor)}</span>
            <Button look="main" disabled={busyCart} busy={act.busy} onClick={() => void resume(h)}>Resume</Button>
            <Button look="quiet" aria-label={`Delete ${h.ref}`} icon={<Trash2 size={18} aria-hidden />} onClick={async () => { if (await ask('Delete this held cart?', `${h.nickname || h.ref} will be removed. Nothing was sold.`, 'Delete', true)) await act.run(async () => { await api.post(`/holds/${h.id}/discard`); await list.refetch(); }); }} />
          </li>))}</ul>) : <Empty title="No held carts">Hold a cart to serve someone else and come back to it.</Empty>}</Loaded>
    </Dialog>
  );
}

/* ---------- Price check, unknown codes, help ---------- */
export function PriceCheck({ clean, onClose }: { clean: (s: string) => string; onClose: () => void }) {
  const [code, setCode] = useState(''); const [item, setItem] = useState<VariantBrief | null>(null); const act = useAction(); const t = useTill();
  return (
    <Dialog title="Price check" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); const c = clean(code); setCode(''); if (c) void act.run(async () => { setItem(null); setItem(await api.get<VariantBrief>(`/catalog/resolve${qs({ code: c })}`)); }); }}>
        <Field label="Scan or type a code" hint="Nothing is added to the cart.">{(p) => <input {...p} data-autofocus className="input code" autoComplete="off" value={code} onChange={(e) => setCode(e.target.value)} />}</Field>
      </form>
      <div className="mt-4 min-h-32" aria-live="polite">
        {act.busy && <Spinner label="Looking up" />}<ErrorNote error={act.error} />
        {item && <div className="rounded-lg bg-page p-4"><div className="text-lg font-semibold">{item.productName}</div><div>{item.optionText}</div><div className="code text-soft">{item.sku}</div><div className="my-2 text-3xl font-semibold tab-nums">{cash(item.priceMinor)}</div>{item.boxQty && <div className="mb-1 tab-nums">Box of {qty(item.boxQty, item.scale)}: {cash(boxPrice(item))}</div>}<StockText v={item} />{item.tracking !== 'SERIAL' && item.available > 0 && <div className="mt-3"><Button onClick={() => { const r = t.add(item); if (r.ok) { toast(`${item.sku} added.`); onClose(); } else toast(r.message, 'bad'); }}>Add to cart</Button></div>}</div>}
      </div>
    </Dialog>
  );
}
export function ReviewDialog({ code, onClose }: { code: string; onClose: () => void }) {
  const [note, setNote] = useState(''); const act = useAction();
  return (
    <Dialog title="Tell an admin about this code" onClose={onClose}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void act.run(async () => { await api.post('/catalog/review-requests', { code, note: note.trim() }); toast('Sent for review.'); onClose(); }); }}>
        <p>Code <strong className="code break-all">{code}</strong></p>
        <Field label="What is the item? (optional)">{(p) => <input {...p} data-autofocus className="input" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
        <ErrorNote error={act.error} /><Button type="submit" look="main" busy={act.busy}>Send for review</Button>
      </form>
    </Dialog>
  );
}
export function HelpDialog({ onClose }: { onClose: () => void }) {
  const { shortcuts: s, scanner } = useMe().config;
  const rows: [string, string][] = [[s.search, 'Search products'], [s.quantity, 'Change the quantity of the last line'], [s.customer, 'Attach a customer'], [s.hold, 'Hold the cart'], [s.complete, 'Open the payment screen'], ['Esc', 'Close a window'], ['Backspace', 'Undo the last option in the picker'], ['Arrows', 'Move between options in the picker']];
  return (
    <Dialog title="Keys and scanning" onClose={onClose}>
      <dl className="divide-y divide-[#e8edeb]">{rows.map(([k, l]) => <div key={l} className="flex items-center gap-4 py-2"><dt className="w-28 flex-none"><kbd className="code rounded border border-line bg-page px-2 py-1">{k}</kbd></dt><dd>{l}</dd></div>)}</dl>
      <div className="mt-4 space-y-2 text-soft"><p>Scan at any time on the selling screen. The scanner should send {scanner.submitKey} after each code{scanner.prefix || scanner.suffix ? `, with “${scanner.prefix}” before and “${scanner.suffix}” after` : ''}.</p><p>A scan never confirms a payment. An admin can change these keys in Settings.</p></div>
    </Dialog>
  );
}
