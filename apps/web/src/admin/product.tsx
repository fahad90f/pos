import type { Page as PageOf, Rec } from '@pos/contracts';
import { ArrowLeft, ArrowRight, Star, Trash2, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { z } from 'zod';
import { ApiError, api, qs } from '../lib/api.ts';
import { count, money, plural, priceRange, qty } from '../lib/format.ts';
import { refreshTopics, useAction, useGet } from '../lib/query.ts';
import { useMe } from '../lib/session.tsx';
import { Amount, Field, Form, MoneyInput, Pick, Text, Tick } from '../ui/fields.tsx';
import { Badge, Button, Dialog, Empty, ErrorNote, Loaded, Notice, Swatch, Tabs, Thumb, ask, toast } from '../ui/kit.tsx';
import { Pager, Table } from '../ui/table.tsx';
import { ExportMenu, Keep, LocationSelect, Menu, MenuItem, Page, SearchBox, Select, Stat, useFilters, useHome, useLookups } from './common.tsx';
import { DimPicker, Suggest } from './create.tsx';
import { VariantGrid } from './grid.tsx';
import { AddColors } from './colors.tsx';
import { AddItems } from './list.tsx';
import { OptionEditor } from './lists.tsx';
import { Matrix } from './matrix.tsx';
import { TonePicker } from './tone.tsx';
import { AuditTable } from './system.tsx';

export interface ProductAttr { id: string; key: string; label: string; values: { id: string; label: string; code: string; swatch: string | null; surchargeMinor: number }[] }
export type ProductView = Rec<'products'> & { category: string; brand: string; stats: { variants: number; active: number; minPrice: number | null; maxPrice: number | null; stock: number; low: number; soldOut: number }; incoming: number; hasHistory: boolean; stockByLocation: { id: string; name: string; stock: number }[]; attributes: ProductAttr[] };
const TABS: [string, string][] = [['details', 'Details'], ['options', 'Options'], ['items', 'Variants'], ['prices', 'Prices'], ['inventory', 'Inventory'], ['images', 'Images'], ['history', 'History']];
type Props = { p: ProductView; scale: number; reload: () => Promise<unknown> };

/** Archiving warns first when units, open orders or held carts would be affected. */
export async function archive(path: string, name: string, version: number, active: boolean) {
  if (!active && !(await ask(`Archive ${name}?`, 'It can no longer be sold. Its stock, receipts and history stay, and you can bring it back.', 'Archive', true))) return false;
  try { await api.patch(path, { active, expectedVersion: version }); }
  catch (e) { if (!(e instanceof ApiError && e.code === 'ARCHIVE_WARNING')) throw e; if (!(await ask('It is still in use', e.message, 'Archive anyway', true))) return false; await api.patch(path, { active, expectedVersion: version, acknowledge: true }); }
  toast(active ? 'Back on sale.' : 'Archived.'); await refreshTopics(['products', 'variants']); return true;
}
export function ProductPage() {
  const { id } = useParams(); const f = useFilters(); const nav = useNavigate(); const me = useMe(); const home = useHome(); const q = useGet<ProductView>(`/products/${id}`, ['products', 'variants', 'balances', 'attributes'], { keep: false }); const act = useAction(); const [copy, setCopy] = useState(false); const [add, setAdd] = useState(false); const [colors, setColors] = useState(false); const tab = f.get('tab', 'items');
  return (
    <Loaded q={q}>{(p) => { const unit = me.config.units.find((u) => u.code === p.unit); const scale = unit?.scale ?? 0; const reload = () => q.refetch(); const props = { p, scale, reload }; return (
      <Page title={<span className="flex items-center gap-3"><Thumb id={p.imageIds[0] ?? null} name={p.name} size={48} />{p.name}</span>} sub={<span className="flex flex-wrap items-center gap-2"><span className="code">{p.code}</span>{[p.category, p.brand].filter(Boolean).join(', ')}{p.draft && <Badge tone="warn">Draft</Badge>}{!p.active && <Badge>Archived</Badge>}{p.kind === 'BUNDLE' && <Badge>Bundle</Badge>}</span>} back={['/admin/products', 'All products']}
        actions={<>{p.draft && <Button look="main" busy={act.busy} onClick={() => act.run(async () => { await api.patch(`/products/${p.id}`, { draft: false, expectedVersion: p.version }); toast('Now visible at the till.'); await reload(); })}>Publish</Button>}{p.active && p.kind === 'STANDARD' && <Button onClick={() => setColors(true)}>Add colors</Button>}{p.attributes.length > 0 && p.active && <><Button onClick={() => setAdd(true)}>Add items</Button><Button onClick={() => void nav(`/admin/products/${p.id}/generate`)}>Generate</Button></>}<ExportMenu path="/exports/catalog" params={{ productId: p.id, status: 'all' }} /><Menu label="More"><MenuItem onClick={() => setCopy(true)}>Duplicate to a draft</MenuItem><MenuItem onClick={() => act.run(async () => { await api.patch(`/products/${p.id}`, { favorite: !p.favorite, expectedVersion: p.version }); await reload(); })}>{p.favorite ? 'Remove from till favorites' : 'Show in till favorites'}</MenuItem><MenuItem bad={p.active} onClick={() => act.run(async () => { if (await archive(`/products/${p.id}`, p.name, p.version, !p.active)) await reload(); })}>{p.active ? 'Archive product' : 'Bring back on sale'}</MenuItem></Menu></>}>
        <ErrorNote error={act.error} />
        <div className="grid grid-cols-2 gap-3 md:grid-cols-5"><Stat label="Items on sale" value={`${count(p.stats.active)} of ${count(p.stats.variants)}`} /><Stat label="Price" value={priceRange(p.stats.minPrice, p.stats.maxPrice)} /><Stat label="Sellable stock" value={`${qty(p.stats.stock, scale)}${scale ? ` ${p.unit}` : ''}`} note={p.incoming ? `${qty(p.incoming, scale)} on order` : undefined} /><Stat label="Low" value={count(p.stats.low)} tone={p.stats.low ? 'warn' : undefined} /><Stat label="Sold out" value={count(p.stats.soldOut)} tone={p.stats.soldOut ? 'bad' : undefined} /></div>
        <Tabs label="Product" tabs={TABS} value={tab} onChange={(t) => f.set({ tab: t, q: null })} />
        {tab === 'details' ? <Keep value={p}>{(x, saved) => <Details {...props} p={x} saved={saved} />}</Keep> : tab === 'options' ? <Options {...props} /> : tab === 'prices' ? <Keep value={p}>{(x, saved) => <Prices {...props} p={x} saved={saved} />}</Keep> : tab === 'inventory' ? <Inventory {...props} /> : tab === 'images' ? <Images {...props} /> : tab === 'history' ? <History id={p.id} /> : <Items p={p} onAdd={() => setAdd(true)} />}
        {copy && <Dialog title="Duplicate to a draft" onClose={() => setCopy(false)}><Form schema={z.object({ name: z.string().trim().min(1, 'Enter a name.').max(200), code: z.string().trim().min(1, 'Enter a code.').max(64) })} defaults={{ name: `${p.name} copy`, code: '' }} submit="Create draft" onCancel={() => setCopy(false)} onSubmit={async (v) => { const r = await api.post<{ id: string }>(`/products/${p.id}/duplicate`, v, { key: crypto.randomUUID() }); setCopy(false); toast('Draft created.'); await nav(`/admin/products/${r.id}`); }}><p>Copies the details, options, prices and images. Items, codes, stock and history are not copied.</p><Text name="name" label="New name" data-autofocus /><Text name="code" label="New product code" /></Form></Dialog>}
        {colors && <AddColors p={p} scale={scale} loc={home} reload={reload} onClose={() => setColors(false)} />}
        {add && <AddItems productId={p.id} dims={p.attributes} scale={scale} loc={home} onClose={() => setAdd(false)} onDone={() => { setAdd(false); void reload(); }} />}
      </Page>); }}</Loaded>
  );
}

/* ---------- Details ---------- */
const DetailForm = z.object({ name: z.string().trim().min(1, 'Enter a product name.').max(200), description: z.string().max(2000), category: z.string().max(80), brand: z.string().max(80), unit: z.string(), tracking: z.enum(['NONE', 'SERIAL', 'LOT']), taxClass: z.enum(['STANDARD', 'EXEMPT']), favorite: z.boolean(), draft: z.boolean(), boxQty: z.number().nullable(), group: z.string().max(60), tone: z.string().nullable() });
function Details({ p, scale, reload, saved }: Props & { saved: () => void }) {
  const lk = useLookups(); const me = useMe();
  return (
    <section className="panel max-w-4xl p-5">
      <Form schema={DetailForm} submit="Save details" defaults={{ name: p.name, description: p.description, category: p.category, brand: p.brand, unit: p.unit, tracking: p.tracking, taxClass: p.taxClass, favorite: p.favorite, draft: p.draft, boxQty: p.boxQty ?? null, group: p.group ?? '', tone: p.tone ?? null }}
        onSubmit={async ({ unit, tracking, ...v }) => { await api.patch(`/products/${p.id}`, { ...v, ...(unit !== p.unit ? { unit } : {}), ...(tracking !== p.tracking ? { tracking } : {}), expectedVersion: p.version }); saved(); toast('Product saved.'); await refreshTopics(['products', 'categories', 'brands']); await reload(); }}>
        {(f) => <><Text name="name" label="Name" /><Text name="description" label="Description" area /><div className="grid gap-4 sm:grid-cols-2"><Suggest label="Category" value={f.watch('category')} onChange={(v) => f.setValue('category', v, { shouldDirty: true })} options={(lk?.categories ?? []).map((c) => c.name)} /><Suggest label="Brand" value={f.watch('brand')} onChange={(v) => f.setValue('brand', v, { shouldDirty: true })} options={(lk?.brands ?? []).map((c) => c.name)} />
          <Pick name="unit" label="Sold by" options={me.config.units.map((u) => [u.code, u.label])} {...(p.hasHistory ? { hint: 'Fixed, because there is stock history.' } : {})} /><Pick name="tracking" label="Tracking" options={[['NONE', 'Count units only'], ['SERIAL', 'A serial number for every unit'], ['LOT', 'Lots with expiry dates']]} {...(p.hasHistory ? { hint: 'Fixed, because there is stock history.' } : {})} /><Pick name="taxClass" label="Tax" options={[['STANDARD', 'Taxed like other products'], ['EXEMPT', 'Exempt from tax']]} />
          <Amount name="boxQty" kind="qty" scale={scale} label={p.unit === 'piece' ? 'Pieces in a box' : `One box holds (${p.unit})`} hint="Fill this in if you also sell full boxes. The till then offers Piece and Box." /><Suggest label="Group" value={f.watch('group')} onChange={(v) => f.setValue('group', v.slice(0, 60), { shouldDirty: true })} options={lk?.groups ?? []} hint="Products with the same group share one box at the till, such as Yards. Leave empty for a box of its own." /></div>
          <TonePicker value={f.watch('tone')} onChange={(v) => f.setValue('tone', v, { shouldDirty: true })} />
          <Tick name="favorite" label="Show in till favorites" /><Tick name="draft" label="Draft, hidden from the till" /></>}
      </Form>
    </section>
  );
}

/* ---------- Options ---------- */
function Options({ p, reload }: Props) {
  const lk = useLookups(); const [move, setMove] = useState(false); const mine = p.attributes.map((a) => ({ a, full: lk?.attributes.find((x) => x.id === a.id) }));
  return (
    <div className="space-y-4">
      <section className="panel flex flex-wrap items-center justify-between gap-3 p-4"><div><h2>Items differ by {p.attributes.map((a) => a.label.toLowerCase()).join(', ') || 'nothing: this product has one item'}</h2><p className="text-soft">Every item has one value of each. {p.attributes.map((a) => `${a.label}: ${plural(a.values.length, 'value')}`).join('. ')}</p></div><Button onClick={() => setMove(true)}>Add or remove an option</Button></section>
      {p.attributes.length > 0 && <Notice>Names, codes and swatches are shared by every product that uses the same option. Changing a name does not change any SKU.</Notice>}
      {mine.map(({ a, full }) => full && <OptionEditor key={a.id} a={full} only={new Set(a.values.map((v) => v.id))} />)}
      {move && <Migrate p={p} onClose={() => setMove(false)} onDone={() => { setMove(false); void reload(); }} />}
    </div>
  );
}
interface Moved { conflicts: number; total: number; rows: { variantId: string; sku: string; after: Record<string, string>; problem: string | null }[] }
function Migrate({ p, onClose, onDone }: { p: ProductView; onClose: () => void; onDone: () => void }) {
  const [dims, setDims] = useState(p.attributes.map((a) => ({ key: a.key, label: a.label }))); const [fill, setFill] = useState<Record<string, string>>({}); const [own, setOwn] = useState<Record<string, Record<string, string>>>({}); const [view, setView] = useState<Moved | null>(null); const act = useAction(); const added = dims.filter((d) => !p.attributes.some((a) => a.key === d.key)); const gone = p.attributes.filter((a) => !dims.some((d) => d.key === a.key));
  const send = (commit: boolean) => api.post<Moved>(`/products/${p.id}/dimensions`, { attributes: dims, fill, perVariant: own, commit }); const items = p.stats.variants;
  return (
    <Dialog title="Change what tells the items apart" wide onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button busy={act.busy} disabled={!added.length && !gone.length} onClick={() => act.run(async () => setView(await send(false)))}>Preview</Button><Button look="main" busy={act.busy} disabled={!view || view.conflicts > 0} onClick={() => act.run(async () => { await send(true); toast('Options changed.'); await refreshTopics(['products', 'variants', 'attributes']); onDone(); })}>Apply to {plural(items, 'item')}</Button></>}>
      <div className="space-y-4"><p>SKUs, barcodes, stock and past receipts stay as they are. No two items may end up with the same values.</p><DimPicker dims={dims} onChange={(d) => { setDims(d); setView(null); }} />
        {added.map((d) => <Field key={d.key} label={`${d.label} of the existing items`} hint="Used for all of them unless you set one below after the preview.">{(x) => <input {...x} className="input" value={fill[d.key] ?? ''} onChange={(e) => { setFill({ ...fill, [d.key]: e.target.value }); setView(null); }} />}</Field>)}
        {gone.length > 0 && <Notice tone="warn">Removing {gone.map((g) => g.label.toLowerCase()).join(', ')} works only if the items still differ without it.</Notice>}<ErrorNote error={act.error} />
        {view && <><Notice tone={view.conflicts ? 'bad' : 'ok'}>{view.conflicts ? `${plural(view.conflicts, 'item')} would clash or miss a value. Give them their own value, or change the choice above.` : `All ${plural(view.total, 'item')} stay different from each other.`}</Notice><div className="max-h-72 overflow-y-auto rounded-lg border border-line"><Table caption="Items after the change" rows={view.rows} id={(r) => r.variantId} empty="No items yet" cols={[{ key: 's', label: 'SKU', cell: (r) => <span className="code">{r.sku}</span> }, { key: 'a', label: 'After', cell: (r) => dims.map((d) => r.after[d.key]).filter(Boolean).join(' / ') }, { key: 'p', label: 'Problem', cell: (r) => <span className="text-bad">{r.problem}</span> }, ...added.map((d) => ({ key: d.key, label: d.label, cell: (r: Moved['rows'][number]) => <input aria-label={`${d.label} of ${r.sku}`} className="input min-w-32" placeholder={fill[d.key]} value={own[r.variantId]?.[d.key] ?? ''} onChange={(e) => setOwn({ ...own, [r.variantId]: { ...own[r.variantId], [d.key]: e.target.value } })} /> }))]} /></div>{added.length > 0 && <p className="text-soft">After changing a value here, preview again.</p>}</>}</div>
    </Dialog>
  );
}

