import type { AdminVariantRow, Page as PageOf, Rec } from '@pos/contracts';
import { Printer, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { z } from 'zod';
import { api, qs } from '../lib/api.ts';
import { cash, count, dateTime, day, money, plural, qty } from '../lib/format.ts';
import { printNode } from '../lib/print.tsx';
import { useAction, useGet, useOnce } from '../lib/query.ts';
import { useMe } from '../lib/session.tsx';
import { Amount, DecimalInput, Field, Form, MoneyInput, Text, Tick } from '../ui/fields.tsx';
import { Badge, Button, Dialog, Empty, ErrorNote, Loaded, Notice, Segments, Tabs, ask, toast } from '../ui/kit.tsx';
import { Pager, Table } from '../ui/table.tsx';
import { ItemSearch, LocationSelect, Page, Select, named, useFilters, useHome, useLookups } from './common.tsx';
import { Name, STATES, type StockState } from './stock.tsx';

type Status = 'DRAFT' | 'ORDERED' | 'PARTIAL' | 'RECEIVED' | 'CLOSED' | 'CANCELLED';
const STATUS: Record<Status, [string, 'ok' | 'warn' | 'info']> = { DRAFT: ['Draft', 'info'], ORDERED: ['Ordered', 'warn'], PARTIAL: ['Part received', 'warn'], RECEIVED: ['Received', 'ok'], CLOSED: ['Closed', 'info'], CANCELLED: ['Cancelled', 'info'] };
interface PoRow { id: string; number: string; status: Status; supplierName: string; location: string; totalMinor: number; createdAt: string; expectedOn: string | null; lines: number; outstanding: number }
interface PoLine { id: string; variantId: string; sku: string; name: string; optionText: string; scale: number; unit: string; tracking: string; qty: number; accepted: number; rejected: number; outstanding: number; unitCostMinor: number }
interface Po { id: string; number: string; status: Status; supplierId: string; supplierName: string; locationId: string; location: string; note: string; expectedOn: string | null; createdAt: string; totalMinor: number; lines: PoLine[]; receipts: { id: string; number: string; at: string; supplierDoc: string; accepted: number; rejected: number; freightMinor: number; landedMinor: number }[] }
type Supplier = Rec<'suppliers'> & { openOrders: number };
const words = (t: string) => t.split(/[\n,]+/).map((x) => x.trim()).filter(Boolean);
const cost = (q: number, c: number, scale: number) => Math.round((q * c) / 10 ** scale);

export function Purchasing() {
  const f = useFilters(); const tab = f.get('tab', 'orders');
  return <Page title="Purchasing"><Tabs label="Purchasing" value={tab} onChange={(t) => f.set({ tab: t, supplierId: null })} tabs={[['orders', 'Orders'], ['suppliers', 'Suppliers'], ['returns', 'Returns to suppliers']]} />{tab === 'orders' ? <Orders /> : tab === 'suppliers' ? <Suppliers /> : <SupplierReturns />}</Page>;
}
function Orders() {
  const f = useFilters(); const nav = useNavigate(); const lk = useLookups(); const status = (f.get('status') || 'OPEN') as 'OPEN' | 'ALL'; const q = useGet<PageOf<PoRow>>(`/purchase-orders${qs({ status, supplierId: f.get('supplierId'), page: f.page, pageSize: 25 })}`, ['purchaseOrders', 'goodsReceipts']);
  return (
    <>
      <div className="flex flex-wrap items-end gap-3"><Segments label="Orders shown" value={status} onChange={(v) => f.set({ status: v })} options={[['OPEN', 'Not finished'], ['ALL', 'All']]} /><Select label="Supplier" any="All" value={f.get('supplierId')} onChange={(v) => f.set({ supplierId: v })} options={named(lk?.suppliers)} /><Button className="ml-auto" look="main" onClick={() => void nav('/admin/purchasing/new')}>New order</Button></div>
      <section className="panel overflow-hidden"><Loaded q={q}>{(r) => <><Table caption="Purchase orders" rows={r.items} id={(p) => p.id} onOpen={(p) => void nav(`/admin/purchasing/${p.id}`)} empty={status === 'OPEN' ? 'No open orders' : 'No orders yet'} cols={[{ key: 'n', label: 'Order', cell: (p) => <span className="code">{p.number}</span> }, { key: 's', label: 'Status', cell: (p) => <Badge tone={STATUS[p.status][1]}>{STATUS[p.status][0]}</Badge> }, { key: 'u', label: 'Supplier', cell: (p) => p.supplierName }, { key: 'd', label: 'Made', cell: (p) => dateTime(p.createdAt) }, { key: 'e', label: 'Expected', cell: (p) => (p.expectedOn ? day(p.expectedOn) : '') }, { key: 'l', label: 'Items', num: true, cell: (p) => count(p.lines) }, { key: 't', label: 'Total', num: true, cell: (p) => money(p.totalMinor) }]} />{r.total > 0 && <Pager {...r} onPage={(p) => f.set({ page: p })} noun="orders" />}</>}</Loaded></section>
    </>
  );
}

/* ---------- One order ---------- */
export function OrderPage() {
  const { id } = useParams(); const q = useGet<Po>(id === 'new' ? null : `/purchase-orders/${id}`, ['purchaseOrders', 'goodsReceipts'], { keep: false }); const [edit, setEdit] = useState(false);
  if (id === 'new') return <OrderEditor key="new" po={null} />;
  return <Loaded q={q}>{(p) => (edit && p.status === 'DRAFT' ? <OrderEditor key={p.id} po={p} onDone={() => { setEdit(false); void q.refetch(); }} /> : <OrderView p={p} onEdit={() => setEdit(true)} reload={() => void q.refetch()} />)}</Loaded>;
}
interface EditLine { variantId: string; sku: string; name: string; optionText: string; scale: number; qty: number | null; cost: number | null }
function OrderEditor({ po, onDone }: { po: Po | null; onDone?: () => void }) {
  const nav = useNavigate(); const lk = useLookups(); const home = useHome(); const f = useFilters(); const act = useAction(); const once = useOnce();
  const [supplier, setSupplier] = useState(po?.supplierId ?? f.get('supplierId')); const [loc, setLoc] = useState(po?.locationId ?? ''); const [due, setDue] = useState(po?.expectedOn ?? ''); const [note, setNote] = useState(po?.note ?? ''); const [lines, setLines] = useState<EditLine[]>(() => po?.lines.map((l) => ({ ...l, cost: l.unitCostMinor })) ?? []);
  const set = (id: string, p: Partial<EditLine>) => setLines((l) => l.map((x) => (x.variantId === id ? { ...x, ...p } : x))); const total = lines.reduce((a, l) => a + cost(l.qty ?? 0, l.cost ?? 0, l.scale), 0); const place = loc || home;
  // The reorder report opens a new order with its suggestions filled in.
  const [seeded, setSeeded] = useState(!!po); const seed = f.get('reorder'); const suggest = useGet<{ rows: { id: string; suggest: number }[] }>(!seeded && seed ? `/reports/reorder${qs({ locationId: place, pageSize: 200 })}` : null); const { run } = act;
  useEffect(() => { if (seeded || !suggest.data) return; setSeeded(true); const want = suggest.data.rows.slice(0, 100); void run(async () => { const rows = await Promise.all(want.map((r) => api.get<AdminVariantRow>(`/variants/${r.id}`))); setLines(rows.map((v) => { const need = Math.round(want.find((r) => r.id === v.id)!.suggest * 10 ** v.scale); return { variantId: v.id, sku: v.sku, name: v.productName, optionText: v.optionText, scale: v.scale, qty: need || null, cost: v.costMinor }; })); }); }, [seeded, suggest.data, run]);
  const save = () => act.run(async () => { const body = { supplierId: supplier, locationId: place, note, expectedOn: due || null, lines: lines.map((l) => ({ variantId: l.variantId, qty: l.qty, unitCostMinor: l.cost ?? 0 })) }; const r = po ? await api.patch<Po>(`/purchase-orders/${po.id}`, body) : await once((key) => api.post<Po>('/purchase-orders', body, { key })); toast(`${r.number} saved as a draft.`); if (onDone) onDone(); else await nav(`/admin/purchasing/${r.id}`, { replace: true }); });
  return (
    <Page title={po ? `Edit ${po.number}` : 'New order'} back={['/admin/purchasing', 'All orders']} actions={<>{onDone && <Button onClick={onDone}>Cancel</Button>}<Button look="main" busy={act.busy} disabled={!supplier || !lines.length || lines.some((l) => !l.qty)} onClick={() => void save()}>Save draft</Button></>}>
      <section className="panel flex flex-wrap items-end gap-3 p-4"><Select label="Supplier" any="Choose" value={supplier} onChange={setSupplier} options={named(lk?.suppliers)} /><LocationSelect label="Deliver to" value={place} onChange={setLoc} /><Field label="Expected on">{(p) => <input {...p} type="date" className="input" value={due} onChange={(e) => setDue(e.target.value)} />}</Field><Field label="Note" className="min-w-60 flex-1">{(p) => <input {...p} className="input" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />}</Field></section>
      {lk && !lk.suppliers.length && <Notice tone="warn">Add a supplier first, on the Suppliers tab of Purchasing.</Notice>}
      <ErrorNote error={act.error} />
      <section className="panel space-y-3 p-4"><div className="max-w-xl"><ItemSearch locationId={place} onPick={(v) => setLines((l) => (l.some((x) => x.variantId === v.id) ? l : [...l, { variantId: v.id, sku: v.sku, name: v.productName, optionText: v.optionText, scale: v.scale, qty: v.targetLevel > v.stock ? v.targetLevel - v.stock : null, cost: v.costMinor }]))} /></div>
        <Table caption="Order lines" rows={lines} id={(l) => l.variantId} empty={<Empty title="Add the items to order" />} cols={[{ key: 'n', label: 'Item', cell: (l) => <Name v={l} />, foot: 'Total' }, { key: 'q', label: 'Quantity', num: true, cell: (l) => <DecimalInput aria-label={`Quantity of ${l.sku}`} className="ml-auto w-28" scale={l.scale} value={l.qty} onChange={(v) => set(l.variantId, { qty: v })} /> }, { key: 'c', label: 'Unit cost', num: true, cell: (l) => <MoneyInput aria-label={`Unit cost of ${l.sku}`} className="ml-auto w-40" value={l.cost} onChange={(v) => set(l.variantId, { cost: v })} /> }, { key: 't', label: 'Line total', num: true, cell: (l) => money(cost(l.qty ?? 0, l.cost ?? 0, l.scale)), foot: cash(total) }, { key: 'x', label: '', cell: (l) => <Button look="quiet" aria-label={`Remove ${l.sku}`} icon={<Trash2 size={18} aria-hidden />} onClick={() => setLines(lines.filter((x) => x !== l))} /> }]} />
      </section>
    </Page>
  );
}
function OrderView({ p, onEdit, reload }: { p: Po; onEdit: () => void; reload: () => void }) {
  const act = useAction(); const me = useMe(); const [receive, setReceive] = useState(false); const step = (action: string, done: string) => act.run(async () => { await api.post(`/purchase-orders/${p.id}/status`, { action }); toast(done); reload(); });
  const print = () => void printNode(<div className="paper paper-A4"><h1>{me.config.store.name}</h1><p>{me.config.store.address}</p><h2 className="mt-4">Purchase order {p.number}</h2><p>To {p.supplierName}. Deliver to {p.location}{p.expectedOn && ` by ${day(p.expectedOn)}`}.</p>{p.note && <p>{p.note}</p>}<table className="mt-4 w-full"><thead><tr><th className="text-left">SKU</th><th className="text-left">Item</th><th className="text-right">Quantity</th><th className="text-right">Unit cost</th><th className="text-right">Total</th></tr></thead><tbody>{p.lines.map((l) => <tr key={l.id}><td>{l.sku}</td><td>{l.name} {l.optionText}</td><td className="text-right">{qty(l.qty, l.scale)}</td><td className="text-right">{money(l.unitCostMinor)}</td><td className="text-right">{money(cost(l.qty, l.unitCostMinor, l.scale))}</td></tr>)}</tbody></table><p className="mt-3 text-right font-semibold">Total {cash(p.totalMinor)}</p></div>);
  const open = p.status === 'ORDERED' || p.status === 'PARTIAL';
  return (
    <Page title={`Order ${p.number}`} sub={`${p.supplierName}, for ${p.location}${p.expectedOn ? `, expected ${day(p.expectedOn)}` : ''}`} back={['/admin/purchasing', 'All orders']} actions={<><Badge tone={STATUS[p.status][1]}>{STATUS[p.status][0]}</Badge><Button icon={<Printer size={18} aria-hidden />} onClick={print}>Print</Button>
      {p.status === 'DRAFT' && <><Button onClick={onEdit}>Edit</Button><Button look="main" busy={act.busy} onClick={() => void step('ORDER', 'Order placed.')}>Mark as ordered</Button></>}
      {open && <Button look="main" onClick={() => setReceive(true)}>Receive a delivery</Button>}
      {(p.status === 'DRAFT' || p.status === 'ORDERED') && <Button onClick={async () => { if (await ask('Cancel this order?', 'Nothing was received on it. The order stays in the list as cancelled.', 'Cancel order', true)) void step('CANCEL', 'Order cancelled.'); }}>Cancel order</Button>}
      {p.status === 'PARTIAL' && <Button onClick={async () => { if (await ask('Close this order?', 'The rest will no longer be expected. What was received stays in stock.', 'Close order')) void step('CLOSE', 'Order closed.'); }}>Close, no more coming</Button>}</>}>
      <ErrorNote error={act.error} />{p.note && <Notice>{p.note}</Notice>}
      <section className="panel overflow-hidden"><Table caption="Order lines" rows={p.lines} id={(l) => l.id} empty="" cols={[{ key: 'n', label: 'Item', cell: (l) => <Name v={l} />, foot: 'Total' }, { key: 'q', label: 'Ordered', num: true, cell: (l) => qty(l.qty, l.scale) }, { key: 'a', label: 'Received', num: true, cell: (l) => qty(l.accepted, l.scale) }, { key: 'r', label: 'Rejected', num: true, cell: (l) => (l.rejected ? qty(l.rejected, l.scale) : '') }, { key: 'o', label: 'Still to come', num: true, cell: (l) => (l.outstanding ? qty(l.outstanding, l.scale) : '') }, { key: 'c', label: 'Unit cost', num: true, cell: (l) => money(l.unitCostMinor) }, { key: 't', label: 'Total', num: true, cell: (l) => money(cost(l.qty, l.unitCostMinor, l.scale)), foot: cash(p.totalMinor) }]} /></section>
      <section className="panel overflow-hidden"><h2 className="px-4 py-3">Deliveries</h2><Table caption="Deliveries" rows={p.receipts} id={(g) => g.id} empty="Nothing received yet" cols={[{ key: 'n', label: 'Number', cell: (g) => <span className="code">{g.number}</span> }, { key: 'a', label: 'Received', cell: (g) => dateTime(g.at) }, { key: 'd', label: 'Supplier document', cell: (g) => g.supplierDoc }, { key: 'f', label: 'Freight', num: true, cell: (g) => (g.freightMinor ? money(g.freightMinor) : '') }, { key: 'l', label: 'Cost with freight', num: true, cell: (g) => money(g.landedMinor) }]} /></section>
      {receive && <Receive p={p} onClose={() => setReceive(false)} onDone={() => { setReceive(false); reload(); }} />}
    </Page>
  );
}
interface Got { accepted: number | null; rejected: number | null; why: string; cost: number | null; serials: string; lot: string; expiry: string }
function Receive({ p, onClose, onDone }: { p: Po; onClose: () => void; onDone: () => void }) {
  const [got, setGot] = useState<Record<string, Got>>(() => Object.fromEntries(p.lines.map((l) => [l.id, { accepted: l.outstanding, rejected: null, why: '', cost: l.unitCostMinor, serials: '', lot: '', expiry: '' }]))); const [doc, setDoc] = useState(''); const [freight, setFreight] = useState<number | null>(null); const act = useAction(); const once = useOnce(); const set = (id: string, x: Partial<Got>) => setGot((g) => ({ ...g, [id]: { ...g[id]!, ...x } }));
  const over = p.lines.filter((l) => (got[l.id]!.accepted ?? 0) > l.outstanding); const some = p.lines.some((l) => (got[l.id]!.accepted ?? 0) + (got[l.id]!.rejected ?? 0) > 0);
  const save = async () => {
    if (over.length && !(await ask('Receive more than was ordered?', `${plural(over.length, 'line')} would go above the order: ${over.slice(0, 5).map((l) => l.sku).join(', ')}.`, 'Receive anyway'))) return;
    await act.run(async () => { await once((key) => api.post(`/purchase-orders/${p.id}/receive`, { supplierDoc: doc, freightMinor: freight ?? 0, allowOver: over.length > 0, lines: p.lines.flatMap((l) => { const g = got[l.id]!; return (g.accepted ?? 0) + (g.rejected ?? 0) > 0 ? [{ poLineId: l.id, accepted: g.accepted ?? 0, rejected: g.rejected ?? 0, rejectReason: g.why, ...(g.cost === null ? {} : { unitCostMinor: g.cost }), serials: words(g.serials), lotCode: g.lot, expiry: g.expiry || null }] : []; }) }, { key })); toast('Delivery received into stock.'); onDone(); });
  };
  return (
    <Dialog title={`Receive ${p.number}`} full onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button look="main" busy={act.busy} disabled={!doc.trim() || !some} onClick={() => void save()}>Receive into stock</Button></>}>
      <div className="space-y-4"><div className="grid gap-4 sm:grid-cols-2 lg:max-w-2xl"><Field label="Supplier’s invoice or delivery number" hint="Used to stop the same delivery being entered twice.">{(x) => <input {...x} data-autofocus className="input" maxLength={80} value={doc} onChange={(e) => setDoc(e.target.value)} />}</Field><Field label="Freight and other costs" hint="Shared over the accepted items by value.">{(x) => <MoneyInput {...x} value={freight} onChange={setFreight} />}</Field></div><ErrorNote error={act.error} />
        <Table caption="Items delivered" rows={p.lines} id={(l) => l.id} empty="" cols={[{ key: 'n', label: 'Item', cell: (l) => <Name v={l} /> }, { key: 'o', label: 'Still to come', num: true, cell: (l) => qty(l.outstanding, l.scale) }, { key: 'a', label: 'Accepted', num: true, cell: (l) => <DecimalInput aria-label={`Accepted ${l.sku}`} className="ml-auto w-24" scale={l.scale} value={got[l.id]!.accepted} onChange={(v) => set(l.id, { accepted: v })} /> }, { key: 'r', label: 'Rejected', num: true, cell: (l) => <><DecimalInput aria-label={`Rejected ${l.sku}`} className="ml-auto w-24" scale={l.scale} value={got[l.id]!.rejected} onChange={(v) => set(l.id, { rejected: v })} />{!!got[l.id]!.rejected && <input aria-label={`Why ${l.sku} was rejected`} className="input mt-1" placeholder="Why" value={got[l.id]!.why} onChange={(e) => set(l.id, { why: e.target.value })} />}</> }, { key: 'c', label: 'Unit cost', num: true, cell: (l) => <MoneyInput aria-label={`Cost of ${l.sku}`} className="ml-auto w-36" value={got[l.id]!.cost} onChange={(v) => set(l.id, { cost: v })} /> },
          ...(p.lines.some((l) => l.tracking !== 'NONE') ? [{ key: 't', label: 'Tracking', cell: (l: PoLine) => (l.tracking === 'SERIAL' ? <textarea aria-label={`Serial numbers of ${l.sku}`} rows={2} className="input min-w-52" placeholder="One serial number per line" value={got[l.id]!.serials} onChange={(e) => set(l.id, { serials: e.target.value })} /> : l.tracking === 'LOT' ? <span className="flex gap-2"><input aria-label={`Lot of ${l.sku}`} className="input w-32!" placeholder="Lot" value={got[l.id]!.lot} onChange={(e) => set(l.id, { lot: e.target.value })} /><input aria-label={`Expiry of ${l.sku}`} type="date" className="input w-40!" value={got[l.id]!.expiry} onChange={(e) => set(l.id, { expiry: e.target.value })} /></span> : '') }] : [])]} />
        <p className="text-soft">Rejected units are recorded on the delivery and do not enter stock.</p></div>
    </Dialog>
  );
}

