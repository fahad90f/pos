import { Plus, Trash2 } from 'lucide-react';
import { useId, useState } from 'react';
import { useNavigate } from 'react-router';
import { ApiError, api } from '../lib/api.ts';
import { plural } from '../lib/format.ts';
import { refreshTopics, useAction, useOnce } from '../lib/query.ts';
import { useMe } from '../lib/session.tsx';
import { DecimalInput, Field, MoneyInput } from '../ui/fields.tsx';
import { Button, ErrorNote, Notice, cx, toast } from '../ui/kit.tsx';
import { LocationSelect, Page, useHome, useLookups } from './common.tsx';
import { TonePicker } from './tone.tsx';
import { ListEditor, blank, place, readList, type ListRow } from './list.tsx';

/** The option behind "Types with their own price". */
const TYPE = { key: 'type', label: 'Type' };
type How = 'ONE' | 'LIST' | 'GENERATE';
const HOW: [How, string, string][] = [['ONE', 'One item', 'No sizes or colors. One SKU.'], ['LIST', 'List the exact items', 'Type or paste only the combinations you carry.'], ['GENERATE', 'Generate combinations', 'Choose colors and sizes, leave some out, preview, then create.']];
export const keyOf = (label: string) => label.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
/** Suggestions while typing, without limiting what can be entered. */
export function Suggest({ label, value, onChange, options, hint, error }: { label: string; value: string; onChange: (v: string) => void; options: string[]; hint?: string; error?: string | undefined }) { const id = useId(); return <Field label={label} hint={hint} error={error}>{(p) => <><input {...p} className="input" list={id} maxLength={80} autoComplete="off" value={value} onChange={(e) => onChange(e.target.value)} /><datalist id={id}>{options.map((o) => <option key={o} value={o} />)}</datalist></>}</Field>; }
/** How many single units one full box holds. Empty when the product is not sold by the box. */
export function BoxField({ value, onChange, scale, unit, error }: { value: number | null; onChange: (v: number | null) => void; scale: number; unit: string; error?: string | undefined }) {
  return <Field label={unit === 'piece' ? 'Pieces in a box' : `One box holds (${unit})`} hint="Fill this in if you also sell full boxes, such as 12." error={error}>{(p) => <DecimalInput {...p} scale={scale} value={value} onChange={onChange} />}</Field>;
}
/** Which options tell the items of a family apart, such as Color and Size. */
export function DimPicker({ dims, onChange, hide }: { dims: { key: string; label: string }[]; onChange: (d: { key: string; label: string }[]) => void; /** An option that is chosen somewhere else on the page. */ hide?: string }) {
  const lk = useLookups(); const [name, setName] = useState(''); const add = (label: string) => { const key = lk?.attributes.find((a) => a.label.toLowerCase() === label.trim().toLowerCase())?.key ?? keyOf(label); if (key && !dims.some((d) => d.key === key) && dims.length < 12) onChange([...dims, { key, label: label.trim() }]); setName(''); }; const id = useId();
  const quick = (lk?.attributes ?? []).filter((a) => a.key !== hide && a.values.length > 0 && !dims.some((d) => d.key === a.key)).slice(0, 8);
  return <fieldset className="space-y-2"><legend className="font-medium">Options that tell the items apart</legend><p className="text-soft">Choose the kind of difference, such as Color or Weight. The colors themselves go in the list of items, each with its own price and stock.</p>{dims.length > 4 && <Notice tone="warn">That is a lot of options. If some of these are colors or sizes, remove them here, choose Color or Size once, and enter each one as an item.</Notice>}{dims.length > 0 && <ul className="flex flex-wrap gap-2">{dims.map((d) => <li key={d.key}><Button small aria-label={`Remove ${d.label}`} onClick={() => onChange(dims.filter((x) => x !== d))}>{d.label} ×</Button></li>)}</ul>}<div className="flex flex-wrap items-end gap-2"><div className="w-56"><label htmlFor={id} className="sr-only">New option</label><input id={id} className="input" placeholder="Color, size, material" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(name); } }} /></div><Button disabled={!keyOf(name)} onClick={() => add(name)}>Add option</Button>{quick.map((a) => <Button key={a.id} small look="quiet" onClick={() => add(a.label)}>+ {a.label}</Button>)}</div></fieldset>;
}