/* ---------- Variants: grid or two-way table ---------- */
function Items({ p, onAdd }: { p: ProductView; onAdd: () => void }) {
  const f = useFilters(); const home = useHome(); const nav = useNavigate(); const loc = f.get('locationId') || home; const [grid, setGrid] = useState(true); const status = f.get('status', 'all'); const options = Object.fromEntries(p.attributes.map((a) => [a.id, f.get(`o.${a.key}`)]).filter(([, v]) => v).map(([k, v]) => [k, [v!]])); const dir = (f.get('dir', 'asc') === 'desc' ? 'desc' : 'asc') as 'asc' | 'desc';
  if (!p.stats.variants) return <section className="panel"><Empty title="No items yet">Add the exact ones you carry, or generate them from a list of values.<span className="mt-3 flex justify-center gap-2"><Button look="main" onClick={() => void nav(`/admin/products/${p.id}/generate`)}>Generate combinations</Button><Button onClick={onAdd}>Add items</Button></span></Empty></section>;
  return (
    <div className="space-y-3">
      {grid ? <>
        <div className="flex flex-wrap items-end gap-3"><SearchBox value={f.get('q')} onChange={(v) => f.set({ q: v })} placeholder="SKU, barcode or option words" />{p.attributes.map((a) => <Select key={a.id} label={a.label} any="All" value={f.get(`o.${a.key}`)} onChange={(v) => f.set({ [`o.${a.key}`]: v })} options={a.values.map((v) => [v.id, v.label])} />)}<Select label="Status" value={status} onChange={(v) => f.set({ status: v === 'all' ? null : v })} options={[['all', 'All'], ['active', 'On sale'], ['archived', 'Archived']]} /><Select label="Stock" value={f.get('stock', 'all')} onChange={(v) => f.set({ stock: v === 'all' ? null : v })} options={[['all', 'Any'], ['in', 'In stock'], ['low', 'Low'], ['out', 'Sold out']]} /><LocationSelect value={loc} onChange={(v) => f.set({ locationId: v })} /></div>
        <VariantGrid loc={loc} attributes={p.attributes} filter={{ productId: p.id, q: f.get('q'), status: status as 'all', stock: f.get('stock', 'all'), options }} sort={f.get('sort', 'sku')} dir={dir} onSort={(sort, d) => f.set({ sort, dir: d })} tools={p.attributes.length > 1 && <Button small onClick={() => setGrid(false)}>Two-way table</Button>} />
      </> : <Matrix p={p} loc={loc} onList={(pick) => { setGrid(true); if (pick) f.set(Object.fromEntries(p.attributes.map((a) => [`o.${a.key}`, pick[a.id] ?? null]))); }} />}
    </div>
  );
}

