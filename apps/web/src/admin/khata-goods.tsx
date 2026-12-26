import type { AdminVariantRow, CustomerBrief, KhataLine, Quote } from '@pos/contracts';
import { useQuery } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { ApiError, api, newKey } from '../lib/api.ts';
import { cash, money, qty } from '../lib/format.ts';
import { useAction, useDebounced, useGet, useOnce } from '../lib/query.ts';
import { DecimalInput, Field } from '../ui/fields.tsx';
import { owesText, type GoodsNow } from '../ui/khata.tsx';
import { Button, Dialog, Empty, ErrorNote, Loaded, Notice, Segments, cx, toast } from '../ui/kit.tsx';
import { ItemSearch, useHome } from './common.tsx';

/** One item on the list. `n` counts pieces, or boxes when `box` is set. */
interface Line { id: string; v: AdminVariantRow; n: number | null; box: boolean }
const pieces = (l: Line) => (l.n ?? 0) * (l.box ? l.v.boxQty! : 1);

/** Goods given on khata from the back office. It is a normal sale: stock goes down at once and the khata goes up. */
export function GoodsDialog({ customer, edit, onClose }: { customer: CustomerBrief; /** The entry whose goods were wrong. */ edit?: KhataLine | undefined; onClose: () => void }) {
  const q = useGet<GoodsNow>(edit ? `/khata/entries/${edit.id}/goods` : null, [], { keep: false });
  if (edit && !q.data) return <Dialog title={`Edit ${edit.number}`} onClose={onClose}><Loaded q={q}>{() => null}</Loaded></Dialog>;
  return <GoodsForm customer={customer} old={edit ? q.data! : null} onClose={onClose} />;
}
function GoodsForm({ customer: now, old: loaded, onClose }: { customer: CustomerBrief; old: GoodsNow | null; onClose: () => void }) {
  // Both stay as they were when this opened: the khata behind it changes as soon as the goods are saved.
  const [old] = useState(loaded); const [c] = useState(now); const home = useHome(); const place = old?.locationId ?? home; const [lines, setLines] = useState<Line[]>(() => old?.lines.map((l) => ({ id: newKey(), v: l.item, n: l.box ? l.qty / l.item.boxQty! : l.qty, box: l.box })) ?? []); const [note, setNote] = useState(old?.note ?? '');
  /** In stock once the wrong goods are back. */
  const stockOf = (v: AdminVariantRow) => v.stock + (old?.lines.reduce((a, l) => a + (l.item.id === v.id ? l.qty : 0), 0) ?? 0); const [done, setDone] = useState<{ id: string; number: string; totalMinor: number; balanceMinor: number } | null>(null); const act = useAction(); const once = useOnce();
  const set = (id: string, p: Partial<Line>) => setLines((all) => all.map((l) => (l.id === id ? { ...l, ...p } : l)));
  const add = (v: AdminVariantRow) => {
    if (v.tracking === 'SERIAL') { toast('This item has serial numbers. Sell it at the till, where they are recorded.', 'warn'); return; }
    setLines((all) => { const same = all.find((l) => l.v.id === v.id); const one = same?.box ? 1 : 10 ** v.scale; return same ? all.map((l) => (l === same ? { ...l, v, n: (l.n ?? 0) + one } : l)) : [...all, { id: newKey(), v, n: one, box: false }]; });
  };
  const body = useMemo(() => JSON.stringify({ lines: lines.filter((l) => pieces(l) > 0).map((l) => ({ lineId: l.id, variantId: l.v.id, qty: pieces(l), box: l.box })), note: note.trim(), locationId: place, replaces: old?.entryId ?? null }), [lines, note, place, old]); const asked = useDebounced(body, 200); const ready = lines.length > 0 && lines.every((l) => pieces(l) > 0);
  const quote = useQuery<Quote>({ queryKey: ['khata-goods', c.id, asked], enabled: ready && asked === body, placeholderData: (p) => p, staleTime: 0, gcTime: 0, retry: false, meta: { topics: ['variants', 'balances', 'promotions', 'settings', 'products', 'customers'] }, queryFn: ({ signal }) => api.post<Quote>(`/khata/${c.id}/goods/quote`, JSON.parse(asked), { signal }) });
  const q = ready ? quote.data : undefined; const current = !!q && asked === body && !quote.isPlaceholderData && !quote.isError; const by = new Map(q?.lines.map((l) => [l.lineId, l])); const short = new Map(q?.shortages.map((s) => [s.variantId, s.available])); const total = q?.totals.totalMinor ?? 0; const before = c.balanceMinor - (old?.totalMinor ?? 0); const after = before + total;
  // Without a definite answer the very same request is sent again, so the goods can never go on the khata twice.
  const [sent, setSent] = useState<object | null>(null);
  const save = () => act.run(async () => {
    const what = sent ?? { ...(JSON.parse(body) as object), fingerprint: q!.fingerprint, totalMinor: total };
    try { const r = await once((key) => api.post<{ sale: { id: string; number: string; totalMinor: number }; khata: { customer: CustomerBrief } }>(`/khata/${c.id}/goods`, what, { key })); setDone({ ...r.sale, balanceMinor: r.khata.customer.balanceMinor }); }
    catch (e) { const unsure = !(e instanceof ApiError) || e.status === 0 || e.status >= 500; setSent(unsure ? what : null); if (!unsure) await quote.refetch(); throw e; }
  });
  if (done) return (
    <Dialog title={old ? 'Khata updated' : 'On the khata'} onClose={onClose}><div className="space-y-4" data-testid="goods-done"><p className="font-medium text-ok">{old ? `The goods are now ${cash(done.totalMinor)}. Stock is corrected.` : `${cash(done.totalMinor)} of goods given to ${c.name}. Stock is updated.`}</p><div className="rounded-lg bg-page p-4"><div className="text-soft">{done.balanceMinor < 0 ? 'Still in advance' : 'Owes now'}</div><div className="text-3xl font-semibold tab-nums">{cash(Math.abs(done.balanceMinor))}</div></div>
      <div className="flex gap-2"><Button look="main" data-autofocus onClick={onClose}>Done</Button><Link className="btn" to={`/admin/sales/${done.id}`}>Open receipt {done.number}</Link></div></div></Dialog>
  );
  return (
    <Dialog title={old ? `Edit the goods of ${old.number}` : `Add products to khata ${c.khataNo > 1 ? `${c.khataNo} of ` : 'of '}${c.name}`} wide onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button look="main" busy={act.busy} disabled={!sent && (!current || !total || short.size > 0)} onClick={() => void save()}>{sent ? 'Check again' : old ? 'Save the change' : total ? `Put ${cash(total)} on khata` : 'Put on khata'}</Button></>}>
      <fieldset disabled={!!sent} className="min-w-0 space-y-4">
        {old && <Notice>Change what was wrong and save. These goods were <span className="tab-nums">{cash(old.totalMinor)}</span>. Prices are worked out again at today’s price{old.paidMinor > 0 && <>, and the {cash(old.paidMinor)} paid at once stays on the khata as money received</>}.</Notice>}
        <ItemSearch label={old ? 'Add another product, color or code' : 'Find a product, color or code'} locationId={place} autoFocus stock onPick={add} />
        {!lines.length ? <Empty title={old ? 'No goods left' : 'Nothing added yet'}>{old ? 'Find the right product above. To take everything off the khata, close this and choose Delete.' : `Find what ${c.name} is taking. Stock goes down as soon as you save.`}</Empty> : <ul className="divide-y divide-[#e8edeb] border-y border-line" aria-label="Goods">{lines.map((l) => { const at = by.get(l.id); const left = short.get(l.v.id); return (
          <li key={l.id} className="flex flex-wrap items-end gap-x-4 gap-y-2 py-3">
            <div className="min-w-52 flex-1"><div className="font-medium">{l.v.productName}</div><div className="text-soft">{l.v.optionText} <span className="code">{l.v.sku}</span></div><div className={cx(left === undefined && stockOf(l.v) > 0 ? 'text-soft' : 'font-medium text-bad')}>{left !== undefined ? `Only ${qty(left, l.v.scale)} in stock` : `${qty(stockOf(l.v), l.v.scale)} in stock`}</div></div>
            {!!l.v.boxQty && <Segments label={`Count ${l.v.sku} by`} value={l.box ? 'box' : 'piece'} onChange={(k) => set(l.id, { box: k === 'box', n: k === 'box' ? 1 : pieces(l) || null })} options={[['piece', 'Pieces'], ['box', `Boxes of ${qty(l.v.boxQty, l.v.scale)}`]]} />}
            <DecimalInput aria-label={`${l.box ? 'Boxes' : 'Quantity'} of ${l.v.sku}`} className="w-24!" value={l.n} scale={l.box ? 0 : l.v.scale} onChange={(n) => set(l.id, { n })} />
            <div className="w-28 text-right tab-nums"><div className="text-soft">{money(at?.unitPriceMinor ?? l.v.priceMinor)} each</div><div className="font-semibold">{at ? money(at.totalMinor) : '–'}</div></div>
            <Button small look="quiet" aria-label={`Remove ${l.v.sku}`} icon={<X size={18} aria-hidden />} onClick={() => setLines(lines.filter((x) => x.id !== l.id))} />
          </li>); })}</ul>}
        {lines.length > 0 && <><Field label="Note (optional)" hint="Printed on the receipt.">{(p) => <input {...p} className="input" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
          <dl className="space-y-1"><div className="flex justify-between"><dt>{c.name} {old ? 'without these goods' : 'now'}</dt><dd className="tab-nums">{owesText(before)}</dd></div><div className="flex justify-between"><dt>These goods</dt><dd className="tab-nums" data-testid="goods-total">{cash(total)}</dd></div><div className="flex items-baseline justify-between"><dt className="text-lg font-medium">{after < 0 ? 'Still in advance' : 'Will owe'}</dt><dd className="text-2xl font-semibold tab-nums" data-testid="goods-after">{cash(Math.abs(after))}</dd></div></dl>
          {after > c.limitMinor && total > 0 && <Notice tone="warn">This goes above the limit of {cash(c.limitMinor)}. You can still allow it.</Notice>}</>}
        <ErrorNote error={act.error ?? (quote.isError && !sent ? quote.error : null)} />
      </fieldset>
    </Dialog>
  );
}
