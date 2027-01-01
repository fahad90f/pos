import { ArrowDown, ArrowUp, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { count } from '../lib/format.ts';
import { Button, Empty, cx } from './kit.tsx';

export interface Col<T> { key: string; label: ReactNode; num?: boolean; cell: (row: T) => ReactNode; sort?: string; foot?: ReactNode; className?: string }
/** A box that scrolls sideways when its table is wider than the screen. It takes keyboard focus only while there is something to scroll to. */
export function Scroll({ label, children }: { label: string; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null); const [more, setMore] = useState(false);
  useEffect(() => { const el = box.current!; const look = () => setMore(el.scrollWidth > el.clientWidth + 1); const o = new ResizeObserver(look); o.observe(el); if (el.firstElementChild) o.observe(el.firstElementChild); look(); return () => o.disconnect(); }, []);
  return <div ref={box} className="overflow-x-auto" {...(more && { tabIndex: 0, role: 'region', 'aria-label': `${label}, scrolls sideways` })}>{children}</div>;
}
export function Table<T>({ cols, rows, id, onOpen, empty, caption, sort, onSort, label, detail, tint }: { cols: Col<T>[]; rows: T[]; id: (r: T) => string; onOpen?: ((r: T) => void) | undefined; empty: ReactNode; caption: string; sort?: { by: string; dir: 'asc' | 'desc' }; onSort?: (by: string, dir: 'asc' | 'desc') => void; label?: (r: T) => string; /** Shown under a row when it is opened with the arrow. */ detail?: (r: T) => ReactNode; /** Background of a row. */ tint?: (r: T) => string }) {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set()); const flip = (k: string) => setOpen((o) => { const n = new Set(o); if (!n.delete(k)) n.add(k); return n; });
  if (!rows.length) return typeof empty === 'string' ? <Empty title={empty} /> : <>{empty}</>;
  return (
    <Scroll label={caption}>
      <table className="grid-table">
        <caption className="sr-only">{caption}</caption>
        <thead><tr>{detail && <th scope="col" className="w-10"><span className="sr-only">Open</span></th>}{cols.map((c) => { const on = !!c.sort && sort?.by === c.sort; return <th key={c.key} scope="col" className={cx(c.num && 'num')} aria-sort={on ? (sort!.dir === 'asc' ? 'ascending' : 'descending') : undefined}>{c.sort && onSort ? <button type="button" className={cx('inline-flex min-h-8 items-center gap-1 font-medium hover:text-ink', c.num && 'flex-row-reverse')} onClick={() => onSort(c.sort!, on && sort!.dir === 'asc' ? 'desc' : 'asc')}>{c.label}{on && (sort!.dir === 'asc' ? <ArrowUp size={14} aria-hidden /> : <ArrowDown size={14} aria-hidden />)}</button> : c.label}</th>; })}</tr></thead>
        <tbody>
          {rows.map((r) => (
            <Fragment key={id(r)}><tr className={cx(onOpen && 'go', tint && 'tinted')} style={tint ? { background: tint(r) } : undefined} onClick={onOpen ? (e) => { if (!(e.target as HTMLElement).closest('a,button,input,select,label')) onOpen(r); } : undefined}>
              {detail && <td className="py-0! pr-0!"><button type="button" aria-expanded={open.has(id(r))} aria-label={`Show items of ${label?.(r) ?? 'this row'}`} className="grid size-10 place-items-center rounded hover:bg-page" onClick={() => flip(id(r))}>{open.has(id(r)) ? <ChevronDown size={18} aria-hidden /> : <ChevronRight size={18} aria-hidden />}</button></td>}
              {cols.map((c, i) => <td key={c.key} className={cx(c.num && 'num whitespace-nowrap', c.className)}>{onOpen && i === 0 ? <button type="button" className="linkish text-left" onClick={() => onOpen(r)}>{c.cell(r)}</button> : c.cell(r)}</td>)}
            </tr>{detail && open.has(id(r)) && <tr><td colSpan={cols.length + 1} className="bg-[#f7f9f8] p-0!">{detail(r)}</td></tr>}</Fragment>
          ))}
        </tbody>
        {cols.some((c) => c.foot !== undefined) && <tfoot><tr>{detail && <td />}{cols.map((c) => <td key={c.key} className={cx(c.num && 'num whitespace-nowrap')}>{c.foot}</td>)}</tr></tfoot>}
      </table>
    </Scroll>
  );
}
export function Pager({ page, pageSize, total, onPage, noun = 'rows' }: { page: number; pageSize: number; total: number; onPage: (p: number) => void; noun?: string }) {
  const last = Math.max(1, Math.ceil(total / pageSize)); if (total <= pageSize && page === 1) return <p className="px-3 py-2.5 text-soft tab-nums">{count(total)} {total === 1 ? noun.replace(/ies$/, 'y').replace(/s$/, '') : noun}</p>;
  return (
    <nav aria-label="Pages" className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5">
      <span className="text-soft tab-nums">{count(Math.min(total, (page - 1) * pageSize + 1))} to {count(Math.min(total, page * pageSize))} of {count(total)} {noun}</span>
      <span className="flex items-center gap-1"><Button small look="quiet" aria-label="Previous page" disabled={page <= 1} icon={<ChevronLeft size={20} aria-hidden />} onClick={() => onPage(page - 1)} /><span className="tab-nums">Page {count(page)} of {count(last)}</span><Button small look="quiet" aria-label="Next page" disabled={page >= last} icon={<ChevronRight size={20} aria-hidden />} onClick={() => onPage(page + 1)} /></span>
    </nav>
  );
}
