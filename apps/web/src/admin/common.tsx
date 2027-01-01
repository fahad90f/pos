import type { AdminVariantRow, Page as PageOf } from '@pos/contracts';
import { ChevronDown, Search } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api, qs } from '../lib/api.ts';
import { money, qty, shiftDay, today } from '../lib/format.ts';
import { useDebounced, useGet } from '../lib/query.ts';
import { useMe, useSession } from '../lib/session.tsx';
import { Button, Dialog, Notice, cx, toast } from '../ui/kit.tsx';

/* ---------- Page frame ---------- */
export function Page({ title, sub, actions, back, children, narrow }: { title: ReactNode; sub?: ReactNode; actions?: ReactNode; back?: [string, string]; children: ReactNode; narrow?: boolean }) {
  return (
    <main className="min-h-0 flex-1 overflow-y-auto p-3 sm:p-5">
      <div className={cx('mx-auto space-y-4', narrow ? 'max-w-4xl' : 'max-w-[1500px]')}>
        <header className="flex flex-wrap items-end gap-x-3 gap-y-2">
          <div className="mr-auto min-w-0">{back && <Link to={back[0]} className="linkish mb-0.5 inline-block">{back[1]}</Link>}<h1 className="break-words">{title}</h1>{sub && <div className="text-soft">{sub}</div>}</div>
          {actions}
        </header>
        {children}
      </div>
    </main>
  );
}