/* ---------- Prices ---------- */
function Prices({ p, reload, saved }: Props & { saved: () => void }) {
  const [base, setBase] = useState<number | null>(p.basePriceMinor); const [cost, setCost] = useState<number | null>(p.baseCostMinor); const [extra, setExtra] = useState<Record<string, number | null>>(() => Object.fromEntries(p.attributes.flatMap((a) => a.values.map((v) => [v.id, v.surchargeMinor])))); const act = useAction(); const [view, setView] = useState<{ repriced: { variantId: string; sku: string; before: number; after: number }[]; repricedCount: number } | null>(null);
  const body = () => ({ basePriceMinor: base ?? 0, baseCostMinor: cost ?? 0, surcharges: { ...p.surcharges, ...Object.fromEntries(Object.entries(extra).map(([k, v]) => [k, v ?? 0])) }, expectedVersion: p.version });
  return (
    <section className="panel max-w-4xl space-y-4 p-5">
      <p>Items without their own price follow the product price, plus the differences below. Items with their own price do not move.</p>
      <div className="grid gap-4 sm:grid-cols-2"><Field label="Product price">{(x) => <MoneyInput {...x} value={base} onChange={setBase} />}</Field><Field label="Reference cost" hint="Used for new items. Costs already set on items stay.">{(x) => <MoneyInput {...x} value={cost} onChange={setCost} />}</Field></div>
      {p.attributes.map((a) => a.values.length <= 200 && <details key={a.id} open={a.values.some((v) => v.surchargeMinor)}><summary className="linkish inline-block py-1">Price differences by {a.label.toLowerCase()}</summary><div className="mt-2 grid gap-3 sm:grid-cols-3 lg:grid-cols-4">{a.values.map((v) => <Field key={v.id} label={<span className="inline-flex items-center gap-2"><Swatch color={v.swatch} />{v.label}</span>}>{(x) => <MoneyInput {...x} allowNegative value={extra[v.id] ?? null} onChange={(n) => setExtra({ ...extra, [v.id]: n })} />}</Field>)}</div></details>)}
      <ErrorNote error={act.error} /><div className="flex flex-wrap items-center gap-3"><Button look="main" busy={act.busy} disabled={base === null} onClick={() => act.run(async () => setView(await api.patch(`/products/${p.id}?preview=true`, body())))}>See which items change</Button><Link className="linkish" to={`/admin/products/${p.id}?tab=items`}>Set prices item by item</Link></div>
      {view && <Dialog title="Save these prices?" wide onClose={() => setView(null)} footer={<><Button onClick={() => setView(null)}>Back</Button><Button look="main" busy={act.busy} onClick={() => act.run(async () => { await api.patch(`/products/${p.id}`, body()); saved(); toast(view.repricedCount ? `${plural(view.repricedCount, 'item')} repriced.` : 'Prices saved.'); setView(null); await refreshTopics(['variants']); await reload(); })}>Save prices</Button></>}><p className="mb-3"><strong>{plural(view.repricedCount, 'item')}</strong> will get a new price. {count(p.stats.variants - view.repricedCount)} will not.</p><div className="max-h-96 overflow-y-auto rounded-lg border border-line"><Table caption="Items that change" rows={view.repriced} id={(r) => r.variantId} empty="No item changes price" cols={[{ key: 's', label: 'SKU', cell: (r) => <span className="code">{r.sku}</span> }, { key: 'b', label: 'Now', num: true, cell: (r) => money(r.before) }, { key: 'a', label: 'After', num: true, cell: (r) => <strong>{money(r.after)}</strong> }]} /></div>{view.repricedCount > view.repriced.length && <p className="mt-2 text-soft">The first {count(view.repriced.length)} are shown.</p>}<ErrorNote error={act.error} className="mt-3" /></Dialog>}
    </section>
  );
}