/* ---------- Suppliers ---------- */
const SupplierForm = z.object({ name: z.string().trim().min(1, 'Enter the supplier name.').max(120), contact: z.string().max(120), phone: z.string().max(40), email: z.union([z.literal(''), z.email('Enter a valid email.')]), address: z.string().max(300), terms: z.string().max(200), leadDays: z.number({ error: 'Enter the days, or 0.' }).int().min(0).max(365), active: z.boolean() });
function Suppliers() {
  const q = useGet<Supplier[]>('/suppliers', ['suppliers', 'purchaseOrders']); const [edit, setEdit] = useState<Supplier | 'new' | null>(null); const s = edit === 'new' ? null : edit;
  return (
    <>
      <div><Button look="main" onClick={() => setEdit('new')}>Add a supplier</Button></div>
      <section className="panel overflow-hidden"><Loaded q={q}>{(r) => <Table caption="Suppliers" rows={r} id={(x) => x.id} onOpen={setEdit} empty="No suppliers yet" cols={[{ key: 'n', label: 'Supplier', cell: (x) => x.name }, { key: 'c', label: 'Contact', cell: (x) => x.contact }, { key: 'p', label: 'Phone', cell: (x) => x.phone }, { key: 'e', label: 'Email', cell: (x) => x.email }, { key: 'l', label: 'Delivery time', num: true, cell: (x) => (x.leadDays ? plural(x.leadDays, 'day') : '') }, { key: 'o', label: 'Open orders', num: true, cell: (x) => (x.openOrders ? count(x.openOrders) : '') }, { key: 's', label: '', cell: (x) => (x.active ? null : <Badge tone="warn">Not used</Badge>) }]} />}</Loaded></section>
      {edit && <Dialog title={s ? 'Edit supplier' : 'Add a supplier'} onClose={() => setEdit(null)}><Form schema={SupplierForm} submit="Save supplier" onCancel={() => setEdit(null)} defaults={{ name: s?.name ?? '', contact: s?.contact ?? '', phone: s?.phone ?? '', email: s?.email ?? '', address: s?.address ?? '', terms: s?.terms ?? '', leadDays: s?.leadDays ?? 0, active: s?.active ?? true }} onSubmit={async (v) => { if (s) await api.patch(`/suppliers/${s.id}`, v); else await api.post('/suppliers', v); toast('Supplier saved.'); setEdit(null); void q.refetch(); }}><Text name="name" label="Name" data-autofocus /><div className="grid gap-4 sm:grid-cols-2"><Text name="contact" label="Contact person" /><Text name="phone" label="Phone" type="tel" /><Text name="email" label="Email" type="email" /><Amount name="leadDays" kind="qty" label="Days from order to delivery" /></div><Text name="address" label="Address" /><Text name="terms" label="Terms" hint="For your reference. The app does not track what you owe." /><Tick name="active" label="In use" /></Form></Dialog>}
    </>
  );
}

