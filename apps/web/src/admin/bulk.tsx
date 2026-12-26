import { useState } from 'react';
import { api } from '../lib/api.ts';
import { decimals, plural } from '../lib/format.ts';
import { refreshTopics, useAction, useOnce } from '../lib/query.ts';
import { useMe } from '../lib/session.tsx';
import { DecimalInput, Field, MoneyInput, PercentInput } from '../ui/fields.tsx';
import { Button, Dialog, ErrorNote, toast } from '../ui/kit.tsx';
import { PreviewBody, type BulkPreview } from './grid.tsx';

export type Target = { ids: string[] } | { selectionId: string };
type What = 'price' | 'cost' | 'list' | 'reorder' | 'target' | 'active';
const WHAT: [What, string][] = [['price', 'Price'], ['cost', 'Cost'], ['list', 'Price in another list'], ['reorder', 'Reorder level'], ['target', 'Target stock'], ['active', 'On sale or not']];

/** Change many items at once: choose the change, see before and after, then save everything together. */
export function BulkDialog({ target, count, loc, onClose, onDone, start = 'price' }: { target: Target; count: number; loc: string; onClose: () => void; onDone: () => void; start?: What }) {
  const lists = useMe().config.priceLists; const act = useAction(); const once = useOnce(); const [what, setWhat] = useState<What>(start); const [how, setHow] = useState('SET'); const [sign, setSign] = useState<1 | -1>(1); const [n, setN] = useState<number | null>(null); const [list, setList] = useState(lists[0]?.id ?? ''); const [on, setOn] = useState(false); const [p, setP] = useState<BulkPreview | null>(null);
  const pct = how === 'PERCENT' || how === 'PERCENT_OF_PRICE'; const value = (n ?? 0) * (how === 'PERCENT' || how === 'ADD' ? sign : 1); const needs = !(how === 'INHERIT' || how === 'CLEAR' || what === 'active'); const ready = (!needs || n !== null) && (what !== 'list' || !!list);
  const change = () => (what === 'price' ? { price: { type: how, value } } : what === 'cost' ? { cost: { type: how, value } } : what === 'list' ? { list: { listId: list, type: how, value } } : what === 'reorder' ? { reorderLevel: n } : what === 'target' ? { targetLevel: n } : { active: on });
  const hows: [string, string][] = what === 'price' ? [['SET', 'Set to one amount'], ['PERCENT', 'Raise or lower by percent'], ['ADD', 'Raise or lower by an amount'], ['INHERIT', 'Follow the product price again']] : what === 'cost' ? [['SET', 'Set to one amount'], ['PERCENT', 'Raise or lower by percent'], ['ADD', 'Raise or lower by an amount']] : what === 'list' ? [['SET', 'Set to one amount'], ['PERCENT_OF_PRICE', 'A percent of the normal price'], ['CLEAR', 'Remove the price from this list']] : [];
  const save = () => act.run(async () => { const r = await once((key) => api.post<{ changed: number }>('/prices/commit', { previewId: p!.previewId }, { key })); toast(`${plural(r.changed, 'item')} changed.`); await refreshTopics(['variants', 'products', 'balances']); onDone(); });
  return (
    <Dialog title={`Change ${plural(count, 'item')}`} wide onClose={onClose} footer={p ? <><Button onClick={() => setP(null)}>Back</Button><Button look="main" data-testid="bulk-save" busy={act.busy} disabled={!p.affected} onClick={() => void save()}>Change {plural(p.affected, 'item')}</Button></> : <><Button onClick={onClose}>Cancel</Button><Button look="main" busy={act.busy} disabled={!ready} onClick={() => act.run(async () => setP(await api.post('/prices/preview', { ...target, locationId: loc, change: change() })))}>See the result</Button></>}>
      <ErrorNote error={act.error} />
      {p ? <PreviewBody p={p} lists={new Map(lists.map((l) => [l.id, l.name]))} /> : (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="What to change">{(x) => <select {...x} data-autofocus className="input" value={what} onChange={(e) => { setWhat(e.target.value as What); setHow('SET'); setN(null); }}>{WHAT.filter(([k]) => k !== 'list' || lists.length).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>}</Field>
          {what === 'list' && <Field label="Price list">{(x) => <select {...x} className="input" value={list} onChange={(e) => setList(e.target.value)}>{lists.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select>}</Field>}
          {hows.length > 0 && <Field label="How">{(x) => <select {...x} className="input" value={how} onChange={(e) => { setHow(e.target.value); setN(null); }}>{hows.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>}</Field>}
          {(how === 'PERCENT' || how === 'ADD') && <Field label="Direction">{(x) => <select {...x} className="input" value={sign} onChange={(e) => setSign(e.target.value === '1' ? 1 : -1)}><option value={1}>Raise</option><option value={-1}>Lower</option></select>}</Field>}
          {needs && <Field label={pct ? 'Percent' : what === 'reorder' || what === 'target' ? 'Units' : 'Amount'} hint={how === 'PERCENT_OF_PRICE' ? '90 gives a 10% lower price.' : pct ? `Rounded to ${decimals()} decimals on each item.` : undefined}>{(x) => (pct ? <PercentInput key={how} {...x} value={n} onChange={setN} /> : what === 'reorder' || what === 'target' ? <DecimalInput key={what} {...x} scale={0} value={n} onChange={setN} /> : <MoneyInput key={what + how} {...x} value={n} onChange={setN} />)}</Field>}
          {what === 'active' && <Field label="Set to">{(x) => <select {...x} className="input" value={on ? 'y' : 'n'} onChange={(e) => setOn(e.target.value === 'y')}><option value="n">Not on sale (archive)</option><option value="y">On sale</option></select>}</Field>}
        </div>)}
    </Dialog>
  );
}
