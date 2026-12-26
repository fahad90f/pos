import type { AdminVariantRow, Page as PageOf } from '@pos/contracts';
import { formatScaled, parseDecimal } from '@pos/contracts';
import { ArrowLeft } from 'lucide-react';
import { memo, useEffect, useMemo, useState } from 'react';
import { api, qs } from '../lib/api.ts';
import { count, decimals, money, plural, qty } from '../lib/format.ts';
import { refreshTopics, useAction, useDebounced, useGet, useOnce } from '../lib/query.ts';
import { useMe } from '../lib/session.tsx';
import { DecimalInput, Field, MoneyInput } from '../ui/fields.tsx';
import { Badge, Button, Dialog, Empty, ErrorNote, Loaded, Notice, Segments, Spinner, Thumb, cx } from '../ui/kit.tsx';
import { Select } from './common.tsx';
import { BoxField, DimPicker } from './create.tsx';
import { ListEditor, blank, readList, used, type Col, type ListRow } from './list.tsx';
import type { ProductView } from './product.tsx';

/** One line of an order being written. A line without a variantId is an item the store does not have yet: it is made when the order is saved. */
export interface OrderLine { key: string; variantId: string | null; productId: string; options: Record<string, string> | null; priceMinor: number | null; sku: string; name: string; optionText: string; scale: number; unit: string; qty: number | null; cost: number | null }
export interface ProductRow { id: string; code: string; name: string; imageId: string | null; active: boolean; draft: boolean; variants: number; stock: number }
/** A number the way someone types it. */
const typed = (n: number, scale: number) => formatScaled(n, scale).replace(/\.0+$/, '');
const plain = (t: string) => t.trim().toLowerCase().replace(/\s+/g, ' ');

/** Find a product, or add one the store has never sold, then fill in how many of each color, size or type are ordered. */
export function OrderProduct({ start, lines, place, onClose, onDone }: { start: string | null; lines: OrderLine[]; place: string; onClose: () => void; onDone: (productId: string, l: OrderLine[]) => void }) {
  const [id, setId] = useState(start); const [fresh, setFresh] = useState<string | null>(null); const [q, setQ] = useState('');
  if (id) return <Sheet key={id} id={id} lines={lines.filter((l) => l.productId === id)} place={place} onClose={onClose} onDone={(l) => onDone(id, l)} />;
  if (fresh !== null) return <NewProduct start={fresh} place={place} onBack={() => setFresh(null)} onClose={onClose} onDone={setId} />;
  return (
    <Dialog title="Which product did you order?" wide onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button onClick={() => setFresh(q.trim())}>It is a new product</Button></>}>
      <FindProduct q={q} onQ={setQ} place={place} none="Choose “It is a new product” to add it here." onPick={setId} />
    </Dialog>
  );
}
/** Search products and choose one. Drafts are listed too, because their stock and orders often come first. */
export function FindProduct({ q, onQ, place, none, onPick }: { q: string; onQ: (v: string) => void; place: string; none: string; onPick: (id: string) => void }) {
  const term = useDebounced(q.trim(), 160); const found = useGet<PageOf<ProductRow>>(`/products${qs({ q: term, status: 'all', pageSize: 30, locationId: place })}`, ['products', 'variants', 'balances']);
  return (
    <div>
      <Field label="Find a product">{(p) => <input {...p} data-autofocus className="input max-w-xl" autoComplete="off" value={q} onChange={(e) => onQ(e.target.value)} placeholder="Name or code" />}</Field>
      <div className="mt-3 min-h-60"><Loaded q={found}>{(r) => { const list = r.items.filter((p) => p.active); return list.length ? <ul className="divide-y divide-[#e8edeb]">{list.map((p) => <li key={p.id}><button type="button" className="flex min-h-14 w-full items-center gap-3 rounded px-2 text-left hover:bg-page" onClick={() => onPick(p.id)}><Thumb id={p.imageId} name={p.name} /><span className="min-w-0 flex-1"><span className="block font-medium">{p.name} {p.draft && <Badge tone="warn">Draft</Badge>}</span><span className="block text-soft"><span className="code">{p.code}</span></span></span><span className="text-right text-soft tab-nums">{plural(p.variants, 'item')}</span></button></li>)}</ul> : <Empty title={term ? `No product matches “${term}”` : 'No products yet'}>{none}</Empty>; }}</Loaded></div>
    </div>
  );
}

