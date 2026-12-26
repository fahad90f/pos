import { useId, useState } from 'react';
import { useNavigate } from 'react-router';
import { ApiError, api } from '../lib/api.ts';
import { plural } from '../lib/format.ts';
import { refreshTopics, useAction, useOnce } from '../lib/query.ts';
import { useMe } from '../lib/session.tsx';
import { Field, MoneyInput } from '../ui/fields.tsx';
import { Button, ErrorNote, cx, toast } from '../ui/kit.tsx';
import { LocationSelect, Page, useHome, useLookups } from './common.tsx';
import { ListEditor, blank, place, readList, type ListRow } from './list.tsx';

type How = 'ONE' | 'LIST' | 'GENERATE';
const HOW: [How, string, string][] = [['ONE', 'One item', 'No sizes or colors. One SKU.'], ['LIST', 'List the exact items', 'Type or paste only the combinations you carry.'], ['GENERATE', 'Generate combinations', 'Choose colors and sizes, leave some out, preview, then create.']];
export const keyOf = (label: string) => label.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
/** Suggestions while typing, without limiting what can be entered. */
export function Suggest({ label, value, onChange, options, hint, error }: { label: string; value: string; onChange: (v: string) => void; options: string[]; hint?: string; error?: string | undefined }) { const id = useId(); return <Field label={label} hint={hint} error={error}>{(p) => <><input {...p} className="input" list={id} maxLength={80} autoComplete="off" value={value} onChange={(e) => onChange(e.target.value)} /><datalist id={id}>{options.map((o) => <option key={o} value={o} />)}</datalist></>}</Field>; }
/** Which options tell the items of a family apart, such as Color and Size. */
export function DimPicker({ dims, onChange }: { dims: { key: string; label: string }[]; onChange: (d: { key: string; label: string }[]) => void }) {
  const lk = useLookups(); const [name, setName] = useState(''); const add = (label: string) => { const key = lk?.attributes.find((a) => a.label.toLowerCase() === label.trim().toLowerCase())?.key ?? keyOf(label); if (key && !dims.some((d) => d.key === key) && dims.length < 12) onChange([...dims, { key, label: label.trim() }]); setName(''); }; const id = useId();
  const quick = (lk?.attributes ?? []).filter((a) => !dims.some((d) => d.key === a.key)).slice(0, 8);
  return <fieldset className="space-y-2"><legend className="font-medium">Options that tell the items apart</legend>{dims.length > 0 && <ul className="flex flex-wrap gap-2">{dims.map((d) => <li key={d.key}><Button small aria-label={`Remove ${d.label}`} onClick={() => onChange(dims.filter((x) => x !== d))}>{d.label} ×</Button></li>)}</ul>}<div className="flex flex-wrap items-end gap-2"><div className="w-56"><label htmlFor={id} className="sr-only">New option</label><input id={id} className="input" placeholder="Color, size, material" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(name); } }} /></div><Button disabled={!keyOf(name)} onClick={() => add(name)}>Add option</Button>{quick.map((a) => <Button key={a.id} small look="quiet" onClick={() => add(a.label)}>+ {a.label}</Button>)}</div></fieldset>;
}