/* ---------- Inventory, images, history ---------- */
function Inventory({ p, scale }: Props) {
  return (
    <div className="space-y-4">
      <section className="panel overflow-hidden"><Table caption="Stock by location" rows={p.stockByLocation} id={(l) => l.id} empty="" cols={[{ key: 'n', label: 'Location', cell: (l) => l.name }, { key: 'q', label: 'Sellable units', num: true, cell: (l) => qty(l.stock, scale) }]} /></section>
      <p>{p.incoming ? `${qty(p.incoming, scale)} on order from suppliers. ` : 'Nothing is on order. '}Stock changes only through sales, returns, deliveries, counts and adjustments, so every unit can be traced.</p>
      <div className="flex flex-wrap gap-2"><Link className="btn btn-main" to={`/admin/stock?tab=product&productId=${p.id}`}>Set the quantities</Link><Link className="btn" to={`/admin/products/${p.id}?tab=items&stock=low`}>Low items</Link><Link className="btn" to={`/admin/products/${p.id}?tab=items&stock=out`}>Sold-out items</Link><Link className="btn" to={`/admin/stock?q=${encodeURIComponent(p.code)}`}>Stock levels</Link><Link className="btn" to="/admin/stock?tab=adjust">Adjust stock</Link><Link className="btn" to={`/admin/reports/movements?q=${encodeURIComponent(p.code)}`}>Movements</Link></div>
    </div>
  );
}
function Images({ p, reload }: Props) {
  const act = useAction(); const input = useRef<HTMLInputElement>(null); const save = (imageIds: string[]) => act.run(async () => { await api.patch(`/products/${p.id}`, { imageIds, expectedVersion: p.version }); await reload(); }); const swap = (i: number, j: number) => { const l = [...p.imageIds]; [l[i], l[j]] = [l[j]!, l[i]!]; void save(l); };
  const upload = (files: File[]) => act.run(async () => { const ids: string[] = []; for (const x of files.slice(0, 12 - p.imageIds.length)) ids.push((await api.upload<{ id: string }>('/media', x)).id); await api.patch(`/products/${p.id}`, { imageIds: [...p.imageIds, ...ids], expectedVersion: p.version }); toast(`${plural(ids.length, 'image')} added.`); await reload(); });
  return (
    <section className="panel space-y-4 p-5">
      <div className="flex flex-wrap items-center gap-3"><Button look="main" busy={act.busy} disabled={p.imageIds.length >= 12} icon={<Upload size={18} aria-hidden />} onClick={() => input.current?.click()}>Add images</Button><input ref={input} type="file" multiple aria-label="Image files" className="sr-only" accept="image/jpeg,image/png,image/webp" onChange={(e) => { const l = [...(e.target.files ?? [])]; if (l.length) void upload(l); e.target.value = ''; }} /><p className="text-soft">Up to 12, 10 MB each. The first one is shown at the till.</p></div><ErrorNote error={act.error} />
      {p.imageIds.length === 0 ? <Empty title="No images yet" /> : <ul className="flex flex-wrap gap-4">{p.imageIds.map((id, i) => <li key={id} className="w-44 rounded-lg border border-line p-2"><img src={`/api/v1/media/${id}?size=full`} alt={`${p.name}, image ${i + 1}`} className="h-40 w-full rounded object-contain" />{i === 0 && <p className="mt-1 flex items-center justify-center gap-1 text-soft"><Star size={15} aria-hidden />Main image</p>}<div className="mt-1 flex justify-center"><Button look="quiet" small aria-label="Move earlier" disabled={!i || act.busy} icon={<ArrowLeft size={17} aria-hidden />} onClick={() => swap(i, i - 1)} /><Button look="quiet" small aria-label="Move later" disabled={i === p.imageIds.length - 1 || act.busy} icon={<ArrowRight size={17} aria-hidden />} onClick={() => swap(i, i + 1)} /><Button look="quiet" small aria-label="Remove image" disabled={act.busy} icon={<Trash2 size={17} aria-hidden />} onClick={() => void save(p.imageIds.filter((x) => x !== id))} /></div></li>)}</ul>}
    </section>
  );
}
export function History({ id }: { id: string }) { const [page, setPage] = useState(1); const q = useGet<PageOf<Rec<'audit'>>>(`/products/${id}/history${qs({ page, pageSize: 25 })}`, ['audit', 'products', 'variants']); return <section className="panel overflow-hidden"><Loaded q={q}>{(r) => <><AuditTable rows={r.items} empty="No changes since it was added" />{r.total > 0 && <Pager {...r} onPage={setPage} noun="entries" />}</>}</Loaded></section>; }
