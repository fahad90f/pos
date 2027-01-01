import { Plus, Trash2 } from 'lucide-react';
import { useId, useRef, useState, type ClipboardEvent } from 'react';
import { api } from '../lib/api.ts';
import { money, plural } from '../lib/format.ts';
import { refreshTopics, useAction, useOnce } from '../lib/query.ts';
import { DecimalInput, Field, MoneyInput } from '../ui/fields.tsx';
import { Button, Dialog, ErrorNote, Notice, toast } from '../ui/kit.tsx';
import { useLookups } from './common.tsx';
import type { ProductView } from './product.tsx';

interface Row { id: number; name: string; /** Null until somebody picks one. */ swatch: string | null; price: number | null; stock: number | null; other: Record<string, string> }
const isColor = (key: string) => /^colou?r$/.test(key);
/** What a color with a common name looks like, such as brown or navy. */
function guess(name: string): string | null {
  const word = name.toLowerCase().replace(/[^a-z]/g, ''); if (word === 'skin') return '#e8b98f'; const c = document.createElement('canvas').getContext('2d'); if (!c || !word) return null;
  c.fillStyle = '#010203'; c.fillStyle = word; return c.fillStyle === '#010203' || !/^#[0-9a-f]{6}$/.test(c.fillStyle) ? null : c.fillStyle;
}
/** The quick way to add colors to a product: a name, what it looks like, and how many there are. */
export function AddColors({ p, scale, loc, reload, onClose }: { p: ProductView; scale: number; loc: string; reload: () => Promise<unknown>; onClose: () => void }) {
  const lk = useLookups(); const act = useAction(); const once = useOnce(); const list = useId(); const mine = p.attributes.find((a) => isColor(a.key)); const others = p.attributes.filter((a) => a !== mine);
  const nextId = useRef(0); const fresh = (): Row => ({ id: nextId.current++, name: '', swatch: null, price: null, stock: null, other: Object.fromEntries(others.map((a) => [a.key, a.values.length === 1 ? a.values[0]!.label : ''])) });
  const [rows, setRows] = useState<Row[]>(() => [fresh(), fresh(), fresh()]); const [have, setHave] = useState(''); const [problem, setProblem] = useState(''); const known = lk?.attributes.find((a) => a.key === (mine?.key ?? 'color'));
  const set = (i: number, x: Partial<Row>) => setRows(rows.map((r, k) => (k === i ? { ...r, ...x } : r))); const used = rows.filter((r) => r.name.trim()); const shown = (r: Row) => known?.values.find((v) => v.label.toLowerCase() === r.name.trim().toLowerCase())?.swatch ?? r.swatch ?? guess(r.name);
  const paste = (e: ClipboardEvent, i: number) => { const names = e.clipboardData.getData('text/plain').split(/[\r\n\t,]+/).map((x) => x.trim()).filter(Boolean); if (names.length < 2) return; e.preventDefault(); const next = [...rows]; names.forEach((n, k) => { next[i + k] = { ...(next[i + k] ?? fresh()), name: n }; }); setRows(next); };
  const save = () => {
    const seen = new Set<string>(); for (const r of used) { const k = [r.name, ...others.map((a) => r.other[a.key])].join('|').toLowerCase(); if (seen.has(k)) return setProblem(`${r.name.trim()} is in the list twice.`); seen.add(k); const miss = others.find((a) => !r.other[a.key]?.trim()); if (miss) return setProblem(`Enter the ${miss.label.toLowerCase()} of ${r.name.trim()}.`); }
    if (!mine && p.stats.variants && !have.trim()) return setProblem('Enter the color of what you already have.'); setProblem('');
    void act.run(async () => {
      if (!mine) { await api.post(`/products/${p.id}/dimensions`, { attributes: [...p.attributes.map((a) => ({ key: a.key, label: a.label })), { key: 'color', label: 'Color' }], fill: { color: have.trim() }, commit: true }); await reload(); }
      const key = mine?.key ?? 'color'; const swatches = Object.fromEntries(used.map((r) => [r.name.trim(), shown(r)]).filter(([, c]) => c)); const own = have.trim() && !mine ? guess(have) : null; if (own) swatches[have.trim()] = own;
      const r = await once((k) => api.post<{ ids: string[] }>(`/products/${p.id}/variants`, { locationId: loc, swatches: { [key]: swatches }, variants: used.map((x) => ({ options: { ...Object.fromEntries(others.map((a) => [a.key, x.other[a.key]!.trim()])), [key]: x.name.trim() }, barcodes: [], priceMinor: x.price, costMinor: null, openingQty: x.stock ?? 0, reorderLevel: 0 })) }, { key: k }));
      await refreshTopics(['products', 'variants', 'attributes']); toast(`${plural(r.ids.length, 'color')} added.`); onClose();
    });
  };
  return (
    <Dialog title={`Add colors to ${p.name}`} wide onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button look="main" busy={act.busy} disabled={!used.length} onClick={save}>{used.length ? `Add ${plural(used.length, 'color')}` : 'Add colors'}</Button></>}>
      <div className="space-y-4">
        <ErrorNote error={act.error ?? (problem || null)} />
        {!mine && p.stats.variants > 0 && <Notice>This product had no colors until now. <Field label={p.stats.variants > 1 ? 'Color of the items you already have' : 'Color of the one you already have'} className="mt-2 max-w-72">{(x) => <input {...x} className="input" maxLength={80} autoComplete="off" value={have} onChange={(e) => setHave(e.target.value)} />}</Field></Notice>}
        <p className="text-soft">Type one color per row, or paste a list of names. An empty price follows the product: {money(p.basePriceMinor)}.</p>
        <datalist id={list}>{(known?.values ?? []).slice(0, 300).map((v) => <option key={v.id} value={v.label} />)}</datalist>
        <ul className="space-y-3">{rows.map((r, i) => { const head = (t: string) => (i ? <span className="sr-only">{t}, row {i + 1}</span> : t); return (
          <li key={r.id} className="flex flex-wrap items-end gap-2 border-b border-line pb-3 last:border-0 sm:border-0 sm:pb-0">
            <Field label={head('Color')} className="min-w-44 flex-1">{(x) => <input {...x} {...(i ? {} : { 'data-autofocus': true })} className="input" list={list} maxLength={80} autoComplete="off" value={r.name} onPaste={(e) => paste(e, i)} onChange={(e) => set(i, { name: e.target.value })} />}</Field>
            <Field label={head('Looks like')} className="w-20">{(x) => <input {...x} type="color" className="input block h-11 cursor-pointer p-1" value={shown(r) ?? '#ffffff'} onChange={(e) => set(i, { swatch: e.target.value })} />}</Field>
            {others.map((a) => <Field key={a.id} label={head(a.label)} className="w-36">{(x) => <><input {...x} className="input" list={`${list}-${a.key}`} maxLength={80} autoComplete="off" value={r.other[a.key] ?? ''} onChange={(e) => set(i, { other: { ...r.other, [a.key]: e.target.value } })} />{i === 0 && <datalist id={`${list}-${a.key}`}>{a.values.slice(0, 300).map((v) => <option key={v.id} value={v.label} />)}</datalist>}</>}</Field>)}
            <Field label={head('Price')} className="w-32">{(x) => <MoneyInput {...x} value={r.price} onChange={(price) => set(i, { price })} />}</Field>
            <Field label={head(p.unit === 'piece' ? 'Stock' : `Stock (${p.unit})`)} className="w-28">{(x) => <DecimalInput {...x} scale={scale} placeholder="0" value={r.stock} onChange={(stock) => set(i, { stock })} />}</Field>
            <Button look="quiet" aria-label={`Remove row ${i + 1}`} icon={<Trash2 size={17} aria-hidden />} onClick={() => setRows(rows.length > 1 ? rows.filter((_, k) => k !== i) : [fresh()])} />
          </li>); })}</ul>
        <Button small icon={<Plus size={17} aria-hidden />} onClick={() => setRows([...rows, fresh()])}>Another color</Button>
      </div>
    </Dialog>
  );
}
