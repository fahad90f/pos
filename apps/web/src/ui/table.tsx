import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { count } from '../lib/format.ts';
import { Button, Empty, cx } from './kit.tsx';

export interface Col<T> { key: string; label: ReactNode; num?: boolean; cell: (row: T) => ReactNode; sort?: string; foot?: ReactNode; className?: string }
export function Table<T>({ cols, rows, id, onOpen, empty, caption, sort, onSort, label }: { cols: Col<T>[]; rows: T[]; id: (r: T) => string; onOpen?: ((r: T) => void) | undefined; empty: ReactNode; caption: string; sort?: { by: string; dir: 'asc' | 'desc' }; onSort?: (by: string, dir: 'asc' | 'desc') => void; label?: (r: T) => string }) {
  if (!rows.length) return typeof empty === 'string' ? <Empty title={empty} /> : <>{empty}</>;
  return (
    <div className="overflow-x-auto">
      <table className="grid-table">
        <caption className="sr-only">{caption}</caption>
        <thead><tr>{cols.map((c) => { const on = !!c.sort && sort?.by === c.sort; return <th key={c.key} scope="col" className={cx(c.num && 'num')} aria-sort={on ? (sort!.dir === 'asc' ? 'ascending' : 'descending') : undefined}>{c.sort && onSort ? <button type="button" className={cx('inline-flex min-h-8 items-center gap-1 font-medium hover:text-ink', c.num && 'flex-row-reverse')} onClick={() => onSort(c.sort!, on && sort!.dir === 'asc' ? 'desc' : 'asc')}>{c.label}{on && (sort!.dir === 'asc' ? <ArrowUp size={14} aria-hidden /> : <ArrowDown size={14} aria-hidden />)}</button> : c.label}</th>; })}</tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={id(r)} className={cx(onOpen && 'go')} onClick={onOpen ? (e) => { if (!(e.target as HTMLElement).closest('a,button,input,select,label')) onOpen(r); } : undefined}>
              {cols.map((c, i) => <td key={c.key} className={cx(c.num && 'num whitespace-nowrap', c.className)}>{onOpen && i === 0 ? <button type="button" className="linkish text-left" aria-label={label?.(r)} onClick={() => onOpen(r)}>{c.cell(r)}</button> : c.cell(r)}</td>)}
            </tr>
          ))}
        </tbody>
        {cols.some((c) => c.foot !== undefined) && <tfoot><tr>{cols.map((c) => <td key={c.key} className={cx(c.num && 'num whitespace-nowrap')}>{c.foot}</td>)}</tr></tfoot>}
      </table>
    </div>
  );
}
export function Pager({ page, pageSize, total, onPage, noun = 'rows' }: { page: number; pageSize: number; total: number; onPage: (p: number) => void; noun?: string }) {
  const last = Math.max(1, Math.ceil(total / pageSize)); if (total <= pageSize && page === 1) return <p className="px-3 py-2.5 text-soft tab-nums">{count(total)} {noun}</p>;
  return (
    <nav aria-label="Pages" className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5">
      <span className="text-soft tab-nums">{count(Math.min(total, (page - 1) * pageSize + 1))} to {count(Math.min(total, page * pageSize))} of {count(total)} {noun}</span>
      <span className="flex items-center gap-1"><Button small look="quiet" aria-label="Previous page" disabled={page <= 1} icon={<ChevronLeft size={20} aria-hidden />} onClick={() => onPage(page - 1)} /><span className="tab-nums">Page {count(page)} of {count(last)}</span><Button small look="quiet" aria-label="Next page" disabled={page >= last} icon={<ChevronRight size={20} aria-hidden />} onClick={() => onPage(page + 1)} /></span>
    </nav>
  );
}
