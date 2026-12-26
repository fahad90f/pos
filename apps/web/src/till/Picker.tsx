import type { PickerState, VariantBrief } from '@pos/contracts';
import { Search } from 'lucide-react';
import { useRef, useState } from 'react';
import { count, money, plural, qty } from '../lib/format.ts';
import { useDebounced, useGet } from '../lib/query.ts';
import { Badge, Button, Dialog, Empty, Loaded, Swatch, cx } from '../ui/kit.tsx';
import { qs } from '../lib/api.ts';

/** Narrows a family of any size to one item without listing all of it. */
export function VariantPicker({ productId, name, start = '', onPick, onClose }: { productId: string; name: string; start?: string; onPick: (v: VariantBrief, box?: boolean) => void; onClose: () => void }) {
  const [sel, setSel] = useState<[string, string][]>([]); const [text, setText] = useState(start); const q = useDebounced(text); const body = useRef<HTMLDivElement>(null);
  const state = useGet<PickerState>(`/products/${productId}/options${qs({ sel: sel.map((x) => x.join(':')).join(','), q, limit: 24 })}`, ['variants', 'balances', 'products']);
  const toggle = (a: string, v: string) => setSel((s) => (s.some((x) => x[0] === a && x[1] === v) ? s.filter((x) => x[0] !== a) : [...s.filter((x) => x[0] !== a), [a, v]]));
  const keys = (e: React.KeyboardEvent) => {
    const typing = (e.target as HTMLElement).tagName === 'INPUT' && text !== '';
    if (e.key === 'Backspace' && !typing && sel.length) { e.preventDefault(); setSel((s) => s.slice(0, -1)); return; }
    if (!['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight'].includes(e.key) || (typing && e.key.match(/Left|Right/))) return;
    const all = [...body.current!.querySelectorAll<HTMLElement>('[data-nav]:not(:disabled)')]; const here = document.activeElement as HTMLElement; const at = all.indexOf(here); e.preventDefault();
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') return all[Math.max(0, Math.min(all.length - 1, at + (e.key === 'ArrowRight' ? 1 : -1)))]?.focus();
    // Up and down move to the nearest choice on the next or previous row.
    const r = here.getBoundingClientRect(); const down = e.key === 'ArrowDown'; const rows = all.map((el) => ({ el, b: el.getBoundingClientRect() })).filter(({ b }) => (at < 0 ? true : down ? b.top > r.top + 4 : b.top < r.top - 4)); if (!rows.length) return;
    const y = down ? Math.min(...rows.map((x) => x.b.top)) : Math.max(...rows.map((x) => x.b.top)); rows.filter((x) => Math.abs(x.b.top - y) < 4).sort((a, b) => Math.abs(a.b.left - r.left) - Math.abs(b.b.left - r.left))[0]?.el.focus();
  };
  return (
    <Dialog title={name} onClose={onClose} wide footer={sel.length > 0 ? <Button className="mr-auto" onClick={() => setSel([])}>Clear choices</Button> : undefined}>
      <div ref={body} onKeyDown={keys}>
        <div className="relative mb-4"><Search size={18} aria-hidden className="pointer-events-none absolute top-3 left-3 text-soft" /><input data-autofocus data-nav className="input pl-10!" aria-label="Filter by color, size or code" placeholder="Type to narrow, such as navy xl" value={text} onChange={(e) => setText(e.target.value)} /></div>
        <Loaded q={state}>{(d) => { const one = d.matches === 1 ? d.variants[0]! : null; return (
          <div>
            <div className="space-y-4">
              {d.options.map((o) => { const chosen = sel.find((x) => x[0] === o.attributeId)?.[1]; const long = o.values.length > 24; const some = o.values.filter((v) => v.count > 0 || v.id === chosen || !long); const list = long ? [...some.filter((v) => v.inStock > 0), ...some.filter((v) => !v.inStock)] : some; return ( // In a long list, what can be sold comes first.
                <fieldset key={o.attributeId}><legend className="mb-1.5 font-medium">{o.label}</legend>
                  <div className="flex max-h-44 flex-wrap gap-2 overflow-y-auto p-0.5">
                    {list.map((v) => { const none = v.count === 0; const out = !none && v.inStock === 0; const on = chosen === v.id; return (
                      <button key={v.id} type="button" data-nav aria-pressed={on} disabled={none && !on} onClick={() => toggle(o.attributeId, v.id)} className={cx('flex min-h-11 items-center gap-2 rounded-lg border px-3 text-left', on ? 'border-accent bg-accent text-white' : none ? 'border-dashed border-line text-soft' : 'border-[#a9b6b2] bg-paper hover:bg-accent-wash')}>
                        <Swatch color={v.swatch} /><span className="font-medium">{v.label}</span><span className={cx('text-[0.86rem]', on ? 'text-white' : out ? 'text-bad' : 'text-soft')}>{none ? 'not made' : out ? 'sold out' : count(v.inStock)}</span>
                      </button>); })}
                  </div>
                </fieldset>); })}
            </div>
            <div className="mt-5 border-t border-line pt-4" aria-live="polite">
              {one ? (
                <div className="flex flex-wrap items-center gap-4 rounded-lg bg-page p-4"><div className="min-w-0 flex-1"><div className="font-semibold">{one.optionText || one.productName}</div><div className="code text-soft">{one.sku}</div><StockText v={one} /></div><div className="text-xl font-semibold tab-nums">{money(one.priceMinor)}</div><Button look="main" data-nav className="min-h-14 px-8 text-lg" disabled={one.available <= 0} onClick={() => onPick(one)}>{one.available <= 0 ? 'Sold out' : 'Add to cart'}</Button>{one.boxQty && one.available > 0 && <Button data-nav className="min-h-14" disabled={one.available < one.boxQty} onClick={() => onPick(one, true)}>Box of {qty(one.boxQty, one.scale)}</Button>}</div>
              ) : d.matches === 0 ? <Empty title="This combination is not made">Remove a choice to see what is available.</Empty> : (
                <><p className="mb-2 text-soft">{plural(d.matches, 'item')} left{d.matches > d.variants.length ? `. Showing ${d.variants.length}; choose more options to narrow it down.` : '.'} The number on each option is how many of its items are in stock.</p>
                  <ul className="divide-y divide-[#e8edeb] rounded-lg border border-line">{d.variants.map((v) => <li key={v.id} className="flex items-center gap-3 px-3 py-1.5"><div className="min-w-0 flex-1"><div className="font-medium">{v.optionText}</div><div className="flex flex-wrap items-baseline gap-x-3"><span className="code text-soft">{v.sku}</span><StockText v={v} /></div></div><span className="tab-nums">{money(v.priceMinor)}</span><Button data-nav small className="min-h-11" disabled={v.available <= 0} aria-label={`Add ${v.optionText}`} onClick={() => onPick(v)}>Add</Button>{v.boxQty && <Button data-nav small className="min-h-11" disabled={v.available < v.boxQty} aria-label={`Add a box of ${v.optionText}`} onClick={() => onPick(v, true)}>Box ({qty(v.boxQty, v.scale)})</Button>}</li>)}</ul></>
              )}
            </div>
          </div>); }}</Loaded>
      </div>
    </Dialog>
  );
}
export const StockText = ({ v }: { v: Pick<VariantBrief, 'available' | 'scale' | 'active' | 'unit' | 'boxQty'> }) => !v.active ? <Badge tone="warn">Not for sale</Badge> : v.available <= 0 ? <span className="font-medium text-bad">Sold out here</span> : <span className="text-soft tab-nums">{qty(v.available, v.scale)}{v.unit === 'piece' ? '' : ` ${v.unit}`} in stock{v.boxQty ? `, ${plural(Math.floor(v.available / v.boxQty), 'box', 'boxes')}` : ''}</span>;
