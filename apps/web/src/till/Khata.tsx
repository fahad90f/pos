import type { KhataRow, KhataView, Page } from '@pos/contracts';
import { ArrowLeft, Search } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { qs } from '../lib/api.ts';
import { dateTime, day, plural } from '../lib/format.ts';
import { useDebounced, useGet } from '../lib/query.ts';
import { Balance, KhataBook, PaymentDialog, useKhata } from '../ui/khata.tsx';
import { Badge, Button, Loaded, Segments, ask, toast } from '../ui/kit.tsx';
import { Pager, Table } from '../ui/table.tsx';
import { useTill } from './state.tsx';

const TOPICS = ['receivables', 'customers', 'settings'];
type Show = 'owing' | 'overdue' | 'all';
/** Who owes the store, and the quickest way to take their money. */
export function KhataList() {
  const [q, setQ] = useState(''); const [show, setShow] = useState<Show>('owing'); const [page, setPage] = useState(1); const [pay, setPay] = useState<KhataRow | null>(null); const nav = useNavigate(); const term = useDebounced(q.trim());
  // Someone looked up by name is shown even when they owe nothing.
  const list = useGet<Page<KhataRow>>(`/khata${qs({ q: term, show: term ? 'all' : show, page, pageSize: 25 })}`, TOPICS);
  return (
    <main className="min-h-0 flex-1 overflow-y-auto p-4"><div className="mx-auto max-w-5xl space-y-4">
      <h1>Khata</h1>
      <div className="flex flex-wrap items-end gap-3">
        <div className="relative min-w-60 flex-1"><label htmlFor="kq" className="mb-1 block font-medium">Customer name or phone</label><Search size={18} aria-hidden className="pointer-events-none absolute bottom-3.5 left-3 text-soft" /><input id="kq" autoFocus className="input pl-10!" autoComplete="off" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} /></div>
        {!term && <Segments label="Show" value={show} onChange={(v) => { setShow(v); setPage(1); }} options={[['owing', 'Owing'], ['overdue', 'Late'], ['all', 'Everyone']]} />}
      </div>
      <section className="panel overflow-hidden"><Loaded q={list}>{(r) => <><Table caption="Khata" rows={r.items} id={(k) => k.id} label={(k) => `Open the khata of ${k.name}`} onOpen={(k) => void nav(`/cashier/khata/${k.id}`)} empty={term ? 'No khata matches this name' : show === 'overdue' ? 'Nobody is late' : 'Nobody owes anything'} cols={[
        { key: 'n', label: 'Customer', cell: (k) => <><div className="font-semibold">{k.name}</div><div className="text-soft tab-nums">{k.phone}</div></> }, { key: 'd', label: 'Pay by', cell: (k) => (k.oldestDue ? <>{day(k.oldestDue)} {k.overdueMinor > 0 && <Badge tone="bad">Late</Badge>}</> : '') },
        { key: 'l', label: 'Last payment', cell: (k) => (k.lastPaidAt ? dateTime(k.lastPaidAt) : '') }, { key: 'b', label: 'Owes', num: true, cell: (k) => <strong><Balance minor={k.balanceMinor} /></strong> }, { key: 'p', label: '', cell: (k) => <Button small className="min-h-11" aria-label={`Receive payment from ${k.name}`} onClick={() => setPay(k)}>Receive</Button> },
      ]} />{r.total > 0 && <Pager {...r} onPage={setPage} noun="customers" />}</>}</Loaded></section>
      <p className="text-soft">To give goods on khata, open the customer and choose Add products, or choose Khata on the payment screen.</p>
      {pay && <PaymentDialog customer={pay} onClose={() => setPay(null)} />}
    </div></main>
  );
}
export function KhataPage() {
  const { id } = useParams(); const { q, show } = useKhata(id!); const t = useTill(); const nav = useNavigate();
  /** Goods are picked on the Sell screen, which knows prices, colors, boxes and stock. The payment screen then opens on Khata. */
  const goods = async ({ customer }: KhataView) => {
    const { lines, exchange, customer: other } = t.cart; if (exchange) { toast('Finish or cancel the exchange in the cart first.', 'warn'); return; }
    if (lines.length && other?.id !== customer.id && !(await ask(`Use the open cart for ${customer.name}?`, `It already has ${plural(lines.length, 'line')}${other ? ` for ${other.name}` : ''}. They stay in the cart.`, 'Use it'))) return;
    t.finish(null); t.set({ customer, khataFor: customer.id }); await nav('/cashier');
  };
  return <main className="min-h-0 flex-1 overflow-y-auto p-4"><div className="mx-auto max-w-5xl space-y-4"><Link to="/cashier/khata" className="linkish inline-flex min-h-11 items-center gap-1.5"><ArrowLeft size={17} aria-hidden />All khata</Link><Loaded q={q}>{(v) => <><h1>{v.customer.name} <span className="text-base font-normal text-soft tab-nums">{v.customer.phone}</span></h1><KhataBook v={v} receipts="/cashier/receipts" onShow={show} onGoods={() => void goods(v)} /></>}</Loaded></div></main>;
}