const codeOf = (name: string) => name.toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24);
function NewProduct({ start, place, onBack, onClose, onDone }: { start: string; place: string; onBack: () => void; onClose: () => void; onDone: (id: string) => void }) {
  const [name, setName] = useState(start); const [code, setCode] = useState<string | null>(null); const [price, setPrice] = useState<number | null>(null); const [box, setBox] = useState<number | null>(null); const [dims, setDims] = useState<{ key: string; label: string }[]>([]); const act = useAction(); const once = useOnce(); const useCode = (code ?? codeOf(name)).trim();
  const save = () => act.run(async () => { const r = await once((key) => api.post<{ id: string }>('/products', { code: useCode, name: name.trim(), basePriceMinor: price ?? 0, boxQty: box, attributes: dims, variants: dims.length ? [] : [{ sku: useCode, options: {} }], locationId: place }, { key })); await refreshTopics(['products', 'variants', 'attributes']); onDone(r.id); });
  return (
    <Dialog title="Add a new product" wide onClose={onClose} footer={<><Button className="mr-auto" icon={<ArrowLeft size={18} aria-hidden />} onClick={onBack}>Back</Button><Button look="main" busy={act.busy} disabled={!name.trim() || !useCode} onClick={() => void save()}>Add it and enter quantities</Button></>}>
      <div className="space-y-4"><ErrorNote error={act.error} />
        <div className="grid gap-4 sm:grid-cols-2"><Field label="Product name">{(p) => <input {...p} data-autofocus className="input" maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />}</Field><Field label="Product code">{(p) => <input {...p} className="input code" maxLength={64} value={code ?? codeOf(name)} onChange={(e) => setCode(e.target.value)} />}</Field><Field label="Selling price" hint="You can set this later. Until then the till asks an admin.">{(p) => <MoneyInput {...p} value={price} onChange={setPrice} />}</Field><BoxField value={box} onChange={setBox} scale={0} unit="piece" /></div>
        <DimPicker dims={dims} onChange={setDims} /><p className="text-soft">Leave the options empty if there is only one kind.</p>
      </div>
    </Dialog>
  );
}

