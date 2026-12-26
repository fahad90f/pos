import type { AdminVariantRow, Page as PageOf } from '@pos/contracts';
import { parseDecimal } from '@pos/contracts';
import { useQueries } from '@tanstack/react-query';
import { useVirtualizer } from '@tanstack/react-virtual';
import { ArrowDown, ArrowUp, Tag, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { api, messageOf } from '../lib/api.ts';
import { count, decimals, money, plural, qty } from '../lib/format.ts';
import { client, refreshTopics, useAction, useOnce } from '../lib/query.ts';
import { Button, Dialog, Empty, ErrorNote, Notice, Spinner, ask, cx, toast } from '../ui/kit.tsx';
import { Table } from '../ui/table.tsx';
import { BulkDialog, type Target } from './bulk.tsx';
import { ColumnMenu, usePref } from './common.tsx';

export interface GridFilter { q?: string; productId?: string; options?: Record<string, string[]>; status?: 'active' | 'archived' | 'all'; stock?: string; categoryId?: string; brandId?: string; sort?: string; dir?: 'asc' | 'desc' }
interface Patch { priceMinor?: number; costMinor?: number; reorderLevel?: number; active?: boolean }
interface Edit { row: AdminVariantRow; patch: Patch; bad: Record<string, { text: string; why: string }> }
type EditKey = keyof Patch;
interface GridCol { key: string; label: string; width: number; num?: boolean; edit?: EditKey; sort?: string; text: (v: AdminVariantRow) => string; cell?: (v: AdminVariantRow) => ReactNode }
const PAGE = 100; const ROW = 44; const CHECK = 48;
const BULK_ROWS = 5000;

const plain = (minor: number) => money(minor).replace(/,/g, '');
/** Turns typed or pasted text into a value for one column, or says what is wrong with it. */
function read(key: EditKey, text: string, v: AdminVariantRow): { value: number | boolean } | { why: string } {
  const t = text.trim();
  if (key === 'active') { if (/^(yes|y|1|true|active|on sale)$/i.test(t)) return { value: true }; if (/^(no|n|0|false|inactive|archived|off)$/i.test(t)) return { value: false }; return { why: 'Use Yes or No.' }; }
  if (!t) return { why: 'Enter a number.' };
  const r = parseDecimal(t, key === 'reorderLevel' ? v.scale : decimals()); if (!r.ok) return { why: `This ${r.reason}.` }; return r.value < 0 ? { why: 'This cannot be negative.' } : { value: r.value };
}
const current = (v: AdminVariantRow, k: EditKey) => v[k];

export function VariantGrid({ filter, loc, attributes, sort, dir, onSort, tools }: { filter: GridFilter; loc: string; attributes?: { id: string; key: string; label: string }[]; sort: string; dir: 'asc' | 'desc'; onSort: (by: string, dir: 'asc' | 'desc') => void; tools?: ReactNode }) {
  const nav = useNavigate(); const family = !!filter.productId;
  const all = useMemo<GridCol[]>(() => [
    { key: 'sku', label: 'SKU', width: 190, sort: 'sku', text: (v) => v.sku, cell: (v) => <Link className="linkish code" tabIndex={-1} to={`/admin/items/${v.id}`}>{v.sku}</Link> },
    ...(family ? (attributes ?? []).map((a): GridCol => ({ key: `o:${a.id}`, label: a.label, width: 130, text: (v) => v.options[a.key] ?? '' })) : [{ key: 'product', label: 'Product', width: 230, sort: 'product', text: (v: AdminVariantRow) => v.productName }, { key: 'options', label: 'Options', width: 170, text: (v: AdminVariantRow) => v.optionText }]),
    { key: 'barcode', label: 'Barcode', width: 160, text: (v) => v.barcodes[0]?.code ?? '', cell: (v) => <span className="code">{v.barcodes[0]?.code}{v.barcodes.length > 1 && <span className="text-soft"> +{v.barcodes.length - 1}</span>}</span> },
    { key: 'price', label: 'Price', width: 120, num: true, edit: 'priceMinor', sort: 'price', text: (v) => plain(v.priceMinor), cell: (v) => <span title={v.priceSource === 'INHERITED' ? 'Follows the product price' : undefined} className={v.priceSource === 'INHERITED' ? 'text-soft' : ''}>{money(v.priceMinor)}</span> },
    { key: 'cost', label: 'Cost', width: 120, num: true, edit: 'costMinor', sort: 'cost', text: (v) => plain(v.costMinor), cell: (v) => money(v.costMinor) },
    { key: 'stock', label: 'Sellable', width: 100, num: true, sort: 'stock', text: (v) => String(v.stock / 10 ** v.scale), cell: (v) => <span className={v.stock <= 0 ? 'font-semibold text-bad' : v.stock <= v.reorderLevel ? 'font-semibold text-warn' : ''}>{qty(v.stock, v.scale)}</span> },
    { key: 'reorder', label: 'Reorder at', width: 105, num: true, edit: 'reorderLevel', sort: 'reorder', text: (v) => String(v.reorderLevel / 10 ** v.scale), cell: (v) => qty(v.reorderLevel, v.scale) },
    { key: 'active', label: 'On sale', width: 95, edit: 'active', text: (v) => (v.active ? 'Yes' : 'No'), cell: (v) => (v.active ? 'Yes' : <span className="text-warn">No</span>) },
  ], [family, attributes]);
  const [hidden, setHidden] = usePref<string[]>(family ? 'grid.family' : 'grid.items', []); const cols = useMemo(() => all.filter((c) => c.key === 'sku' || !hidden.includes(c.key)), [all, hidden]);

  /* ---- Rows are fetched a page at a time as they come into view. The old rows stay until the new filter answers. ---- */
  const wanted = JSON.stringify({ filter: { ...filter, sort, dir }, locationId: loc }); const [key, setKey] = useState(wanted); const [loadError, setLoadError] = useState<unknown>(null);
  const spec = (k: string, page: number) => ({ queryKey: ['/variants/query', 'grid', k, page], queryFn: ({ signal }: { signal: AbortSignal }) => api.post<PageOf<AdminVariantRow>>('/variants/query', { ...(JSON.parse(k) as object), page, pageSize: PAGE }, { signal }), meta: { topics: ['variants', 'products', 'balances', 'attributes', 'settings'] } });
  useEffect(() => { if (wanted === key) return; let on = true; client.fetchQuery(spec(wanted, 1)).then(() => { if (on) { setKey(wanted); setLoadError(null); } }, (e: unknown) => { if (on) setLoadError(e); }); return () => { on = false; }; }, [wanted, key]);
  const [pages, setPages] = useState<number[]>([1]); const got = useQueries({ queries: pages.map((p) => spec(key, p)) }); const byPage = new Map(pages.map((p, i) => [p, got[i]?.data?.items])); const total = got[0]?.data?.total; const rowAt = (i: number) => byPage.get(Math.floor(i / PAGE) + 1)?.[i % PAGE];
  const box = useRef<HTMLDivElement>(null); const virt = useVirtualizer({ count: total ?? 0, getScrollElement: () => box.current, estimateSize: () => ROW, overscan: 8, scrollPaddingEnd: 58 }); const items = virt.getVirtualItems();
  const need = [1, ...new Set(items.map((x) => Math.floor(x.index / PAGE) + 1).filter((p) => p > 1))]; const needKey = need.join(); useEffect(() => setPages(needKey.split(',').map(Number)), [needKey]);
  const load = async (from: number, to: number) => { const out: AdminVariantRow[] = []; for (let p = Math.floor(from / PAGE) + 1; p <= Math.floor(to / PAGE) + 1; p++) { const r = await client.fetchQuery({ ...spec(key, p), staleTime: 30_000 }); r.items.forEach((v, i) => { const at = (p - 1) * PAGE + i; if (at >= from && at <= to) out.push(v); }); } return out; };

  /* ---- Selection: either a list of items, or everything that matches less the ones taken out ---- */
  const [every, setEvery] = useState(false); const [marks, setMarks] = useState<ReadonlySet<string>>(new Set()); const picked = every ? (total ?? 0) - marks.size : marks.size; const clear = () => { setEvery(false); setMarks(new Set()); };
  useEffect(() => { setEvery(false); setMarks(new Set()); box.current?.scrollTo({ top: 0 }); setCur({ r: 0, c: 1 }); setAnchor(null); }, [key]);
  const flip = (ids: string[], on?: boolean) => setMarks((m) => { const n = new Set(m); for (const id of ids) { const isOn = every ? !n.has(id) : n.has(id); const to = on ?? !isOn; if (to === isOn) continue; if (n.has(id)) n.delete(id); else n.add(id); } return n; });
  const [target, setTarget] = useState<{ t: Target; count: number } | null>(null); const act = useAction(); const once = useOnce();
  const capture = async (): Promise<{ t: Target; count: number }> => { if (!every) return { t: { ids: [...marks] }, count: marks.size }; const r = await api.post<{ selectionId: string; count: number }>('/variant-selections', { ...(JSON.parse(key) as object), exclude: [...marks] }); return { t: { selectionId: r.selectionId }, count: r.count }; };

  /* ---- Cursor, ranges and edits ---- */
  const [cur, setCur] = useState({ r: 0, c: 1 }); const [anchor, setAnchor] = useState<{ r: number; c: number } | null>(null); const [editing, setEditing] = useState<string | null>(null); const [edits, setEdits] = useState<ReadonlyMap<string, Edit>>(new Map()); const [say, setSay] = useState('');
  const a = anchor ?? cur; const range = { r1: Math.min(a.r, cur.r), r2: Math.max(a.r, cur.r), c1: Math.min(a.c, cur.c), c2: Math.max(a.c, cur.c) }; const inRange = (r: number, c: number) => r >= range.r1 && r <= range.r2 && c >= range.c1 && c <= range.c2; const dragging = useRef(false);
  /** Only the keyboard scrolls. If a click did, the second click of a double click would land on another row. */
  const go = (r: number, c: number, extend = false, scroll = true) => { const at = { r: Math.max(0, Math.min((total ?? 1) - 1, r)), c: Math.max(0, Math.min(cols.length, c)) }; if (extend) setAnchor(anchor ?? cur); else setAnchor(null); setCur(at); if (scroll) virt.scrollToIndex(at.r); };
  const change = (jobs: { v: AdminVariantRow; key: EditKey; text: string }[]) => setEdits((old) => {
    const n = new Map(old);
    for (const { v, key: k, text } of jobs) { const e = n.get(v.id) ?? { row: v, patch: {}, bad: {} }; const patch = { ...e.patch }; const bad = { ...e.bad }; delete patch[k]; delete bad[k]; const r = read(k, text, v); if ('why' in r) bad[k] = { text, why: r.why }; else if (r.value !== current(v, k)) Object.assign(patch, { [k]: r.value }); if (Object.keys(patch).length || Object.keys(bad).length) n.set(v.id, { row: e.row, patch, bad }); else n.delete(v.id); }
    return n;
  });
  const shown = (v: AdminVariantRow, c: GridCol) => { const e = c.edit && edits.get(v.id); if (!e) return c.text(v); const b = e.bad[c.edit!]; if (b) return b.text; const p = e.patch[c.edit!]; return p === undefined ? c.text(v) : c.text({ ...v, [c.edit!]: p }); };
  /** The item being typed into. Rows can move while typing, when someone adds or removes an item; the value stays with its item. */
  const typing = useRef<AdminVariantRow | null>(null); const under = rowAt(cur.r)?.id;
  useEffect(() => { const v = typing.current; if (editing === null || !v || !under || under === v.id) return; for (const [p, list] of byPage) { const i = list?.findIndex((x) => x.id === v.id) ?? -1; if (i >= 0) { setCur({ r: (p - 1) * PAGE + i, c: cur.c }); return; } } const c = cols[cur.c - 1]; if (c?.edit) change([{ v, key: c.edit, text: editing }]); setEditing(null); setSay(`${v.sku} is no longer in view. What you typed is kept with it.`); }, [under]);
  const start = (first?: string) => { const c = cols[cur.c - 1]; const v = rowAt(cur.r); if (!c?.edit || !v) return; if (c.edit === 'active') { change([{ v, key: 'active', text: shown(v, c) === 'Yes' ? 'No' : 'Yes' }]); return; } typing.current = v; setEditing(first ?? shown(v, c)); };
  const finish = (save: boolean, move?: [number, number]) => { const c = cols[cur.c - 1]; const v = typing.current; if (save && editing !== null && c?.edit && v) change([{ v, key: c.edit, text: editing }]); setEditing(null); if (move) go(cur.r + move[0], cur.c + move[1]); box.current?.focus({ preventScroll: true }); };
  const fillDown = () => void act.run(async () => { const from = rowAt(range.r1); if (!from || range.r1 === range.r2) return; const list = await load(range.r1 + 1, Math.min(range.r2, range.r1 + BULK_ROWS)); const use = cols.slice(range.c1 - 1, range.c2).filter((c) => c.edit); change(list.flatMap((v) => use.map((c) => ({ v, key: c.edit!, text: shown(from, c) })))); setSay(`Filled ${plural(list.length, 'row')}.`); });
  const copy = (e: ClipboardEvent) => { if (editing !== null) return; e.preventDefault(); const rows: string[] = []; for (let r = range.r1; r <= range.r2; r++) { const v = rowAt(r); if (!v) { setSay('Only rows that have been shown are copied. Use Export for a long list.'); break; } rows.push(cols.slice(Math.max(0, range.c1 - 1), range.c2).map((c) => shown(v, c)).join('\t')); } e.clipboardData.setData('text/plain', rows.join('\n')); setSay(`Copied ${plural(rows.length, 'row')}.`); };
  const paste = (e: ClipboardEvent) => {
    if (editing !== null) return; e.preventDefault(); const lines = e.clipboardData.getData('text/plain').replace(/\r/g, '').replace(/\n$/, '').split('\n').slice(0, BULK_ROWS).map((l) => l.split('\t')); if (!lines.length) return;
    // One copied value fills the whole chosen range; a block is laid out from the top left cell.
    const one = lines.length === 1 && lines[0]!.length === 1 ? lines[0]![0]! : null; const last = one !== null ? range.r2 : range.r1 + lines.length - 1;
    void act.run(async () => { const list = await load(range.r1, Math.min(last, (total ?? 1) - 1)); const jobs = list.flatMap((v, i) => (one !== null ? cols.slice(range.c1 - 1, range.c2).map((c) => ({ c, text: one })) : lines[i]!.map((text, k) => ({ c: cols[range.c1 - 1 + k], text }))).flatMap(({ c, text }) => (c?.edit ? [{ v, key: c.edit, text }] : []))); change(jobs); setSay(jobs.length ? `Pasted into ${plural(list.length, 'row')}. Nothing is saved yet.` : 'These columns cannot be edited here.'); });
  };
  const onKey = (e: KeyboardEvent) => {
    if (editing !== null || (e.target as HTMLElement).closest('a,button,input')) return; const k = e.key; const ctrl = e.ctrlKey || e.metaKey; const jump = Math.max(1, Math.floor((box.current?.clientHeight ?? 400) / ROW) - 2); const move: Record<string, [number, number]> = { ArrowDown: [1, 0], ArrowUp: [-1, 0], ArrowRight: [0, 1], ArrowLeft: [0, -1], PageDown: [jump, 0], PageUp: [-jump, 0], Tab: [0, e.shiftKey ? -1 : 1] };
    if (k === 'Tab' && (e.shiftKey ? cur.c === 0 : cur.c === cols.length)) return;
    if (move[k]) { e.preventDefault(); const [r, c] = move[k]; go(ctrl && r ? (r > 0 ? (total ?? 1) - 1 : 0) : cur.r + r, cur.c + c, e.shiftKey && k !== 'Tab'); }
    else if (k === 'Home' || k === 'End') { e.preventDefault(); go(ctrl ? (k === 'Home' ? 0 : (total ?? 1) - 1) : cur.r, k === 'Home' ? 1 : cols.length, e.shiftKey); }
    else if (k === ' ') { e.preventDefault(); const list = []; for (let r = range.r1; r <= range.r2; r++) { const v = rowAt(r); if (v) list.push(v.id); } const first = list[0]; if (first) flip(list, every ? marks.has(first) : !marks.has(first)); }
    else if (ctrl && k.toLowerCase() === 'd') { e.preventDefault(); fillDown(); }
    else if (k === 'Enter' || k === 'F2') { e.preventDefault(); start(); }
    else if (k === 'Delete' || k === 'Backspace') { e.preventDefault(); setEdits((old) => { const n = new Map(old); for (let r = range.r1; r <= range.r2; r++) { const v = rowAt(r); const x = v && n.get(v.id); if (!v || !x) continue; const patch = { ...x.patch }; const bad = { ...x.bad }; for (const c of cols.slice(Math.max(0, range.c1 - 1), range.c2)) if (c.edit) { delete patch[c.edit]; delete bad[c.edit]; } if (Object.keys(patch).length || Object.keys(bad).length) n.set(v.id, { ...x, patch, bad }); else n.delete(v.id); } return n; }); }
    else if (k === 'Escape' && anchor) { e.preventDefault(); e.stopPropagation(); setAnchor(null); }
    else if (k.length === 1 && !ctrl && !e.altKey && cols[cur.c - 1]?.edit && cols[cur.c - 1]!.edit !== 'active') { e.preventDefault(); start(k); }
  };
  const [review, setReview] = useState(false); const broken = [...edits.values()].reduce((n, e) => n + Object.keys(e.bad).length, 0);
  useEffect(() => { if (!edits.size) return; const warn = (e: BeforeUnloadEvent) => e.preventDefault(); addEventListener('beforeunload', warn); return () => removeEventListener('beforeunload', warn); }, [edits.size]);
  const template = `${CHECK}px ${cols.map((c) => `minmax(${c.width}px,${c.num || c.edit ? c.width : c.width * 2}fr)`).join(' ')}`; const width = CHECK + cols.reduce((n, c) => n + c.width, 0); const stick = 'sticky z-[1] bg-inherit';
  const headState = every ? marks.size === 0 : false; const headMixed = !headState && picked > 0;

  if (got[0]?.error && total === undefined) return <ErrorNote error={got[0].error} />;
  return (
    <section className="panel overflow-hidden" aria-busy={wanted !== key}>
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2">
        <p className="mr-auto font-medium tab-nums" data-testid="grid-count">{total === undefined ? 'Loading' : picked ? `${count(picked)} of ${plural(total, 'item')} selected` : plural(total, 'item')}{every && marks.size === 0 && <span className="font-normal text-soft"> (everything that matches)</span>}</p>
        {picked > 0 && <><Button small look="main" busy={act.busy} onClick={() => act.run(async () => setTarget(await capture()))}>Change selected</Button><Button small icon={<Tag size={16} aria-hidden />} onClick={() => act.run(async () => { const x = await capture(); await nav('/admin/labels', { state: x.t }); })}>Labels</Button><Button small onClick={() => act.run(async () => { const x = await capture(); if (!(await ask('Give barcodes to these items?', `Each of the ${plural(x.count, 'chosen item')} without a barcode gets a new internal one. Existing barcodes stay.`, 'Give barcodes'))) return; const r = await once((k) => api.post<{ assigned: number }>('/barcodes/generate', x.t, { key: k })); toast(r.assigned ? `${plural(r.assigned, 'barcode')} added.` : 'All of these already have a barcode.'); await refreshTopics(['variants']); })}>Give barcodes</Button><Button small look="quiet" aria-label="Clear selection" icon={<X size={18} aria-hidden />} onClick={clear} /></>}
        {tools}<ColumnMenu all={all.filter((c) => c.key !== 'sku').map((c) => [c.key, c.label])} shown={all.filter((c) => !hidden.includes(c.key)).map((c) => c.key)} onChange={(v) => setHidden(all.filter((c) => c.key !== 'sku' && !v.includes(c.key)).map((c) => c.key))} />
      </div>
      <ErrorNote error={act.error ?? loadError} className="m-3" />
      {total === undefined ? <Spinner /> : total === 0 ? <Empty title="No item matches">Change or clear the filters.</Empty> : (
        <div ref={box} role="grid" tabIndex={0} aria-label="Items" aria-rowcount={total + 1} aria-colcount={cols.length + 1} aria-multiselectable aria-activedescendant={`g-${cur.r}-${cur.c}`} data-testid="grid" className="relative overflow-auto outline-offset-[-3px]" style={{ height: `min(${total * ROW + 58}px, 64vh)` }} onKeyDown={onKey} onCopy={copy} onPaste={paste} onPointerUp={() => { dragging.current = false; }}>
          <div role="row" aria-rowindex={1} className="sticky top-0 z-[3] grid border-b border-line bg-[#f7f9f8] text-[0.86rem] font-medium text-soft" style={{ gridTemplateColumns: template, minWidth: width, height: 40 }}>
            <div role="columnheader" className={cx(stick, 'left-0 grid place-items-center')}><input type="checkbox" className="check" aria-label={`Select all ${count(total)} matching items`} checked={headState} ref={(el) => { if (el) el.indeterminate = headMixed; }} onChange={() => { if (every || picked) clear(); else setEvery(true); }} /></div>
            {cols.map((c, i) => { const on = sort === c.sort; return <div key={c.key} role="columnheader" aria-sort={on ? (dir === 'asc' ? 'ascending' : 'descending') : undefined} className={cx('flex items-center gap-1 px-3 whitespace-nowrap', c.num && 'justify-end', i === 0 && stick)} style={i === 0 ? { left: CHECK } : undefined}>{c.sort ? <button type="button" className="inline-flex min-h-8 items-center gap-1 hover:text-ink" onClick={() => onSort(c.sort!, on && dir === 'asc' ? 'desc' : 'asc')}>{c.label}{on && (dir === 'asc' ? <ArrowUp size={14} aria-hidden /> : <ArrowDown size={14} aria-hidden />)}</button> : c.label}</div>; })}
          </div>
          <div style={{ height: virt.getTotalSize(), minWidth: width, position: 'relative' }}>
            {items.map((it) => { const v = rowAt(it.index); const r = it.index; const e = v && edits.get(v.id); const sel = !!v && (every ? !marks.has(v.id) : marks.has(v.id)); return (
              <div key={it.key} role="row" aria-rowindex={r + 2} aria-selected={sel} className={cx('absolute inset-x-0 grid border-b border-[#e8edeb]', sel ? 'bg-accent-wash' : 'bg-paper')} style={{ gridTemplateColumns: template, height: ROW, top: it.start }}>
                <label id={`g-${r}-0`} role="gridcell" className={cx(stick, 'left-0 grid cursor-pointer place-items-center')}>{v && <input type="checkbox" tabIndex={-1} className="check" aria-label={`Select ${v.sku}`} checked={sel} onChange={() => flip([v.id])} />}</label>
                {cols.map((c, i) => { const at = r === cur.r && i + 1 === cur.c; const bad = c.edit && e?.bad[c.edit]; const changed = c.edit && e?.patch[c.edit] !== undefined; return (
                  <div key={c.key} id={`g-${r}-${i + 1}`} role="gridcell" aria-readonly={!c.edit} aria-invalid={!!bad} title={bad ? bad.why : undefined} style={i === 0 ? { left: CHECK } : undefined}
                    className={cx('flex min-w-0 items-center overflow-hidden px-3 whitespace-nowrap select-none', c.num && 'justify-end tab-nums', i === 0 && stick, bad ? 'bg-bad-wash! text-bad' : changed ? 'bg-warn-wash! font-semibold' : inRange(r, i + 1) && anchor ? 'bg-[#d5e9e3]!' : '', at && 'shadow-[inset_0_0_0_2px_var(--color-accent)]', c.edit && 'cursor-cell')}
                    onPointerDown={(ev) => { if ((ev.target as HTMLElement).closest('a,input')) return; if (ev.shiftKey) { ev.preventDefault(); go(r, i + 1, true, false); } else if (at && !anchor && editing === null && c.edit) start(); else { go(r, i + 1, false, false); dragging.current = ev.pointerType === 'mouse'; } box.current?.focus({ preventScroll: true }); }} onPointerEnter={(ev) => { if (dragging.current && ev.buttons === 1) { setAnchor(anchor ?? cur); setCur({ r, c: i + 1 }); } }}>
                    {!v ? <span className="h-3 w-3/4 rounded bg-[#e8edeb]" /> : at && editing !== null ? <input autoFocus aria-label={`${c.label} of ${v.sku}`} inputMode="decimal" className="num h-9 w-full rounded border border-accent bg-white px-2" value={editing} onChange={(ev) => setEditing(ev.target.value)} onBlur={() => finish(true)} onKeyDown={(ev) => { if (ev.key === 'Enter') { ev.preventDefault(); ev.stopPropagation(); finish(true, [ev.shiftKey ? -1 : 1, 0]); } else if (ev.key === 'Tab') { ev.preventDefault(); ev.stopPropagation(); finish(true, [0, ev.shiftKey ? -1 : 1]); } else if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); finish(false); } }} />
                      : bad ? bad.text || 'Empty' : <span className="truncate">{changed ? (c.cell ?? c.text)({ ...v, ...e.patch, ...(c.edit === 'priceMinor' ? { priceSource: 'EXPLICIT' as const } : {}) }) : (c.cell ?? c.text)(v)}</span>}
                  </div>); })}
              </div>); })}
          </div>
        </div>)}
      <p role="status" className="min-h-9 border-t border-line px-3 py-2 text-[0.9rem] text-soft">{say || 'Type in Price, Cost, Reorder at or On sale to change it. Shift and arrows choose a range; copy, paste and Ctrl+D work as in Excel.'}</p>
      {edits.size > 0 && <div className="flex flex-wrap items-center gap-2 border-t border-line bg-warn-wash px-3 py-2"><p className="mr-auto font-medium">{plural(edits.size, 'item')} changed, not saved{broken > 0 && <span className="text-bad">. {plural(broken, 'cell')} to fix (shown in red)</span>}</p><Button onClick={async () => { if (await ask('Discard these changes?', `${plural(edits.size, 'item')} will go back to the saved values.`, 'Discard changes', true)) setEdits(new Map()); }}>Discard</Button><Button look="main" disabled={broken > 0} onClick={() => setReview(true)} data-testid="grid-review">Review and save</Button></div>}
      {review && <ReviewEdits edits={[...edits.values()]} loc={loc} onClose={() => setReview(false)} onDone={(skipped) => { setReview(false); setEdits(new Map([...edits].filter(([, e]) => skipped.has(e.row.sku)))); }} />}
      {target && <BulkDialog target={target.t} count={target.count} loc={loc} onClose={() => setTarget(null)} onDone={() => { setTarget(null); clear(); }} />}
    </section>
  );
}

