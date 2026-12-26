import type { AdminVariantRow } from '@pos/contracts';
import { ArrowLeft, Plus } from 'lucide-react';
import { memo, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { ApiError, api } from '../lib/api.ts';
import { count, plural, qty } from '../lib/format.ts';
import { refreshTopics, useAction, useGet, useOnce } from '../lib/query.ts';
import { useMe } from '../lib/session.tsx';
import { DecimalInput, Field } from '../ui/fields.tsx';
import { Button, Empty, ErrorNote, Loaded, Notice, Segments, Spinner, ask, cx, toast } from '../ui/kit.tsx';
import { LocationSelect, Select, useFilters, useHome } from './common.tsx';
import { AddItems } from './list.tsx';
import { FindProduct, sift, useAllItems, type Unit } from './order-sheet.tsx';
import type { ProductView } from './product.tsx';

const SHOWN = 100; const PART = 500;
/** Stock of one product at a time: every color, size or type in one list, with a box for what is really there. */
export function ByProduct() {
  const f = useFilters(); const home = useHome(); const loc = f.get('locationId') || home; const id = f.get('productId'); const [q, setQ] = useState(''); const product = useGet<ProductView>(id ? `/products/${id}` : null, ['products', 'attributes'], { keep: false });
  if (!id) return <section className="panel p-4"><p className="mb-3 text-soft">Choose a product, then enter how many you have of each color, size or type.</p><FindProduct q={q} onQ={setQ} place={loc} none="Add the product first under Products." onPick={(p) => f.set({ productId: p })} /></section>;
  return <Loaded q={product}>{(p) => <Quantities key={`${p.id}-${loc}`} p={p} loc={loc} />}</Loaded>;
}
function Quantities({ p, loc }: { p: ProductView; loc: string }) {
  const f = useFilters(); const scale = useMe().config.units.find((u) => u.code === p.unit)?.scale ?? 0; const word = p.unit === 'piece' ? 'piece' : p.unit; const box = p.boxQty ?? 0; const [turn, setTurn] = useState(0); const { items, error } = useAllItems(p.id, loc, turn);
  const [now, setNow] = useState<Record<string, number | null>>({}); const [unit, setUnit] = useState<Unit>('piece'); const [term, setTerm] = useState(''); const [pick, setPick] = useState<Record<string, string>>({}); const [same, setSame] = useState<number | null>(null); const [room, setRoom] = useState(SHOWN); const [reason, setReason] = useState('Stock count'); const [add, setAdd] = useState(false); const act = useAction(); const once = useOnce();
  const list = useMemo(() => (items ?? []).filter((v) => !v.bundle), [items]); const shown = useMemo(() => sift(list, term, pick), [list, term, pick]); const moved = list.flatMap((v) => { const n = now[v.id]; return n === null || n === undefined || n === v.stock ? [] : [{ v, by: n - v.stock }]; }); const before = list.reduce((a, v) => a + v.stock, 0); const after = moved.reduce((a, m) => a + m.by, before); const few = p.attributes.filter((d) => d.values.length > 1 && d.values.length <= 12);
  const save = async () => {
    const down = moved.filter((m) => m.by < 0).length; if (down && !(await ask('Save these quantities?', <>{plural(down, 'item')} will go down. The history keeps the old and the new number.</>, 'Save quantities'))) return;
    await act.run(async () => { try { for (let i = 0; i < moved.length; i += PART) { const part = moved.slice(i, i + PART); await once((key) => api.post('/stock/adjustments', { locationId: loc, reason: reason.trim(), lines: part.map((m) => ({ variantId: m.v.id, kind: 'ADJUST', qty: m.by })) }, { key })); setNow((o) => { const n = { ...o }; for (const m of part) delete n[m.v.id]; return n; }); } toast(`Stock saved for ${plural(moved.length, 'item')}.`); setTurn((t) => t + 1); } catch (e) { if (e instanceof ApiError && e.status >= 400 && e.status < 500) setTurn((t) => t + 1); throw e; } }); // After a lost answer the same request goes again, so nothing is read anew.
  };
  const head = <div className="flex flex-wrap items-center gap-3"><h2 className="mr-auto text-xl">{p.name}</h2><Button icon={<ArrowLeft size={18} aria-hidden />} onClick={() => f.set({ productId: null })}>Another product</Button>{p.active && p.attributes.length > 0 && <Button icon={<Plus size={18} aria-hidden />} onClick={() => setAdd(true)}>Add new items</Button>}<Link className="btn" to={`/admin/products/${p.id}`}>Open the product</Link></div>;
  if (p.tracking !== 'NONE') return <section className="panel space-y-4 p-4">{head}<Notice>Every unit of this product has its own serial number or lot. Use <Link className="link" to="/admin/stock?tab=adjust">Adjust</Link>, where you can enter them.</Notice></section>;
  return (
    <section className="panel space-y-4 p-4">
      {head}<ErrorNote error={error ?? act.error} />
      {!items ? !error && <Spinner label="Loading the items" /> : !list.length ? <Empty title="No items yet">{p.attributes.length ? 'Choose Add new items, then enter each color, size or type with its quantity.' : 'Open the product to add it.'}</Empty> : <>
        <div className="flex flex-wrap items-end gap-3"><LocationSelect value={loc} onChange={(v) => f.set({ locationId: v })} /><Field label="Find in this list" className="w-64">{(x) => <input {...x} className="input" autoComplete="off" value={term} onChange={(e) => { setTerm(e.target.value); setRoom(SHOWN); }} />}</Field>{few.map((d) => <Select key={d.id} label={d.label} any="All" value={pick[d.key] ?? ''} onChange={(v) => { setPick({ ...pick, [d.key]: v }); setRoom(SHOWN); }} options={d.values.map((v) => [v.label, v.label])} />)}{box > 0 && <Segments label="Count in" value={unit} onChange={(u) => { setUnit(u); setSame(null); }} options={[['piece', `${word[0]!.toUpperCase()}${word.slice(1)}s`], ['box', `Boxes of ${qty(box, scale)}`]]} />}{list.length > 1 && <><Field label="Same quantity for many" className="w-48">{(x) => <DecimalInput key={unit} {...x} scale={unit === 'box' ? 0 : scale} value={same} onChange={setSame} />}</Field><Button disabled={same === null || !shown.length} onClick={() => setNow({ ...now, ...Object.fromEntries(shown.map((v) => [v.id, unit === 'box' ? same! * box : same!])) })}>Fill {shown.length === list.length ? `all ${count(list.length)}` : `the ${count(shown.length)} shown`}</Button></>}</div>
        <div className="overflow-x-auto rounded-lg border border-line"><table className="grid-table"><caption className="sr-only">Stock of {p.name}</caption><thead><tr><th scope="col">Item</th><th scope="col" className="num">In stock</th><th scope="col" className="num">{unit === 'box' ? 'Boxes' : 'You have'}</th><th scope="col" className="num max-sm:hidden">Change</th></tr></thead><tbody>{shown.slice(0, room).map((v) => <Line key={v.id} v={v} unit={unit} box={box} scale={scale} n={now[v.id] ?? null} onQty={setNow} />)}</tbody></table>{!shown.length && <Empty title="Nothing matches" />}</div>
        {shown.length > room && <Button onClick={() => setRoom(room + 200)}>Show more ({count(shown.length - room)} left)</Button>}
        <div className="flex flex-wrap items-end gap-4"><Field label="Reason" className="w-72 max-w-full">{(x) => <input {...x} className="input" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field><Button look="main" busy={act.busy} disabled={!moved.length || reason.trim().length < 3} onClick={() => void save()}>Save quantities</Button><p role="status" data-testid="stock-total" className="pb-3 tab-nums">{moved.length ? <>{plural(moved.length, 'item')} changed. Total {qty(before, scale)} → <strong>{qty(after, scale)}</strong></> : <>Total <strong>{qty(before, scale)}</strong></>}</p></div>
      </>}
      {add && <AddItems productId={p.id} dims={p.attributes} scale={scale} loc={loc} onClose={() => setAdd(false)} onDone={() => { setAdd(false); setTurn((t) => t + 1); void refreshTopics(['attributes']); }} />}
    </section>
  );
}
/** One item. Drawn again only when its own number changes. */
const Line = memo(function Line({ v, unit, box, scale, n, onQty }: { v: AdminVariantRow; unit: Unit; box: number; scale: number; n: number | null; onQty: (f: (o: Record<string, number | null>) => Record<string, number | null>) => void }) {
  const by = n === null ? 0 : n - v.stock; const whole = n === null || n % box === 0;
  return <tr className={cx(by !== 0 && 'bg-accent-wash')}><td><span className="mr-2 font-medium">{v.optionText || v.productName}</span> <span className="code whitespace-nowrap text-soft">{v.sku}</span></td><td className="num">{qty(v.stock, v.scale)}</td><td className="num"><DecimalInput key={unit} aria-label={`Units of ${v.sku}`} className="ml-auto w-20 sm:w-28" scale={unit === 'box' ? 0 : scale} placeholder={unit === 'box' && !whole ? qty(n!, scale) : ''} value={n === null ? null : unit === 'box' ? (whole ? n / box : null) : n} onChange={(x) => onQty((o) => ({ ...o, [v.id]: x === null ? null : unit === 'box' ? x * box : x }))} /></td><td className={cx('num max-sm:hidden', by < 0 ? 'text-bad' : 'text-ok')}>{by ? `${by > 0 ? '+' : ''}${qty(by, scale)}` : ''}</td></tr>;
});