export interface TypeRow { name: string; price: number | null; opening: number | null }
/** For a product that comes in kinds at different prices, such as polyester and viscose. Each kind keeps its own price for every color and size. */
function Types({ rows, onChange, stock, scale }: { rows: TypeRow[]; onChange: (r: TypeRow[]) => void; stock: boolean; scale: number }) {
  const set = (i: number, p: Partial<TypeRow>) => onChange(rows.map((r, k) => (k === i ? { ...r, ...p } : r)));
  return (
    <fieldset className="space-y-2"><legend className="font-semibold">Types with their own price</legend><p className="text-soft">Use this when the same product comes in kinds that cost differently, such as Polyester and Viscose.</p>
      {rows.map((r, i) => <div key={i} className="flex flex-wrap items-end gap-3"><Field label={i ? <span className="sr-only">Name of type {i + 1}</span> : 'Name of the type'} className="min-w-44 flex-1 sm:max-w-72">{(p) => <input {...p} className="input" maxLength={80} autoComplete="off" value={r.name} onChange={(e) => set(i, { name: e.target.value })} />}</Field><Field label={i ? <span className="sr-only">Price of type {i + 1}</span> : 'Price of this type'} className="w-44">{(p) => <MoneyInput {...p} value={r.price} onChange={(price) => set(i, { price })} />}</Field>{stock && <Field label={i ? <span className="sr-only">Opening stock of type {i + 1}</span> : 'Opening stock'} className="w-36">{(p) => <DecimalInput {...p} scale={scale} placeholder="0" value={r.opening} onChange={(opening) => set(i, { opening })} />}</Field>}<Button look="quiet" aria-label={`Remove type ${i + 1}`} icon={<Trash2 size={17} aria-hidden />} onClick={() => onChange(rows.filter((_, k) => k !== i))} /></div>)}
      <Button small icon={<Plus size={17} aria-hidden />} onClick={() => onChange([...rows, ...Array.from({ length: rows.length ? 1 : 2 }, () => ({ name: '', price: null, opening: null }))])}>{rows.length ? 'Add another type' : 'Add types'}</Button>
    </fieldset>
  );
}