/* ---------- Before and after, shared by grid edits and bulk changes ---------- */
export interface BulkPreview { previewId: string; affected: number; errors: { sku: string; message: string }[]; warnings: { zero: number; belowCost: number; archivedWithStock: number }; sample: { id: string; sku: string; name: string; before: Record<string, unknown>; after: Record<string, unknown> }[] }
const WORD: Record<string, string> = { priceMinor: 'Price', costMinor: 'Cost', reorderLevel: 'Reorder at', targetLevel: 'Target', active: 'On sale', priceSource: 'Price from', listPrices: 'List prices' };
const say = (k: string, v: unknown, lists: Map<string, string>): string => (v === undefined || v === null ? '' : k === 'priceMinor' || k === 'costMinor' ? money(v as number) : k === 'active' ? (v ? 'Yes' : 'No') : k === 'priceSource' ? (v === 'INHERITED' ? 'product' : 'this item') : k === 'listPrices' ? Object.entries(v as Record<string, number>).map(([l, p]) => `${lists.get(l) ?? l} ${money(p)}`).join(', ') || 'none' : String(v));
export function PreviewBody({ p, lists }: { p: BulkPreview; lists: Map<string, string> }) {
  const w = p.warnings;
  return (
    <div className="space-y-3">
      <p className="text-[1.05rem]"><strong data-testid="affected">{plural(p.affected, 'item')}</strong> will change.</p>
      {p.errors.length > 0 && <Notice tone="bad" title={`${plural(p.errors.length, 'item')} cannot be changed and will be left as it is`}><ul className="max-h-32 overflow-y-auto">{p.errors.slice(0, 50).map((e, i) => <li key={i}><span className="code">{e.sku}</span> {e.message}</li>)}</ul></Notice>}
      {w.zero > 0 && <Notice tone="warn">{plural(w.zero, 'item')} would be free, with a price of zero.</Notice>}{w.belowCost > 0 && <Notice tone="warn">{plural(w.belowCost, 'item')} would sell below cost.</Notice>}{w.archivedWithStock > 0 && <Notice tone="warn">{plural(w.archivedWithStock, 'item')} still in stock would no longer be on sale.</Notice>}
      <div className="max-h-80 overflow-y-auto rounded-lg border border-line"><Table caption="Changes" rows={p.sample} id={(r) => r.id} empty="Nothing would change" cols={[{ key: 's', label: 'SKU', cell: (r) => <span className="code">{r.sku}</span> }, { key: 'n', label: 'Product', cell: (r) => r.name }, { key: 'c', label: 'Change', cell: (r) => Object.keys(r.after).map((k) => <div key={k}>{WORD[k] ?? k}: <s className="text-soft">{say(k, r.before[k], lists)}</s> {say(k, r.after[k], lists)}</div>) }]} /></div>
      {p.affected > p.sample.length && <p className="text-soft">The first {count(p.sample.length)} are shown. Every one of the {count(p.affected)} was worked out and is saved together.</p>}
    </div>
  );
}
function ReviewEdits({ edits, loc, onClose, onDone }: { edits: Edit[]; loc: string; onClose: () => void; onDone: (skipped: Set<string>) => void }) {
  const act = useAction(); const once = useOnce(); const [p, setP] = useState<BulkPreview | null>(null); const [error, setError] = useState(''); const body = useRef({ edits: edits.map((e) => ({ id: e.row.id, version: e.row.version, ...e.patch })), locationId: loc });
  useEffect(() => { api.post<BulkPreview>('/prices/preview', body.current).then(setP, (e: unknown) => setError(messageOf(e))); }, []);
  return <Dialog title="Save these changes?" wide onClose={onClose} footer={<><Button onClick={onClose}>Keep editing</Button><Button look="main" data-testid="grid-save" busy={act.busy} disabled={!p?.affected} onClick={() => act.run(async () => { const r = await once((k) => api.post<{ changed: number }>('/prices/commit', { previewId: p!.previewId }, { key: k })); toast(`${plural(r.changed, 'item')} saved.`); await refreshTopics(['variants', 'products', 'balances']); onDone(new Set(p!.errors.map((x) => x.sku))); })}>Save {p ? plural(p.affected, 'item') : ''}</Button></>}><ErrorNote error={act.error ?? error} />{p ? <PreviewBody p={p} lists={new Map()} /> : !error && <Spinner label="Working out the changes" />}</Dialog>;
}
