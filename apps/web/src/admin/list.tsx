import type { FieldIssue } from '@pos/contracts';
import { parseDecimal } from '@pos/contracts';
import { Plus, Trash2 } from 'lucide-react';
import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent } from 'react';
import { ApiError, api } from '../lib/api.ts';
import { decimals, plural } from '../lib/format.ts';
import { refreshTopics, useAction, useOnce } from '../lib/query.ts';
import { Button, Dialog, ErrorNote, cx, toast } from '../ui/kit.tsx';

/** Rows typed or pasted by hand. Everything stays text until it is saved, so a mistake never erases what was typed. */
export type ListRow = Record<string, string>;
export type Col = [key: string, label: string, numeric: boolean, empty?: string];
const FIXED: Col[] = [['sku', 'SKU', false], ['barcode', 'Barcode', false], ['price', 'Price', true], ['cost', 'Cost', true], ['opening', 'Opening stock', true], ['reorder', 'Reorder at', true]];
/** As many as one request may add. */
export const LIST_MAX = 1000;
/** Column names as people write them in a spreadsheet, so a pasted heading finds its column. */
const heading = (h: string) => { const t = h.trim().toLowerCase().replace(/[\s_]+/g, ' ').replace(/colour/g, 'color'); return ({ stock: 'opening stock', qty: 'opening stock', quantity: 'opening stock', boxes: 'opening stock', 'opening qty': 'opening stock', 'sale price': 'price', 'selling price': 'price' } as Record<string, string>)[t] ?? t; };
export const blank = (n = 5): ListRow[] => Array.from({ length: n }, () => ({}));
export const used = (r: ListRow) => Object.values(r).some((v) => v.trim());

export interface VariantIn { sku?: string; barcodes: { code: string; type: 'INTERNAL' }[]; options: Record<string, string>; priceMinor: number | null; costMinor: number | null; openingQty: number; reorderLevel: number }
/** Checks the list and builds the request. Problems are keyed "row:column". A row without a type is added once in each of `types`. */
export function readList(rows: ListRow[], dims: { key: string; label: string }[], scale: number, types: string[] = []): { variants: VariantIn[]; at: number[]; bad: Map<string, string> } {
  const bad = new Map<string, string>(); const variants: VariantIn[] = []; const at: number[] = []; const seen = new Map<string, number>();
  const num = (r: ListRow, i: number, k: string, s: number) => { const t = r[k]?.trim() ?? ''; if (!t) return null; const x = parseDecimal(t, s); if (!x.ok || x.value < 0) { bad.set(`${i}:${k}`, x.ok ? 'This cannot be negative.' : `This ${x.reason}.`); return null; } return x.value; };
  const each = rows.flatMap((r, i): [ListRow, number][] => {
    if (!types.length || !used(r) || r['o:type']?.trim()) return [[r, i]]; if (types.length > 1 && (r.sku?.trim() || r.barcode?.trim())) bad.set(`${i}:o:type`, 'Enter the type, because this row has its own code.');
    return types.map((t) => [{ ...r, 'o:type': t }, i]);
  });
  each.forEach(([r, i]) => {
    if (!used(r)) return; const options: Record<string, string> = {}; for (const d of dims) { const v = r[`o:${d.key}`]?.trim() ?? ''; if (v) options[d.key] = v; else bad.set(`${i}:o:${d.key}`, `Enter the ${d.label.toLowerCase()}.`); }
    const combo = dims.map((d) => (options[d.key] ?? '').toLowerCase()).join('|'); if (dims.length && Object.keys(options).length === dims.length) { const first = seen.get(combo); if (first !== undefined) bad.set(`${i}:o:${dims[0]!.key}`, `Same options as row ${first + 1}.`); else seen.set(combo, i); }
    const sku = r.sku?.trim(); const code = r.barcode?.trim(); variants.push({ ...(sku ? { sku } : {}), barcodes: code ? [{ code, type: 'INTERNAL' }] : [], options, priceMinor: num(r, i, 'price', decimals()), costMinor: num(r, i, 'cost', decimals()), openingQty: num(r, i, 'opening', scale) ?? 0, reorderLevel: num(r, i, 'reorder', scale) ?? 0 }); at.push(i);
  });
  return { variants, at, bad };
}
/** Server messages such as "variants.3.sku" go back to the row the person sees. */
export const place = (issues: FieldIssue[], at: number[], dims: { key: string }[]) => new Map(issues.flatMap((f) => { const m = /^variants\.(\d+)(?:\.(\w+)(?:\.(\w+))?)?/.exec(f.path); if (!m) return []; const k = m[2] === 'options' ? `o:${m[3] ?? dims[0]?.key}` : ({ barcodes: 'barcode', priceMinor: 'price', costMinor: 'cost', openingQty: 'opening', reorderLevel: 'reorder' }[m[2] ?? ''] ?? 'sku'); return [[`${at[Number(m[1])]}:${k}`, f.message] as [string, string]]; }));

