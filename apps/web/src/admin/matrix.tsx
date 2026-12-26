import { useState } from 'react';
import { useNavigate } from 'react-router';
import { qs } from '../lib/api.ts';
import { count, priceRange } from '../lib/format.ts';
import { useGet } from '../lib/query.ts';
import { Button, Loaded, Swatch, cx } from '../ui/kit.tsx';
import { Select } from './common.tsx';
import type { ProductView } from './product.tsx';

interface Cell { ids: string[]; min: number; max: number; stock: number; active: number }
/** Two options against each other. A combination that was never made, one that is archived and one that is sold out look and read differently. */
export function Matrix({ p, loc, onList }: { p: ProductView; loc: string; onList: (pick?: Record<string, string>) => void }) {
  const nav = useNavigate(); const [row, setRow] = useState(p.attributes[0]!.id); const [col, setCol] = useState(p.attributes[1]!.id); const [fixed, setFixed] = useState<Record<string, string>>({}); const attr = (id: string) => p.attributes.find((a) => a.id === id)!; const rest = p.attributes.filter((a) => a.id !== row && a.id !== col); const on = Object.fromEntries(rest.flatMap((a) => (fixed[a.id] ? [[a.id, fixed[a.id]!]] : [])));
  const q = useGet<{ cells: Record<string, Cell> }>(`/products/${p.id}/matrix${qs({ row, col, fixed: Object.entries(on).map(([k, v]) => `${k}:${v}`).join(','), locationId: loc })}`, ['variants', 'balances', 'products']); const names = p.attributes.map((a) => [a.id, a.label] as [string, string]);
  const swap = (which: 'row' | 'col', v: string) => { if (which === 'row') { if (v === col) setCol(row); setRow(v); } else { if (v === row) setRow(col); setCol(v); } };
  return (
    <section className="panel overflow-hidden">
      <div className="flex flex-wrap items-end gap-3 border-b border-line px-3 py-3"><Select label="Down" value={row} onChange={(v) => swap('row', v)} options={names} /><Select label="Across" value={col} onChange={(v) => swap('col', v)} options={names} />{rest.map((a) => <Select key={a.id} label={a.label} any="All" value={fixed[a.id] ?? ''} onChange={(v) => setFixed({ ...fixed, [a.id]: v })} options={a.values.map((v) => [v.id, v.label])} />)}<Button className="ml-auto" onClick={() => onList()}>Back to the list</Button></div>
      <Loaded q={q}>{(d) => <div className="max-h-[64vh] overflow-auto"><table className="border-separate border-spacing-0"><caption className="sr-only">{attr(row).label} by {attr(col).label}</caption><thead><tr><th scope="col" className="sticky top-0 left-0 z-[2] min-w-36 border-r border-b border-line bg-[#f7f9f8] px-3 py-2 text-left text-[0.86rem] font-medium text-soft">{attr(row).label}</th>{attr(col).values.map((v) => <th key={v.id} scope="col" className="sticky top-0 z-[1] min-w-28 border-r border-b border-line bg-[#f7f9f8] px-2 py-2 font-medium"><span className="inline-flex items-center gap-1.5"><Swatch color={v.swatch} />{v.label}</span></th>)}</tr></thead>
        <tbody>{attr(row).values.map((r) => <tr key={r.id}><th scope="row" className="sticky left-0 z-[1] border-r border-b border-line bg-[#f7f9f8] px-3 py-1 text-left font-medium"><span className="inline-flex items-center gap-1.5"><Swatch color={r.swatch} />{r.label}</span></th>{attr(col).values.map((c) => { const x = d.cells[`${r.id}|${c.id}`]; if (!x) return <td key={c.id} className="border-r border-b border-line bg-[repeating-linear-gradient(45deg,#f3f5f4_0_6px,#fff_6px_12px)] px-2 text-center text-[0.86rem] text-soft">Not made</td>; const off = !x.active; const out = x.stock <= 0; return (
          <td key={c.id} className="border-r border-b border-line p-0"><button type="button" className={cx('flex min-h-14 w-full flex-col items-center justify-center px-2 py-1 leading-tight tab-nums hover:bg-accent-wash focus-visible:outline-offset-[-3px]', off && 'bg-[#eceff0] text-soft')} onClick={() => { if (x.ids.length === 1) void nav(`/admin/items/${x.ids[0]}`); else onList({ ...on, [row]: r.id, [col]: c.id }); }}><span className={cx('font-semibold', !off && out && 'text-bad')}>{off ? 'Archived' : out ? 'Sold out' : count(x.stock)}</span><span className="text-[0.86rem] text-soft">{priceRange(x.min, x.max)}</span>{x.ids.length > 1 && <span className="text-[0.82rem] text-soft">{count(x.ids.length)} items</span>}</button></td>); })}</tr>)}</tbody></table></div>}</Loaded>
      <p className="border-t border-line px-3 py-2 text-[0.9rem] text-soft">The number is sellable units. Choose a cell to open its item, or the list of items behind it.</p>
    </section>
  );
}