/* ---------- Returns to suppliers ---------- */
interface BackRow { id: string; number: string; at: string; supplierName: string; reason: string; lines: { sku: string; name: string; optionText: string; scale: number; variantId: string; qty: number; state: StockState; valueMinor: number }[] }
function SupplierReturns() {
  const f = useFilters(); const q = useGet<PageOf<BackRow>>(`/supplier-returns${qs({ page: f.page, pageSize: 25 })}`, ['supplierReturns']); const [add, setAdd] = useState(false);
  return (
    <>
      <div><Button look="main" onClick={() => setAdd(true)}>Send stock back</Button></div>
      <section className="panel overflow-hidden"><Loaded q={q}>{(r) => <><Table caption="Returns to suppliers" rows={r.items} id={(x) => x.id} label={(x) => x.number} empty="Nothing sent back yet" detail={(x) => <div className="px-4 pb-3"><Table caption={`Items of ${x.number}`} rows={x.lines} id={(l) => l.variantId + l.state} empty="" cols={[{ key: 'n', label: 'Item', cell: (l) => <Name v={l} /> }, { key: 's', label: 'From', cell: (l) => STATES.find((s) => s[0] === l.state)![1] }, { key: 'q', label: 'Units', num: true, cell: (l) => qty(l.qty, l.scale) }, { key: 'v', label: 'Cost', num: true, cell: (l) => money(l.valueMinor) }]} /></div>} cols={[{ key: 'n', label: 'Number', cell: (x) => <span className="code">{x.number}</span> }, { key: 'a', label: 'Sent', cell: (x) => dateTime(x.at) }, { key: 's', label: 'Supplier', cell: (x) => x.supplierName }, { key: 'r', label: 'Reason', cell: (x) => x.reason }, { key: 'v', label: 'Cost', num: true, cell: (x) => money(x.lines.reduce((a, l) => a + l.valueMinor, 0)) }]} />{r.total > 0 && <Pager {...r} onPage={(p) => f.set({ page: p })} noun="returns" />}</>}</Loaded></section>
      {add && <SendBack onClose={() => setAdd(false)} onDone={() => { setAdd(false); void q.refetch(); }} />}
    </>
  );
}
function SendBack({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const lk = useLookups(); const home = useHome(); const [supplier, setSupplier] = useState(''); const [loc, setLoc] = useState(''); const place = loc || home; const [reason, setReason] = useState(''); const [lines, setLines] = useState<{ v: AdminVariantRow; qty: number | null; state: StockState; serials: string }[]>([]); const act = useAction(); const once = useOnce(); const set = (id: string, x: object) => setLines((l) => l.map((y) => (y.v.id === id ? { ...y, ...x } : y)));
  return (
    <Dialog title="Send stock back to a supplier" wide onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button look="main" busy={act.busy} disabled={!supplier || reason.trim().length < 3 || !lines.length || lines.some((l) => !l.qty)} onClick={() => act.run(async () => { const r = await once((key) => api.post<{ number: string }>('/supplier-returns', { supplierId: supplier, locationId: place, reason: reason.trim(), lines: lines.map((l) => ({ variantId: l.v.id, qty: l.qty, state: l.state, serials: words(l.serials) })) }, { key })); toast(`${r.number} recorded. Stock is lower.`); onDone(); })}>Record return</Button></>}>
      <div className="space-y-4"><div className="grid gap-4 sm:grid-cols-2"><Select label="Supplier" any="Choose" value={supplier} onChange={setSupplier} options={named(lk?.suppliers)} /><LocationSelect label="From" value={place} onChange={(v) => { setLoc(v); setLines([]); }} /></div><Field label="Reason">{(p) => <input {...p} className="input" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Wrong color, faulty batch" />}</Field><ItemSearch locationId={place} onPick={(v) => setLines((l) => (l.some((x) => x.v.id === v.id) ? l : [...l, { v, qty: null, state: v.damaged ? 'damaged' : 'sellable', serials: '' }]))} />
        <Table caption="Items to send back" rows={lines} id={(l) => l.v.id} empty="No items yet" cols={[{ key: 'n', label: 'Item', cell: (l) => <Name v={l.v} /> }, { key: 's', label: 'From', cell: (l) => <select aria-label={`Stock state of ${l.v.sku}`} className="input" value={l.state} onChange={(e) => set(l.v.id, { state: e.target.value })}>{STATES.map(([k, t]) => <option key={k} value={k}>{t} ({qty(k === 'sellable' ? l.v.stock : k === 'damaged' ? l.v.damaged : l.v.quarantine, l.v.scale)})</option>)}</select> }, { key: 'q', label: 'Units', num: true, cell: (l) => <><DecimalInput aria-label={`Units of ${l.v.sku}`} className="ml-auto w-24" scale={l.v.scale} value={l.qty} onChange={(v) => set(l.v.id, { qty: v })} />{l.v.tracking === 'SERIAL' && <input aria-label={`Serials of ${l.v.sku}`} className="input mt-1" placeholder="Serial numbers" value={l.serials} onChange={(e) => set(l.v.id, { serials: e.target.value })} />}</> }, { key: 'x', label: '', cell: (l) => <Button look="quiet" aria-label={`Remove ${l.v.sku}`} icon={<Trash2 size={18} aria-hidden />} onClick={() => setLines(lines.filter((y) => y !== l))} /> }]} /><ErrorNote error={act.error} /></div>
    </Dialog>
  );
}