export function NewProduct() {
  const nav = useNavigate(); const lk = useLookups(); const me = useMe(); const home = useHome(); const act = useAction(); const once = useOnce(); const [how, setHow] = useState<How>('LIST');
  const [d, setD] = useState({ code: '', name: '', description: '', category: '', brand: '', unit: 'piece', tracking: 'NONE', taxClass: 'STANDARD', kind: 'STANDARD', draft: false, group: '', tone: null as string | null }); const set = (p: Partial<typeof d>) => setD({ ...d, ...p }); const [price, setPrice] = useState<number | null>(null); const [cost, setCost] = useState<number | null>(null); const [loc, setLoc] = useState('');
  const [dims, setDims] = useState<{ key: string; label: string }[]>([]); const [rows, setRows] = useState<ListRow[]>(() => blank()); const [one, setOne] = useState<ListRow>({}); const [bad, setBad] = useState<ReadonlyMap<string, string>>(new Map()); const [errors, setErrors] = useState<Record<string, string>>({}); const [box, setBox] = useState<number | null>(null); const [types, setTypes] = useState<TypeRow[]>([]); const scale = me.config.units.find((u) => u.code === d.unit)?.scale ?? 0;
  const kinds = types.map((t) => ({ ...t, name: t.name.trim() })).filter((t) => t.name); const all = kinds.length ? [TYPE, ...dims.filter((x) => x.key !== TYPE.key)] : dims;
  const save = () => {
    const miss: Record<string, string> = {}; if (types.some((t) => !t.name.trim() && (t.price !== null || t.opening !== null))) miss.types = 'Give every type a name.'; else if (kinds.some((t) => t.price === null)) miss.types = 'Give every type a price.'; else if (new Set(kinds.map((t) => t.name.toLowerCase())).size < kinds.length) miss.types = 'Each type needs a different name.'; const base = price ?? (kinds.length ? Math.min(...kinds.map((t) => t.price ?? 0)) : 0); if (!d.name.trim()) miss.name = 'Enter a product name.'; if (!d.code.trim()) miss.code = 'Enter a product code.'; if (how !== 'ONE' && !all.length) miss.attributes = 'Add at least one option, such as size.'; const plain = how === 'ONE' && !kinds.length; const list = how === 'GENERATE' ? null : how === 'ONE' && kinds.length ? { variants: kinds.map((t) => ({ barcodes: [], options: { [TYPE.key]: t.name }, priceMinor: null, costMinor: null, openingQty: t.opening ?? 0, reorderLevel: 0 })), at: [], bad: new Map<string, string>() } : readList(plain ? [{ ...one, sku: one.sku ?? d.code }] : rows, plain ? [] : all, scale, kinds.map((t) => t.name)); if (how === 'LIST' && list && !list.variants.length) miss.attributes ??= 'Enter at least one item in the list.'; setErrors(miss); setBad(list?.bad ?? new Map()); if (Object.keys(miss).length || list?.bad.size) return;
    void act.run(async () => {
      try { const r = await once((key) => api.post<{ id: string }>('/products', { ...d, basePriceMinor: base, baseCostMinor: cost ?? 0, boxQty: box, attributes: plain ? [] : how === 'ONE' ? [TYPE] : all, ...(kinds.length ? { surcharges: { [TYPE.key]: Object.fromEntries(kinds.map((t) => [t.name, t.price! - base])) } } : {}), locationId: loc || home, variants: list?.variants ?? [] }, { key })); await refreshTopics(['products', 'variants', 'attributes', 'categories', 'brands']); toast(how === 'GENERATE' ? 'Product saved. Now choose the values.' : 'Product added.'); await nav(how === 'GENERATE' ? `/admin/products/${r.id}/generate` : `/admin/products/${r.id}`, { replace: true }); }
      catch (e) { if (e instanceof ApiError) { setErrors(Object.fromEntries(e.fields.filter((x) => !x.path.startsWith('variants')).map((x) => [x.path.split('.')[0]!, x.message]))); setBad(place(e.fields, list?.at ?? [], all)); } throw e; }
    });
  };
  const cell = (k: string, label: string, num?: boolean, ph?: string) => <Field label={label} error={bad.get(`0:${k}`)}>{(p) => <input {...p} className={cx('input', num && 'num')} inputMode={num ? 'decimal' : undefined} placeholder={ph} value={one[k] ?? ''} onChange={(e) => setOne({ ...one, [k]: e.target.value })} />}</Field>;
  return (
    <Page title="Add a product" back={['/admin/products', 'All products']} actions={<Button look="main" busy={act.busy} onClick={save}>{how === 'GENERATE' ? 'Save and choose values' : 'Add product'}</Button>}>
      <ErrorNote error={act.error ?? (bad.size || Object.values(errors).some(Boolean) ? `Fix the ${plural(bad.size + Object.values(errors).filter(Boolean).length, 'field')} marked in red below.` : null)} />
      <section className="panel grid gap-4 p-4 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Product name" error={errors.name} className="sm:col-span-2">{(p) => <input {...p} autoFocus className="input" maxLength={200} value={d.name} onChange={(e) => set({ name: e.target.value })} />}</Field>
        <Field label="Product code" error={errors.code} hint="Groups the items. It is not a barcode.">{(p) => <input {...p} className="input code" maxLength={64} autoComplete="off" value={d.code} onChange={(e) => set({ code: e.target.value })} />}</Field>
        <Field label="Sold by">{(p) => <select {...p} className="input" value={d.unit} onChange={(e) => set({ unit: e.target.value })}>{me.config.units.map((u) => <option key={u.code} value={u.code}>{u.label}</option>)}</select>}</Field>
        <Suggest label="Category" value={d.category} onChange={(v) => set({ category: v })} options={(lk?.categories ?? []).map((c) => c.name)} /><Suggest label="Brand" value={d.brand} onChange={(v) => set({ brand: v })} options={(lk?.brands ?? []).map((c) => c.name)} />
        <Field label="Selling price" hint={kinds.length ? 'Leave empty: the types below have their own price.' : 'Items without their own price use this.'}>{(p) => <MoneyInput {...p} value={price} onChange={setPrice} />}</Field><Field label="Reference cost">{(p) => <MoneyInput {...p} value={cost} onChange={setCost} />}</Field>
        <BoxField value={box} onChange={setBox} scale={scale} unit={d.unit} error={errors.boxQty} />
        <Suggest label="Group" value={d.group} onChange={(v) => set({ group: v.slice(0, 60) })} options={lk?.groups ?? []} hint="Products with the same group share one box at the till, such as Yards. Leave empty for a box of its own." />
        <div className="sm:col-span-2"><TonePicker value={d.tone} onChange={(tone) => set({ tone })} /></div>
        <details className="sm:col-span-2 lg:col-span-4"><summary className="linkish inline-block py-2">More details</summary><div className="mt-2 grid gap-4 sm:grid-cols-3"><Field label="Tracking" hint="Cannot change once there is stock history.">{(p) => <select {...p} className="input" value={d.tracking} onChange={(e) => set({ tracking: e.target.value })}><option value="NONE">Count units only</option><option value="SERIAL">A serial number for every unit</option><option value="LOT">Lots with expiry dates</option></select>}</Field><Field label="Tax">{(p) => <select {...p} className="input" value={d.taxClass} onChange={(e) => set({ taxClass: e.target.value })}><option value="STANDARD">Taxed like other products</option><option value="EXEMPT">Exempt from tax</option></select>}</Field><Field label="Type" hint="A bundle takes its parts out of stock when sold.">{(p) => <select {...p} className="input" value={d.kind} onChange={(e) => set({ kind: e.target.value })}><option value="STANDARD">Normal product</option><option value="BUNDLE">Bundle of other items</option></select>}</Field><Field label="Description" className="sm:col-span-3">{(p) => <textarea {...p} rows={2} className="input" maxLength={2000} value={d.description} onChange={(e) => set({ description: e.target.value })} />}</Field><label className="flex items-center gap-3"><input type="checkbox" className="check" checked={d.draft} onChange={(e) => set({ draft: e.target.checked })} />Keep as a draft, hidden from the till</label></div></details>
      </section>
      <section className="panel space-y-4 p-4">
        <fieldset><legend className="mb-2 font-semibold">Which items does it have?</legend><div className="grid gap-2 md:grid-cols-3">{HOW.map(([k, l, h]) => <label key={k} className={cx('flex cursor-pointer items-start gap-3 rounded-lg border p-3', how === k ? 'border-accent bg-accent-wash' : 'border-line')}><input type="radio" name="how" className="mt-1 size-4 accent-accent" checked={how === k} onChange={() => setHow(k)} /><span><span className="block font-medium">{l}</span><span className="text-soft">{h}</span></span></label>)}</div></fieldset>
        <Types rows={types} onChange={setTypes} stock={how === 'ONE'} scale={scale} />{errors.types && <p className="text-bad">{errors.types}</p>}
        {how !== 'ONE' && <><DimPicker dims={kinds.length ? dims.filter((x) => x.key !== TYPE.key) : dims} onChange={setDims} {...(kinds.length ? { hide: TYPE.key } : {})} />{errors.attributes && <p className="text-bad">{errors.attributes}</p>}</>}
        <LocationSelect label="Opening stock goes to" value={loc || home} onChange={setLoc} />
        {how === 'ONE' && !kinds.length && <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{cell('sku', 'SKU', false, d.code || 'Same as the product code')}{cell('barcode', 'Barcode')}{cell('opening', 'Opening stock', true, '0')}{cell('reorder', 'Reorder at', true, '0')}</div>}
        {how === 'LIST' && all.length > 0 && <>{kinds.length > 0 && <p className="text-soft">Leave Type empty on a row to add it in every type.</p>}<ListEditor rows={rows} onChange={setRows} dims={all} bad={bad} /></>}
      </section>
    </Page>
  );
}
