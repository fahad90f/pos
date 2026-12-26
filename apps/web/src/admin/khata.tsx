import type { KhataRow, KhataTotals, Page as PageOf } from '@pos/contracts';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { qs } from '../lib/api.ts';
import { cash, dateTime, day, money, plural } from '../lib/format.ts';
import { useGet } from '../lib/query.ts';
import { useMe } from '../lib/session.tsx';
import { Balance, PaymentDialog } from '../ui/khata.tsx';
import { Badge, Button, Loaded, Notice, Segments } from '../ui/kit.tsx';
import { Pager, Table } from '../ui/table.tsx';
import { ExportMenu, Page, SearchBox, Stat, useFilters } from './common.tsx';
import { CustomerDialog } from './people.tsx';

type Show = 'owing' | 'overdue' | 'advance' | 'all';
/** Everyone who owes the store, with the totals. Opening a name shows their whole khata. */
export function KhataPage() {
  const f = useFilters(); const nav = useNavigate(); const { credit } = useMe().config; const [add, setAdd] = useState(false); const [pay, setPay] = useState<KhataRow | null>(null); const term = f.get('q'); const show = f.get('show', 'owing') as Show;
  const q = useGet<PageOf<KhataRow> & { totals: KhataTotals | null }>(`/khata${qs({ q: term, show: term ? 'all' : show, page: f.page, pageSize: 50 })}`, ['receivables', 'customers', 'settings']);
  return (
    <Page title="Khata" sub="What customers owe you. Payments here are not counted as sales." actions={<><ExportMenu path="/reports/khata/export" params={{}} /><Button look="main" onClick={() => setAdd(true)}>Add a customer</Button></>}>
      {!credit.enabled && <Notice tone="info" title="Selling on khata is off" actions={<Link className="btn" to="/admin/settings?tab=khata">Switch it on</Link>}>The till does not offer Khata until you switch it on.</Notice>}
      <Loaded q={q}>{(r) => <div className="space-y-4">
        {r.totals && <div className="grid grid-cols-2 gap-3 sm:grid-cols-3"><Stat label="Customers owe you" value={cash(r.totals.owedMinor)} note={plural(r.totals.owing, 'customer')} /><Stat label="Late" value={cash(r.totals.overdueMinor)} note={plural(r.totals.overdue, 'customer')} tone={r.totals.overdueMinor ? 'bad' : undefined} /><Stat label="Paid in advance" value={cash(r.totals.advanceMinor)} /></div>}
        <div className="flex flex-wrap items-end gap-3"><SearchBox value={term} onChange={(v) => f.set({ q: v })} placeholder="Customer name or phone" />{!term && <Segments label="Show" value={show} onChange={(v) => f.set({ show: v === 'owing' ? null : v })} options={[['owing', 'Owing'], ['overdue', 'Late'], ['advance', 'In advance'], ['all', 'Everyone']]} />}</div>
        <section className="panel overflow-hidden"><Table caption="Khata" rows={r.items} id={(k) => k.id} label={(k) => `Open the khata of ${k.name}`} onOpen={(k) => void nav(`/admin/customers/${k.id}`)} empty={term ? 'No khata matches this name' : show === 'owing' ? 'Nobody owes anything' : 'Nobody here'} cols={[
          { key: 'n', label: 'Customer', cell: (k) => k.name }, { key: 'p', label: 'Phone', cell: (k) => k.phone }, { key: 'd', label: 'Pay by', cell: (k) => (k.oldestDue ? <>{day(k.oldestDue)} {k.overdueMinor > 0 && <Badge tone="bad">{money(k.overdueMinor)} late</Badge>}</> : '') }, { key: 'l', label: 'Last payment', cell: (k) => (k.lastPaidAt ? dateTime(k.lastPaidAt) : '') },
          { key: 'm', label: 'Limit', num: true, cell: (k) => money(k.limitMinor) }, { key: 'b', label: 'Owes', num: true, cell: (k) => <strong><Balance minor={k.balanceMinor} /></strong> }, { key: 'x', label: '', cell: (k) => <Button small aria-label={`Receive payment from ${k.name}`} onClick={() => setPay(k)}>Receive</Button> },
        ]} />{r.total > 0 && <Pager {...r} onPage={(p) => f.set({ page: p })} noun="customers" />}</section>
      </div>}</Loaded>
      <p className="text-soft">To move an old khata book into the app, add the customer, open their page and choose Old balance.</p>
      {add && <CustomerDialog c={null} onClose={() => setAdd(false)} onSaved={(id) => void nav(`/admin/customers/${id}`)} />}{pay && <PaymentDialog customer={pay} onClose={() => setPay(null)} />}
    </Page>
  );
}