/* ---------- Filters live in the address, so links, the back button and reloads keep them ---------- */
export type Patch = Record<string, string | number | null | undefined>;
export function useFilters() {
  const [params, setParams] = useSearchParams();
  const set = useCallback((patch: Patch) => setParams((old) => {
    const n = new URLSearchParams(old); if (!('page' in patch)) n.delete('page');
    for (const [k, v] of Object.entries(patch)) if (v === null || v === undefined || v === '') n.delete(k); else n.set(k, String(v));
    return n;
  }, { replace: true }), [setParams]);
  const get = (k: string, fallback = '') => params.get(k) ?? fallback;
  return { get, set, page: Math.max(1, Number(params.get('page')) || 1), params };
}
/** A search box that waits for a pause in typing before it changes the address. */
export function SearchBox({ value, onChange, placeholder, label = 'Search', className }: { value: string; onChange: (v: string) => void; placeholder?: string; label?: string; className?: string }) {
  const [text, setText] = useState(value); const slow = useDebounced(text, 220); const sent = useRef(value); const id = useId(); const cb = useRef(onChange); cb.current = onChange;
  useEffect(() => { if (slow !== sent.current) { sent.current = slow; cb.current(slow); } }, [slow]);
  useEffect(() => { if (value !== sent.current) { sent.current = value; setText(value); } }, [value]);
  return <div className={cx('relative min-w-52 flex-1', className)}><label htmlFor={id} className="mb-1 block font-medium">{label}</label><Search size={18} aria-hidden className="pointer-events-none absolute bottom-3.5 left-3 text-soft" /><input id={id} type="search" autoComplete="off" className="input pl-10!" placeholder={placeholder} value={text} onChange={(e) => setText(e.target.value)} /></div>;
}
export function Select({ label, value, onChange, options, className, any }: { label: string; value: string; onChange: (v: string) => void; options: [string, string][]; className?: string; any?: string }) {
  const id = useId();
  return <div className={cx('min-w-32', className)}><label htmlFor={id} className="mb-1 block font-medium">{label}</label><select id={id} className="input" value={value} onChange={(e) => onChange(e.target.value)}>{any !== undefined && <option value="">{any}</option>}{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>;
}
export const named = (l: { id: string; name: string }[] | undefined): [string, string][] => (l ?? []).map((x) => [x.id, x.name]);

export interface Lookups {
  categories: { id: string; name: string }[]; brands: { id: string; name: string }[]; suppliers: { id: string; name: string }[]; staff: { id: string; name: string }[]; locations: { id: string; name: string; active: boolean }[]; registers: { id: string; name: string; locationId: string; active: boolean }[];
  attributes: { id: string; key: string; label: string; version: number; values: { id: string; label: string; code: string; swatch: string | null }[] }[]; skuPattern: string; confirmAbove: number; groups: string[];
}
export const useLookups = () => useGet<Lookups>('/lookups', ['categories', 'brands', 'attributes', 'locations', 'registers', 'suppliers', 'users', 'settings']).data;
/** Shown only when the store has more than one location. */
export function LocationSelect({ value, onChange, any, label = 'Location' }: { value: string; onChange: (v: string) => void; any?: string; label?: string }) {
  const l = useLookups()?.locations.filter((x) => x.active) ?? []; if (l.length < 2) return null;
  return <Select label={label} value={value || (any === undefined ? l[0]!.id : '')} onChange={onChange} options={named(l)} {...(any === undefined ? {} : { any })} />;
}
export const useHome = () => { const me = useMe(); const l = useLookups()?.locations.filter((x) => x.active); return me.register?.locationId ?? l?.[0]?.id ?? 'MAIN'; };

const month = (d: string) => `${d.slice(0, 7)}-01`;
export const RANGES: [string, string, (t: string) => [string, string]][] = [
  ['today', 'Today', (t) => [t, t]], ['yesterday', 'Yesterday', (t) => [shiftDay(t, -1), shiftDay(t, -1)]], ['7d', 'Last 7 days', (t) => [shiftDay(t, -6), t]], ['30d', 'Last 30 days', (t) => [shiftDay(t, -29), t]],
  ['month', 'This month', (t) => [month(t), t]], ['last', 'Last month', (t) => [month(shiftDay(month(t), -1)), shiftDay(month(t), -1)]], ['year', 'This year', (t) => [`${t.slice(0, 4)}-01-01`, t]],
];
export function DateRange({ from, to, onChange, any }: { from: string; to: string; onChange: (p: { from: string | null; to: string | null }) => void; any?: boolean }) {
  const t = today(); const hit = !from && !to ? 'any' : (RANGES.find(([, , f]) => { const [a, b] = f(t); return a === from && b === to; })?.[0] ?? 'custom'); const id = useId();
  return (
    <div className="flex flex-wrap items-end gap-2">
      <Select label="Period" className="min-w-36" value={hit} onChange={(v) => { if (v === 'any') return onChange({ from: null, to: null }); const r = RANGES.find((x) => x[0] === v); if (r) { const [a, b] = r[2](t); onChange({ from: a, to: b }); } }} options={[...(any ? [['any', 'Any date'] as [string, string]] : []), ...RANGES.map(([k, l]) => [k, l] as [string, string]), ...(hit === 'custom' ? [['custom', 'Chosen dates'] as [string, string]] : [])]} />
      <div><label htmlFor={`${id}f`} className="mb-1 block font-medium">From</label><input id={`${id}f`} type="date" className="input w-40!" value={from} max={to || undefined} onChange={(e) => onChange({ from: e.target.value || null, to: to || e.target.value || null })} /></div>
      <div><label htmlFor={`${id}t`} className="mb-1 block font-medium">To</label><input id={`${id}t`} type="date" className="input w-40!" value={to} min={from || undefined} onChange={(e) => onChange({ from: from || e.target.value || null, to: e.target.value || null })} /></div>
    </div>
  );
}

/* ---------- Personal preferences, kept on the server with the account ---------- */
export function usePref<T>(key: string, fallback: T): [T, (v: T) => void] {
  const me = useMe(); const { setMe } = useSession(); const v = (me.user.prefs[key] as T | undefined) ?? fallback;
  return [v, (n) => { setMe({ ...me, user: { ...me.user, prefs: { ...me.user.prefs, [key]: n } } }); api.post('/auth/prefs', { key, value: n }).catch((e: Error) => toast(`Your display choice was not saved. ${e.message}`, 'warn')); }];
}
/** Named filter presets: the saved value is the query string of the page. */
export function SavedViews({ prefKey, keys }: { prefKey: string; keys: string[] }) {
  const { params, set } = useFilters(); const [views, setViews] = usePref<{ name: string; q: string }[]>(`views.${prefKey}`, []); const [naming, setNaming] = useState(false); const [name, setName] = useState('');
  const now = new URLSearchParams(keys.flatMap((k) => (params.get(k) ? [[k, params.get(k)!]] : []))).toString(); const on = views.find((v) => v.q === now);
  const apply = (q: string) => { const p = new URLSearchParams(q); set(Object.fromEntries(keys.map((k) => [k, p.get(k)]))); };
  const save = () => { const n = name.trim(); if (!n) return; setViews([...views.filter((v) => v.name !== n), { name: n, q: now }].slice(-30)); setNaming(false); setName(''); toast(`Saved the view "${n}".`); };
  return (
    <div className="flex items-end gap-1">
      {views.length > 0 && <Select label="Saved view" value={on?.name ?? ''} any="Choose" onChange={(n) => { const v = views.find((x) => x.name === n); if (v) apply(v.q); }} options={views.map((v) => [v.name, v.name])} />}
      {on ? <Button onClick={() => { setViews(views.filter((v) => v !== on)); toast(`Removed the view "${on.name}".`); }}>Remove view</Button> : now ? <Button onClick={() => setNaming(true)}>Save view</Button> : null}
      {naming && <Dialog title="Save this view" onClose={() => setNaming(false)} footer={<><Button onClick={() => setNaming(false)}>Cancel</Button><Button look="main" disabled={!name.trim()} onClick={save}>Save view</Button></>}><label className="block"><span className="mb-1 block font-medium">Name</span><input data-autofocus className="input" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') save(); }} /></label><p className="mt-2 text-soft">The current search, filters and sort order are saved for your account.</p></Dialog>}
    </div>
  );
}
/** A small menu that closes when something outside it is used. */
export function Menu({ label, children, icon, small, look }: { label: ReactNode; children: ReactNode; icon?: ReactNode; small?: boolean; look?: 'plain' | 'main' | 'quiet' }) {
  const [open, setOpen] = useState(false); const box = useRef<HTMLDivElement>(null);
  useEffect(() => { if (!open) return; const out = (e: Event) => { if (!box.current?.contains(e.target as Node)) setOpen(false); }; const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); box.current?.querySelector('button')?.focus(); } }; document.addEventListener('pointerdown', out); document.addEventListener('keydown', esc); return () => { document.removeEventListener('pointerdown', out); document.removeEventListener('keydown', esc); }; }, [open]);
  return <div ref={box} className="relative"><Button aria-expanded={open} small={!!small} look={look ?? 'plain'} icon={icon} onClick={() => setOpen(!open)}>{label}<ChevronDown size={16} aria-hidden /></Button>{open && <div className="absolute right-0 z-30 mt-1 max-h-[60vh] min-w-56 overflow-y-auto rounded-lg border border-line bg-paper py-1 shadow-xl">{children}</div>}</div>;
}
export const MenuItem = ({ onClick, children, bad }: { onClick: () => void; children: ReactNode; bad?: boolean }) => <button type="button" className={cx('flex min-h-11 w-full items-center px-4 text-left hover:bg-page', bad && 'text-bad')} onClick={onClick}>{children}</button>;
export function ColumnMenu({ all, shown, onChange }: { all: [string, string][]; shown: string[]; onChange: (v: string[]) => void }) {
  return <Menu label="Columns">{all.map(([k, l]) => <label key={k} className="flex min-h-10 cursor-pointer items-center gap-3 px-4 hover:bg-page"><input type="checkbox" className="check" checked={shown.includes(k)} onChange={(e) => onChange(all.map((x) => x[0]).filter((x) => (x === k ? e.target.checked : shown.includes(x))))} />{l}</label>)}</Menu>;
}
export const download = (path: string) => void api.download(path).catch((e: Error) => toast(e.message, 'bad'));
export const ExportMenu = ({ path, params }: { path: string; params: Record<string, string | null | undefined> }) => <Menu label="Export"><MenuItem onClick={() => download(`${path}${qs({ ...params, format: 'xlsx' })}`)}>Excel (.xlsx)</MenuItem><MenuItem onClick={() => download(`${path}${qs({ ...params, format: 'csv' })}`)}>CSV</MenuItem></Menu>;

