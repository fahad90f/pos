import { ArrowDown, ArrowUp } from 'lucide-react';
import { useState } from 'react';
import { api } from '../lib/api.ts';
import { plural } from '../lib/format.ts';
import { refreshTopics, useAction } from '../lib/query.ts';
import { Button, Dialog, ErrorNote, Spinner, Tabs, toast } from '../ui/kit.tsx';
import { Table } from '../ui/table.tsx';
import { Keep, Page, useFilters, useLookups, type Lookups } from './common.tsx';

/** Rename an option and its values, set their order, short codes and swatches. `only` limits what is shown to one product's values. */
type Editor = { a: Lookups['attributes'][number]; only?: ReadonlySet<string> };
export const OptionEditor = ({ a, ...p }: Editor) => <Keep key={a.id} value={a}>{(x, saved) => <Editing a={x} {...p} saved={saved} />}</Keep>;
function Editing({ a, only, saved }: Editor & { saved: () => void }) {
  const [label, setLabel] = useState(a.label); const [values, setValues] = useState(a.values); const [all, setAll] = useState(!only); const act = useAction(); const dirty = label !== a.label || JSON.stringify(values) !== JSON.stringify(a.values); const set = (id: string, p: object) => setValues(values.map((v) => (v.id === id ? { ...v, ...p } : v)));
  const list = all ? values : values.filter((v) => only!.has(v.id)); const move = (id: string, by: number) => { const near = list[list.findIndex((v) => v.id === id) + by]; if (!near) return; const next = [...values]; const i = next.findIndex((v) => v.id === id); const j = next.findIndex((v) => v.id === near.id); [next[i], next[j]] = [next[j]!, next[i]!]; setValues(next); };
  return (
    <section className="panel overflow-hidden">
      <div className="flex flex-wrap items-end gap-3 px-4 py-3"><label className="block"><span className="mb-1 block font-medium">Option name</span><input className="input" maxLength={60} value={label} onChange={(e) => setLabel(e.target.value)} /></label><p className="mr-auto pb-2.5 text-soft">{plural(list.length, 'value')}{only && values.length > only.size && <> used here, {values.length} in all. <button type="button" className="linkish" onClick={() => setAll(!all)}>{all ? 'Show only these' : 'Show all'}</button></>}</p><Button look="main" disabled={!dirty} busy={act.busy} onClick={() => act.run(async () => { await api.patch(`/attributes/${a.id}`, { label, values, expectedVersion: a.version }); saved(); toast(`${label} saved.`); await refreshTopics(['attributes', 'products', 'variants']); })}>Save {a.label.toLowerCase()}</Button></div>
      <ErrorNote error={act.error} className="mx-4 mb-3" />
      <div className="max-h-[60vh] overflow-y-auto"><table className="grid-table"><caption className="sr-only">Values of {a.label}</caption><thead><tr><th>Value</th><th>Short code</th><th>Swatch</th><th>Order</th></tr></thead><tbody>{list.map((v, i) => <tr key={v.id}><td><input aria-label={`Name of ${v.label}`} className="input min-w-40" maxLength={80} value={v.label} onChange={(e) => set(v.id, { label: e.target.value })} /></td><td><input aria-label={`Short code of ${v.label}`} className="input code w-32!" maxLength={24} value={v.code} onChange={(e) => set(v.id, { code: e.target.value.toUpperCase() })} /></td><td><span className="flex items-center gap-2"><input type="color" aria-label={`Color of ${v.label}`} className="h-11 w-14 rounded border border-line bg-paper p-1" value={v.swatch ?? '#ffffff'} onChange={(e) => set(v.id, { swatch: e.target.value })} />{v.swatch ? <Button small look="quiet" onClick={() => set(v.id, { swatch: null })}>Remove</Button> : <span className="text-soft">None</span>}</span></td><td><span className="flex"><Button small look="quiet" aria-label={`Move ${v.label} up`} disabled={!i} icon={<ArrowUp size={17} aria-hidden />} onClick={() => move(v.id, -1)} /><Button small look="quiet" aria-label={`Move ${v.label} down`} disabled={i === list.length - 1} icon={<ArrowDown size={17} aria-hidden />} onClick={() => move(v.id, 1)} /></span></td></tr>)}</tbody></table></div>
    </section>
  );
}
export function Lists() {
  const f = useFilters(); const tab = f.get('tab', 'options'); const lk = useLookups(); const [edit, setEdit] = useState<{ kind: 'categories' | 'brands'; id: string; name: string } | null>(null); const act = useAction(); const at = lk?.attributes.find((a) => a.id === f.get('id')) ?? lk?.attributes[0]; const names = (kind: 'categories' | 'brands') => <section className="panel overflow-hidden"><Table caption={kind} rows={lk![kind]} id={(x) => x.id} onOpen={(x) => setEdit({ kind, ...x })} empty="None yet. New ones appear when you use them on a product." cols={[{ key: 'n', label: 'Name', cell: (x) => x.name }]} /></section>;
  return (
    <Page title="Options, categories and brands" back={['/admin/products', 'All products']} narrow>
      <Tabs label="Lists" value={tab} onChange={(t) => f.set({ tab: t })} tabs={[['options', 'Options'], ['categories', 'Categories'], ['brands', 'Brands']]} />
      {!lk ? <Spinner /> : tab === 'options' ? <>{lk.attributes.length > 0 && <div className="flex flex-wrap gap-2">{lk.attributes.map((a) => <Button key={a.id} small look={a.id === at?.id ? 'main' : 'plain'} aria-pressed={a.id === at?.id} onClick={() => f.set({ id: a.id })}>{a.label}</Button>)}</div>}{at ? <OptionEditor key={at.id} a={at} /> : <p>No options yet. They appear when you add a product with sizes or colors.</p>}</> : names(tab as 'categories')}
      {edit && <Dialog title={`Rename ${edit.name}`} onClose={() => setEdit(null)} footer={<><Button onClick={() => setEdit(null)}>Cancel</Button><Button look="main" busy={act.busy} disabled={!edit.name.trim()} onClick={() => act.run(async () => { await api.patch(`/${edit.kind}/${edit.id}`, { name: edit.name.trim() }); toast('Renamed.'); setEdit(null); await refreshTopics(['categories', 'brands', 'products']); })}>Rename</Button></>}><label className="block"><span className="mb-1 block font-medium">Name</span><input data-autofocus className="input" maxLength={80} value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></label><p className="mt-2 text-soft">Every product that uses it shows the new name. Old receipts keep the old one.</p><ErrorNote error={act.error} className="mt-3" /></Dialog>}
    </Page>
  );
}