const bare: ReadonlyMap<string, string> = new Map();
/** One row. It is drawn again only when its own text or its own problems change, so a long list stays quick to type in. */
const Row = memo(function Row({ i, row, cols, bad, onCell, onPaste, onRemove }: { i: number; row: ListRow; cols: Col[]; bad: ReadonlyMap<string, string>; onCell: (i: number, k: string, v: string) => void; onPaste: (e: ClipboardEvent, i: number, c: number) => void; onRemove: (i: number) => void }) {
  return <tr className="border-t border-line"><td className="text-center text-[0.86rem] text-soft tab-nums">{i + 1}</td>{cols.map(([k, l, n, empty], c) => { const why = bad.get(`${i}:${k}`); return <td key={k} className="border-l border-line p-0"><input aria-label={`${l}, row ${i + 1}`} aria-invalid={!!why} title={why} className={cx('h-11 w-full min-w-28 bg-transparent px-2 focus-visible:outline-offset-[-3px]', n && 'num', why && 'bg-bad-wash text-bad')} inputMode={n ? 'decimal' : undefined} autoComplete="off" value={row[k] ?? ''} placeholder={empty ?? (k === 'sku' ? 'Made for you' : k === 'price' || k === 'cost' ? 'Product' : '')} onPaste={(e) => onPaste(e, i, c)} onChange={(e) => onCell(i, k, e.target.value)} />{why && <p className="px-2 pb-1 text-[0.85rem] text-bad">{why}</p>}</td>; })}<td><Button look="quiet" small aria-label={`Remove row ${i + 1}`} icon={<Trash2 size={17} aria-hidden />} onClick={() => onRemove(i)} /></td></tr>;
});
export function ListEditor({ rows, onChange, dims, bad, fixed = FIXED }: { rows: ListRow[]; onChange: (r: ListRow[]) => void; dims: { key: string; label: string }[]; bad: ReadonlyMap<string, string>; /** The columns after the options. */ fixed?: Col[] }) {
  const shape = JSON.stringify(dims.map((d) => [d.key, d.label])); const [note, setNote] = useState('');
  const cols = useMemo((): Col[] => [...(JSON.parse(shape) as [string, string][]).map(([k, l]): Col => [`o:${k}`, l, false]), ...fixed], [shape, fixed]);
  const now = useRef({ rows, onChange, cols }); useLayoutEffect(() => { now.current = { rows, onChange, cols }; });
  const onCell = useCallback((i: number, k: string, v: string) => now.current.onChange(now.current.rows.map((x, j) => (j === i ? { ...x, [k]: v } : x))), []);
  const onRemove = useCallback((i: number) => { const r = now.current.rows; now.current.onChange(r.length > 1 ? r.filter((_, j) => j !== i) : [{}]); }, []);
  const onPaste = useCallback((e: ClipboardEvent, r: number, c: number) => {
    const { rows: was, cols: all } = now.current; const text = e.clipboardData.getData('text/plain').replace(/\r/g, '').replace(/\n$/, ''); if (!/[\t\n]/.test(text)) return; e.preventDefault();
    let lines = text.split('\n').map((l) => l.split('\t')); const map = lines[0]!.map((h) => all.findIndex(([, l]) => heading(l) === heading(h))); const headed = map.filter((x) => x >= 0).length >= 2; const lost = headed ? lines[0]!.filter((h, k) => h.trim() && map[k]! < 0) : []; if (headed) lines = lines.slice(1);
    const next = [...was]; lines.slice(0, LIST_MAX - r).forEach((cells, i) => { const row: ListRow = { ...next[r + i] }; cells.forEach((v, k) => { const col = all[headed ? map[k]! : c + k]; if (col) row[col[0]] = v.trim(); }); next[r + i] = row; });
    for (let i = 0; i < next.length; i++) next[i] ??= {}; now.current.onChange(next); const max = LIST_MAX.toLocaleString('en'); setNote(`${plural(Math.min(lines.length, LIST_MAX - r), 'row')} pasted${headed ? ' and matched by column name' : ''}.${lost.length ? ` Left out, because the list has no such column: ${lost.map((h) => h.trim()).join(', ')}.` : ''}${lines.length > LIST_MAX - r ? ` This list holds ${max} rows. Add these, then paste the rest.` : ''}`);
  }, []);
  const own = useMemo(() => { const m = new Map<number, Map<string, string>>(); for (const [k, v] of bad) { const i = Number(k.slice(0, k.indexOf(':'))); const x = m.get(i); if (x) x.set(k, v); else m.set(i, new Map([[k, v]])); } return m; }, [bad]);
  return (
    <div>
      <div className="overflow-x-auto rounded-lg border border-line"><table className="w-full border-collapse"><caption className="sr-only">Items</caption><thead><tr><th className="w-10 bg-[#f7f9f8]"><span className="sr-only">Row</span></th>{cols.map(([k, l, n]) => <th key={k} scope="col" className={cx('border-l border-line bg-[#f7f9f8] px-2 py-2 text-[0.86rem] font-medium whitespace-nowrap text-soft', n ? 'text-right' : 'text-left')}>{l}</th>)}<th className="w-11 bg-[#f7f9f8]"><span className="sr-only">Remove</span></th></tr></thead>
        <tbody>{rows.map((r, i) => <Row key={i} i={i} row={r} cols={cols} bad={own.get(i) ?? bare} onCell={onCell} onPaste={onPaste} onRemove={onRemove} />)}</tbody></table></div>
      <div className="mt-2 flex flex-wrap items-center gap-3"><Button small icon={<Plus size={17} aria-hidden />} disabled={rows.length >= LIST_MAX} onClick={() => onChange([...rows, ...blank(rows.length < 10 ? 1 : 5)].slice(0, LIST_MAX))}>Add rows</Button><p role="status" className="text-soft">{note || 'Paste cells from Excel anywhere in the list. Empty prices follow the product.'}</p></div>
    </div>
  );
}
/** Add exact items to a family that already exists. */
export function AddItems({ productId, dims, scale, loc, onClose, onDone }: { productId: string; dims: { key: string; label: string }[]; scale: number; loc: string; onClose: () => void; onDone: () => void }) {
  const [rows, setRows] = useState(() => blank()); const [bad, setBad] = useState<ReadonlyMap<string, string>>(new Map()); const act = useAction(); const once = useOnce(); const n = rows.filter(used).length;
  const save = () => { const r = readList(rows, dims, scale); setBad(r.bad); if (r.bad.size || !r.variants.length) return; void act.run(async () => { try { const x = await once((key) => api.post<{ ids: string[] }>(`/products/${productId}/variants`, { variants: r.variants, locationId: loc }, { key })); toast(`${plural(x.ids.length, 'item')} added.`); await refreshTopics(['products', 'variants']); onDone(); } catch (e) { if (e instanceof ApiError) setBad(place(e.fields, r.at, dims)); throw e; } }); };
  return <Dialog title="Add items" full onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button look="main" busy={act.busy} disabled={!n} onClick={save}>Add {plural(n, 'item')}</Button></>}><ErrorNote error={act.error} className="mb-3" />{bad.size > 0 && !act.error && <ErrorNote error={`Fix the ${plural(bad.size, 'cell')} marked in red.`} className="mb-3" />}<ListEditor rows={rows} onChange={setRows} dims={dims} bad={bad} /></Dialog>;
}