export function NewProduct() {
  const nav = useNavigate(); const lk = useLookups(); const me = useMe(); const home = useHome(); const act = useAction(); const once = useOnce(); const [how, setHow] = useState<How>('LIST');
  const [d, setD] = useState({ code: '', name: '', description: '', category: '', brand: '', unit: 'piece', tracking: 'NONE', taxClass: 'STANDARD', kind: 'STANDARD', draft: false }); const set = (p: Partial<typeof d>) => setD({ ...d, ...p }); const [price, setPrice] = useState<number | null>(null); const [cost, setCost] = useState<number | null>(null); const [loc, setLoc] = useState('');
  const [dims, setDims] = useState<{ key: string; label: string }[]>([]); const [rows, setRows] = useState<ListRow[]>(() => blank()); const [one, setOne] = useState<ListRow>({}); const [bad, setBad] = useState<ReadonlyMap<string, string>>(new Map()); const [errors, setErrors] = useState<Record<string, string>>({}); const scale = me.config.units.find((u) => u.code === d.unit)?.scale ?? 0;
  const save = () => {
    const miss: Record<string, string> = {}; if (!d.name.trim()) miss.name = 'Enter a product name.'; if (!d.code.trim()) miss.code = 'Enter a product code.'; if (how !== 'ONE' && !dims.length) miss.attributes = 'Add at least one option, such as size.'; const list = how === 'GENERATE' ? null : readList(how === 'ONE' ? [{ ...one, sku: one.sku ?? d.code }] : rows, how === 'ONE' ? [] : dims, scale); if (how === 'LIST' && list && !list.variants.length) miss.attributes ??= 'Enter at least one item in the list.'; setErrors(miss); setBad(list?.bad ?? new Map()); if (Object.keys(miss).length || list?.bad.size) return;
    void act.run(async () => {
      try { const r = await once((key) => api.post<{ id: string }>('/products', { ...d, basePriceMinor: price ?? 0, baseCostMinor: cost ?? 0, attributes: how === 'ONE' ? [] : dims, locationId: loc || home, variants: list?.variants ?? [] }, { key })); await refreshTopics(['products', 'variants', 'attributes', 'categories', 'brands']); toast(how === 'GENERATE' ? 'Product saved. Now choose the values.' : 'Product added.'); await nav(how === 'GENERATE' ? `/admin/products/${r.id}/generate` : `/admin/products/${r.id}`, { replace: true }); }
      catch (e) { if (e instanceof ApiError) { setErrors(Object.fromEntries(e.fields.filter((x) => !x.path.startsWith('variants')).map((x) => [x.path.split('.')[0]!, x.message]))); setBad(place(e.fields, list?.at ?? [], dims)); } throw e; }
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
        <Field label="Selling price" hint="Items without their own price use this.">{(p) => <MoneyInput {...p} value={price} onChange={setPrice} />}</Field><Field label="Reference cost">{(p) => <MoneyInput {...p} value={cost} onChange={setCost} />}</Field>
        <details className="sm:col-span-2 lg:col-span-4"><summary className="linkish inline-block py-2">More details</summary><div className="mt-2 grid gap-4 sm:grid-cols-3"><Field label="Tracking" hint="Cannot change once there is stock history.">{(p) => <select {...p} className="input" value={d.tracking} onChange={(e) => set({ tracking: e.target.value })}><option value="NONE">Count units only</option><option value="SERIAL">A serial number for every unit</option><option value="LOT">Lots with expiry dates</option></select>}</Field><Field label="Tax">{(p) => <select {...p} className="input" value={d.taxClass} onChange={(e) => set({ taxClass: e.target.value })}><option value="STANDARD">Taxed like other products</option><option value="EXEMPT">Exempt from tax</option></select>}</Field><Field label="Type" hint="A bundle takes its parts out of stock when sold.">{(p) => <select {...p} className="input" value={d.kind} onChange={(e) => set({ kind: e.target.value })}><option value="STANDARD">Normal product</option><option value="BUNDLE">Bundle of other items</option></select>}</Field><Field label="Description" className="sm:col-span-3">{(p) => <textarea {...p} rows={2} className="input" maxLength={2000} value={d.description} onChange={(e) => set({ description: e.target.value })} />}</Field><label className="flex items-center gap-3"><input type="checkbox" className="check" checked={d.draft} onChange={(e) => set({ draft: e.target.checked })} />Keep as a draft, hidden from the till</label></div></details>
      </section>
      <section className="panel space-y-4 p-4">
        <fieldset><legend className="mb-2 font-semibold">Which items does it have?</legend><div className="grid gap-2 md:grid-cols-3">{HOW.map(([k, l, h]) => <label key={k} className={cx('flex cursor-pointer items-start gap-3 rounded-lg border p-3', how === k ? 'border-accent bg-accent-wash' : 'border-line')}><input type="radio" name="how" className="mt-1 size-4 accent-accent" checked={how === k} onChange={() => setHow(k)} /><span><span className="block font-medium">{l}</span><span className="text-soft">{h}</span></span></label>)}</div></fieldset>
        {how !== 'ONE' && <><DimPicker dims={dims} onChange={setDims} />{errors.attributes && <p className="text-bad">{errors.attributes}</p>}</>}
        <LocationSelect label="Opening stock goes to" value={loc || home} onChange={setLoc} />
        {how === 'ONE' && <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{cell('sku', 'SKU', false, d.code || 'Same as the product code')}{cell('barcode', 'Barcode')}{cell('opening', 'Opening stock', true, '0')}{cell('reorder', 'Reorder at', true, '0')}</div>}
        {how === 'LIST' && dims.length > 0 && <ListEditor rows={rows} onChange={setRows} dims={dims} bad={bad} />}
      </section>
    </Page>
  );
}