/* ---------- Finding one item to put on a document ---------- */
export function ItemSearch({ onPick, locationId, label = 'Add an item', autoFocus, stock }: { onPick: (v: AdminVariantRow) => void; locationId?: string; label?: string; autoFocus?: boolean; /** Shows the price and what is in stock next to each match. */ stock?: boolean }) {
  const [q, setQ] = useState(''); const term = useDebounced(q.trim(), 160); const [rows, setRows] = useState<AdminVariantRow[]>([]); const [at, setAt] = useState(0); const [note, setNote] = useState(''); const id = useId(); const input = useRef<HTMLInputElement>(null);
  const find = useCallback((text: string, signal?: AbortSignal) => api.post<PageOf<AdminVariantRow>>('/variants/query', { filter: { q: text, status: 'active' }, pageSize: 8, ...(locationId ? { locationId } : {}) }, { signal }), [locationId]);
  useEffect(() => { if (!term) { setRows([]); setNote(''); return; } const c = new AbortController(); find(term, c.signal).then((r) => { setRows(r.items); setAt(0); setNote(r.total ? '' : `Nothing matches ${term}`); }, () => undefined); return () => c.abort(); }, [term, find]);
  const pick = (v: AdminVariantRow) => { onPick(v); setQ(''); setRows([]); input.current?.focus(); };
  const enter = async () => { const text = q.trim(); if (!text) return; if (text === term && rows[at]) return pick(rows[at]); const r = await find(text).catch((e: Error) => { setNote(e.message); return null; }); if (r?.items.length === 1) pick(r.items[0]!); else if (r) { setRows(r.items); setNote(r.items.length ? '' : `Nothing matches ${text}`); } };
  return (
    <div className="relative">
      <label htmlFor={id} className="mb-1 block font-medium">{label}</label>
      <input ref={input} id={id} autoFocus={autoFocus} className="input" autoComplete="off" role="combobox" aria-expanded={rows.length > 0} aria-controls={`${id}l`} aria-activedescendant={rows.length ? `${id}-${at}` : undefined} placeholder="Scan, or type a SKU, name or option" value={q} onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setAt((x) => Math.max(0, Math.min(rows.length - 1, x + (e.key === 'ArrowDown' ? 1 : -1)))); } else if (e.key === 'Enter') { e.preventDefault(); void enter(); } else if (e.key === 'Escape' && q) { e.preventDefault(); e.stopPropagation(); setQ(''); } }} />
      {rows.length > 0 && <ul id={`${id}l`} role="listbox" className="absolute z-20 mt-1 max-h-80 w-full overflow-y-auto rounded-lg border border-line bg-paper py-1 shadow-xl">{rows.map((v, i) => <li key={v.id} id={`${id}-${i}`} role="option" aria-selected={i === at} className={cx('flex min-h-11 cursor-pointer items-center gap-3 px-3 py-1', i === at && 'bg-accent-wash')} onPointerEnter={() => setAt(i)} onPointerDown={(e) => { e.preventDefault(); pick(v); }}><span className="min-w-0 flex-1"><span className="block truncate font-medium">{v.productName}</span><span className="block truncate text-soft">{v.optionText} <span className="code">{v.sku}</span></span></span>{stock && <span className="flex-none text-right tab-nums"><span className="block">{money(v.priceMinor)}</span><span className={cx('block', v.stock > 0 ? 'text-soft' : 'text-bad')}>{v.stock > 0 ? `${qty(v.stock, v.scale)} in stock` : 'None in stock'}</span></span>}</li>)}</ul>}
      {note && <p className="mt-1 text-soft" role="status">{note}</p>}
    </div>
  );
}
export const Stat = ({ label, value, note, to, tone }: { label: string; value: ReactNode; note?: ReactNode; to?: string; tone?: 'warn' | 'bad' | undefined }) => {
  const body = <><span className="block text-soft">{label}</span><span className={cx('mt-0.5 block text-[1.45rem] leading-tight font-semibold tab-nums', tone === 'bad' && 'text-bad', tone === 'warn' && 'text-warn')}>{value}</span>{note && <span className="mt-0.5 block text-[0.9rem] text-soft">{note}</span>}</>;
  return to ? <Link to={to} className="panel block px-4 py-3 hover:border-[#9db3ad]">{body}</Link> : <div className="panel px-4 py-3">{body}</div>;
};

/** Holds an open form steady when its record changes elsewhere. An untouched form follows the new values. One that was touched keeps its text and says what happened, and its save is refused until the new values are loaded. */
export function Keep<T extends { version: number }>({ value, children }: { value: T; children: (shown: T, saved: () => void) => ReactNode }) {
  const [old, setOld] = useState(value); const [touched, setTouched] = useState(false); const late = value.version !== old.version; const shown = late ? old : value;
  if (late && !touched) setOld(value); // During the render, not after it: a key pressed in between would go to a form that is about to be replaced.
  const touch = () => setTouched(true);
  return (
    <div className="space-y-4">
      {late && touched && <Notice tone="warn" title="Someone else changed this while you were editing" actions={<Button small onClick={() => { setOld(value); setTouched(false); }}>Load the new version</Button>}>Your text is still here. Load the new version, then make your change again, so nothing of theirs is lost.</Notice>}
      {/* Not in the capture phase: that draws the form again before the field has stored the key, and the key is lost. */}
      <div key={shown.version} onInput={touch} onClickCapture={(e) => { if ((e.target as HTMLElement).closest('button')) touch(); }}>{children(shown, () => setTouched(false))}</div>
    </div>
  );
}
