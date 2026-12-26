import { useId, useState } from 'react';
import { cx } from '../ui/kit.tsx';
import { Button } from '../ui/kit.tsx';

export interface Bar { key: string; label: string; value: number; text: string; extra?: string }
const nice = (max: number) => { const p = 10 ** Math.floor(Math.log10(max || 1)); return [1, 2, 2.5, 5, 10].map((m) => m * p).find((x) => x >= max) ?? max; };
/** Columns over time: one series, one axis, the value on hover or focus, and the same numbers as a table. */
export function Columns({ title, bars, axis, onPick }: { title: string; bars: Bar[]; axis: (v: number) => string; onPick?: (b: Bar) => void }) {
  const [at, setAt] = useState<number | null>(null); const [table, setTable] = useState(false); const id = useId();
  const W = 900; const H = 230; const left = 64; const bottom = 26; const top = 12; const hi = nice(Math.max(1, ...bars.map((b) => b.value))); const low = Math.min(0, ...bars.map((b) => b.value)); const lo = low < 0 ? -nice(-low) : 0; const y = (v: number) => top + ((hi - v) / (hi - lo)) * (H - top - bottom); const step = (W - left) / Math.max(1, bars.length); const w = Math.min(24, step * 0.62); const every = Math.ceil(bars.length / 14);
  const column = (v: number, x: number) => { const a = y(Math.max(0, v)); const b = y(Math.min(0, v)); const r = Math.min(4, (b - a) / 2, w / 2); if (b - a < 0.5) return ''; return v >= 0 ? `M${x},${b}V${a + r}Q${x},${a} ${x + r},${a}H${x + w - r}Q${x + w},${a} ${x + w},${a + r}V${b}Z` : `M${x},${a}V${b - r}Q${x},${b} ${x + r},${b}H${x + w - r}Q${x + w},${b} ${x + w},${b - r}V${a}Z`; };
  const b = at === null ? null : bars[at]; const flat = bars.every((x) => !x.value);
  return (
    <section className="panel p-4" aria-labelledby={id}>
      <div className="mb-2 flex items-center justify-between gap-3"><h2 id={id}>{title}</h2><Button small look="quiet" aria-pressed={table} onClick={() => setTable(!table)}>{table ? 'Show chart' : 'Show table'}</Button></div>
      {table ? <div className="max-h-64 overflow-y-auto"><table className="grid-table"><thead><tr><th>Day</th><th className="num">{title}</th><th /></tr></thead><tbody>{bars.map((x) => <tr key={x.key}><td>{x.label}</td><td className="num">{x.text}</td><td>{x.extra}</td></tr>)}</tbody></table></div> : (
        <div className="relative" onPointerLeave={() => setAt(null)}>
          <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" role="group" aria-label={title}>
            {(flat ? [0] : [hi, (hi + lo) / 2, lo]).map((v) => <g key={v}><line x1={left} x2={W} y1={y(v)} y2={y(v)} stroke={v === 0 ? '#a9b6b2' : '#e4eae8'} /><text x={left - 8} y={y(v) + 4} textAnchor="end" fontSize="13" fill="#55635f">{axis(v)}</text></g>)}
            {bars.map((x, i) => { const cx0 = left + step * i; return (
              <g key={x.key} tabIndex={0} role={onPick ? 'button' : 'img'} aria-label={`${x.label}: ${x.text}. ${x.extra ?? ''}`} className={cx('outline-none', onPick && 'cursor-pointer')} onPointerEnter={() => setAt(i)} onFocus={() => setAt(i)} onBlur={() => setAt(null)} onClick={() => onPick?.(x)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick?.(x); } }}>
                <rect x={cx0} y={0} width={step} height={H - bottom} fill={at === i ? '#eef3f1' : 'transparent'} rx="4" /><path d={column(x.value, cx0 + (step - w) / 2)} fill="#257de0" />
                {i % every === 0 && <text x={cx0 + step / 2} y={H - 8} textAnchor="middle" fontSize="13" fill="#55635f">{x.label}</text>}
              </g>); })}
            {flat && <text x={(left + W) / 2} y={H / 2} textAnchor="middle" fontSize="15" fill="#55635f">Nothing in this period</text>}
          </svg>
          {b && <div role="tooltip" className="pointer-events-none absolute top-0 z-10 rounded-md bg-ink px-2.5 py-1.5 text-white shadow-lg" style={{ left: `${((left + step * (at! + 0.5)) / W) * 100}%`, transform: `translateX(${at! > bars.length * 0.7 ? '-100%' : at! < bars.length * 0.3 ? '0' : '-50%'})` }}><div className="text-[0.86rem] text-[#cfdad7]">{b.label}</div><div className="font-semibold whitespace-nowrap tab-nums">{b.text}</div>{b.extra && <div className="text-[0.86rem] whitespace-nowrap">{b.extra}</div>}</div>}
        </div>
      )}
    </section>
  );
}