const SHOWN = 60; const colsFor = (first: string): Col[] => [['opening', first, true], ['cost', 'Cost', true, 'As above'], ['price', 'Price', true]]; const COLS = { piece: colsFor('Quantity'), box: colsFor('Boxes') };
export type Unit = 'piece' | 'box';
/** Every active item of one product. A product can have thousands of colors, so they come in parts. */
export function useAllItems(id: string, place: string, turn = 0) {
  const [items, setItems] = useState<AdminVariantRow[] | null>(null); const [error, setError] = useState<Error | null>(null);
  useEffect(() => { const c = new AbortController(); void (async () => { try { const all: AdminVariantRow[] = []; for (let page = 1; ; page++) { const r = await api.post<PageOf<AdminVariantRow>>('/variants/query', { filter: { productId: id, status: 'active' }, locationId: place, page, pageSize: 200 }, { signal: c.signal }); all.push(...r.items); if (all.length >= r.total || !r.items.length) break; } setItems(all); setError(null); } catch (e) { if (!c.signal.aborted) setError(e as Error); } })(); return () => c.abort(); }, [id, place, turn]);
  return { items, error };
}
/** Items whose options or SKU hold every word, and that have the chosen options. */
export const sift = (items: AdminVariantRow[], term: string, pick: Record<string, string>) => { const words = plain(term).split(' ').filter(Boolean); return items.filter((v) => { const t = plain(`${v.optionText} ${v.sku}`); return words.every((w) => t.includes(w)) && Object.entries(pick).every(([a, x]) => !x || v.options[a] === x); }); };
/** Every item of one product with a quantity box, and rows for the ones the store does not have yet. */
function Sheet({ id, lines, place, onClose, onDone }: { id: string; lines: OrderLine[]; place: string; onClose: () => void; onDone: (l: OrderLine[]) => void }) {
  const product = useGet<ProductView>(`/products/${id}`, [], { keep: false }); const { items, error } = useAllItems(id, place);
  if (error) return <Dialog title="Quantities" onClose={onClose}><ErrorNote error={error} /></Dialog>;
  if (!items || !product.data) return <Dialog title="Quantities" full onClose={onClose}><Spinner label="Loading the items" /></Dialog>;
  return <Entry p={product.data} items={items} lines={lines} onClose={onClose} onDone={onDone} />;
}
function Entry({ p, items, lines, onClose, onDone }: { p: ProductView; items: AdminVariantRow[]; lines: OrderLine[]; onClose: () => void; onDone: (l: OrderLine[]) => void }) {
  const scale = useMe().config.units.find((u) => u.code === p.unit)?.scale ?? 0; const word = p.unit === 'piece' ? 'piece' : p.unit; const box = p.boxQty ?? 0; const dims = p.attributes;
  const [unit, setUnit] = useState<Unit>('piece');
  const [want, setWant] = useState<Record<string, number | null>>(() => Object.fromEntries(lines.flatMap((l) => (l.variantId ? [[l.variantId, l.qty]] : [])))); const [costs, setCosts] = useState<Record<string, number | null>>(() => Object.fromEntries(lines.flatMap((l) => (l.variantId ? [[l.variantId, l.cost]] : []))));
  const [cost, setCost] = useState<number | null>(null); const [aim, setAim] = useState<number | null>(null); const [term, setTerm] = useState(''); const [pick, setPick] = useState<Record<string, string>>({}); const [only, setOnly] = useState<'all' | 'on'>('all'); const [room, setRoom] = useState(SHOWN); const [note, setNote] = useState('');
  const [rows, setRows] = useState<ListRow[]>(() => { const mine = lines.filter((l) => !l.variantId); return mine.length ? mine.map((l) => ({ ...Object.fromEntries(Object.entries(l.options ?? {}).map(([k, v]) => [`o:${k}`, v])), opening: typed(l.qty ?? 0, scale), cost: l.cost === null ? '' : typed(l.cost, decimals()), price: l.priceMinor === null ? '' : typed(l.priceMinor, decimals()) })) : items.length ? [] : blank(); }); const [wrong, setWrong] = useState<ReadonlyMap<string, string>>(new Map());
  const shown = useMemo(() => sift(items, term, pick).filter((v) => only === 'all' || !!want[v.id]), [items, term, pick, only, want]);
  const added = rows.reduce((a, r) => { const x = parseDecimal(r.opening?.trim() ?? '', unit === 'box' ? 0 : scale); return a + (x.ok ? (unit === 'box' ? x.value * box : x.value) : 0); }, 0); const total = Object.values(want).reduce<number>((a, n) => a + (n ?? 0), 0) + added; const chosen = Object.values(want).filter(Boolean).length + rows.filter(used).length;
  const say = (n: number) => `${qty(n, scale)} ${scale ? word : n === 1 ? word : `${word}s`}${box && n && n % box === 0 ? ` (${plural(n / box, 'box', 'boxes')})` : ''}`;
  const turn = (to: Unit) => {
    if (to === unit) return; const texts = rows.map((r) => parseDecimal(r.opening?.trim() || '0', unit === 'box' ? 0 : scale)); const amounts = texts.map((x) => (x.ok ? (unit === 'box' ? x.value * box : x.value) : NaN));
    if (to === 'box' && [...Object.values(want), ...amounts, aim].some((n) => n !== null && !(n % box === 0))) return setNote(`Some quantities are not full boxes of ${qty(box, scale)}. Change those first, or keep counting in ${word}s.`);
    setRows(rows.map((r, i) => (r.opening?.trim() ? { ...r, opening: to === 'box' ? String(amounts[i]! / box) : typed(amounts[i]!, scale) } : r))); setUnit(to); setNote('');
  };
  const done = () => {
    const read = readList(rows, dims, unit === 'box' ? 0 : scale); const known = new Map(items.map((v) => [dims.map((d) => plain(v.options[d.key] ?? '')).join('|'), v])); const now = { ...want }; const made: OrderLine[] = [];
    read.variants.forEach((v, k) => {
      const at = read.at[k]!; const n = unit === 'box' ? v.openingQty * box : v.openingQty; if (!n) { if (!read.bad.has(`${at}:opening`)) read.bad.set(`${at}:opening`, 'Enter the quantity.'); return; }
      const have = known.get(dims.map((d) => plain(v.options[d.key] ?? '')).join('|')); if (have) { now[have.id] = (now[have.id] ?? 0) + n; return; } // It is in the list above after all.
      const text = dims.map((d) => v.options[d.key]).join(' / '); made.push({ key: `${p.id}|${plain(text)}`, variantId: null, productId: p.id, options: v.options, priceMinor: v.priceMinor, sku: '', name: p.name, optionText: text, scale, unit: p.unit, qty: n, cost: v.costMinor ?? cost ?? p.baseCostMinor });
    });
    setWrong(read.bad); if (read.bad.size) return;
    onDone([...items.flatMap((v): OrderLine[] => (now[v.id] ? [{ key: v.id, variantId: v.id, productId: p.id, options: null, priceMinor: null, sku: v.sku, name: v.productName, optionText: v.optionText, scale, unit: p.unit, qty: now[v.id]!, cost: costs[v.id] ?? cost ?? v.costMinor }] : [])), ...made]);
  };
  const left = aim === null ? null : aim - total; const few = dims.filter((d) => d.values.length > 1 && d.values.length <= 12);
  return (
    <Dialog title={p.name} full onClose={onClose} footer={<><p className="mr-auto font-semibold tab-nums" role="status" data-testid="sheet-total">{say(total)}{left !== null && <span className={cx('ml-2 font-normal', left === 0 ? 'text-ok' : left < 0 ? 'text-bad' : 'text-soft')}>{left === 0 ? 'Matches the total' : left > 0 ? `${say(left)} left` : `${say(-left)} too many`}</span>}</p><Button onClick={onClose}>Cancel</Button><Button look="main" disabled={!chosen && !lines.length} onClick={done}>Put on the order</Button></>}>
      <div className="space-y-4">
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Total you ordered (optional)" className="w-56">{(x) => <DecimalInput key={unit} {...x} scale={unit === 'box' ? 0 : scale} value={aim === null ? null : unit === 'box' ? aim / box : aim} onChange={(n) => setAim(n === null ? null : unit === 'box' ? n * box : n)} />}</Field>
          <Field label={`Cost of one ${word}`} className="w-52">{(x) => <MoneyInput {...x} value={cost} onChange={setCost} />}</Field>
          {items.length > 0 && <Button disabled={cost === null || !shown.length} onClick={() => { setCosts({ ...costs, ...Object.fromEntries(shown.map((v) => [v.id, cost])) }); if (shown.length === items.length) setRows(rows.map((r) => ({ ...r, cost: '' }))); }}>Use this cost for {shown.length === items.length ? 'all' : `the ${count(shown.length)} shown`}</Button>}
          {box > 0 && <Segments label="Count in" value={unit} onChange={turn} options={[['piece', `${word[0]!.toUpperCase()}${word.slice(1)}s`], ['box', `Boxes of ${qty(box, scale)}`]]} />}
        </div>
        {note && <Notice tone="warn">{note}</Notice>}
        {items.length > 0 && <section className="space-y-3"><div className="flex flex-wrap items-end gap-3"><Field label="Find in this list" className="w-64">{(x) => <input {...x} className="input" autoComplete="off" value={term} onChange={(e) => { setTerm(e.target.value); setRoom(SHOWN); }} />}</Field>{few.map((d) => <Select key={d.id} label={d.label} any="All" value={pick[d.key] ?? ''} onChange={(v) => { setPick({ ...pick, [d.key]: v }); setRoom(SHOWN); }} options={d.values.map((v) => [v.label, v.label])} />)}<Segments label="Items shown" value={only} onChange={setOnly} options={[['all', `All ${count(items.length)}`], ['on', 'On this order']]} /></div>
          <div className="overflow-x-auto rounded-lg border border-line"><table className="grid-table"><caption className="sr-only">Items of {p.name}</caption><thead><tr><th scope="col">Item</th><th scope="col" className="num">In stock</th><th scope="col" className="num">{unit === 'box' ? 'Boxes' : 'Quantity'}</th><th scope="col" className="num">Unit cost</th></tr></thead><tbody>{shown.slice(0, room).map((v) => <Item key={v.id} v={v} unit={unit} box={box} scale={scale} n={want[v.id] ?? null} cost={costs[v.id] ?? null} usual={cost ?? v.costMinor} onQty={setWant} onCost={setCosts} />)}</tbody></table>{!shown.length && <Empty title="Nothing matches" />}</div>
          {shown.length > room && <Button onClick={() => setRoom(room + 200)}>Show more ({count(shown.length - room)} left)</Button>}</section>}
        {dims.length > 0 && <section className="space-y-2"><h3>{items.length ? `New ${dims.map((d) => d.label.toLowerCase()).join(' or ')}, not in the list yet` : 'What did you order?'}</h3><p className="text-soft">They are added to {p.name} when you save the order, and get their stock when the delivery is received. You can paste from Excel.</p>{rows.length ? <ListEditor rows={rows} onChange={(r) => { setRows(r); if (wrong.size) setWrong(new Map()); }} dims={dims} bad={wrong} fixed={COLS[unit]} /> : <Button onClick={() => setRows(blank(3))}>Add new items</Button>}</section>}
      </div>
    </Dialog>
  );
}
/** One item. Drawn again only when its own numbers change, so a long color list stays quick. */
const Item = memo(function Item({ v, unit, box, scale, n, cost, usual, onQty, onCost }: { v: AdminVariantRow; unit: Unit; box: number; scale: number; n: number | null; cost: number | null; usual: number; onQty: (f: (o: Record<string, number | null>) => Record<string, number | null>) => void; onCost: (f: (o: Record<string, number | null>) => Record<string, number | null>) => void }) {
  return <tr className={cx(!!n && 'bg-accent-wash')}><td className="min-w-40"><span className="mr-2 font-medium">{v.optionText || v.productName}</span> <span className="code whitespace-nowrap text-soft">{v.sku}</span></td><td className="num">{qty(v.stock, v.scale)}</td><td className="num"><DecimalInput key={unit} aria-label={`Quantity of ${v.sku}`} className="ml-auto w-28" scale={unit === 'box' ? 0 : scale} value={n === null ? null : unit === 'box' ? n / box : n} onChange={(x) => onQty((o) => ({ ...o, [v.id]: x === null ? null : unit === 'box' ? x * box : x }))} /></td><td className="num"><MoneyInput aria-label={`Unit cost of ${v.sku}`} className="ml-auto w-40" placeholder={money(usual)} value={cost} onChange={(x) => onCost((o) => ({ ...o, [v.id]: x }))} /></td></tr>;
});
