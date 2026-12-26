import { VIA, type Page as PageOf, type SaleRow } from '@pos/contracts';
import { useNavigate } from 'react-router';
import { qs } from '../lib/api.ts';
import { count, dateTime, money } from '../lib/format.ts';
import { useGet } from '../lib/query.ts';
import { Badge, Loaded } from '../ui/kit.tsx';
import { Pager, Table } from '../ui/table.tsx';
import { DateRange, ExportMenu, LocationSelect, Page, SearchBox, useFilters } from './common.tsx';

export function Sales() {
  const f = useFilters(); const nav = useNavigate(); const from = f.get('from'); const to = f.get('to'); const q = useGet<PageOf<SaleRow>>(`/sales${qs({ q: f.get('q'), from, to, locationId: f.get('locationId'), page: f.page, pageSize: 50 })}`, ['sales', 'returns']);
  return (
    <Page title="Sales" sub="Open a receipt to reprint it or to see what came back. Returns and exchanges are taken at the till." actions={<ExportMenu path="/reports/receipts/export" params={{ from: from || '2000-01-01', to, locationId: f.get('locationId'), q: f.get('q') }} />}>
      <div className="flex flex-wrap items-end gap-3"><SearchBox value={f.get('q')} onChange={(v) => f.set({ q: v })} label="Find a receipt" placeholder="Number, receipt code, item, customer or staff" /><DateRange any from={from} to={to} onChange={(p) => f.set(p)} /><LocationSelect any="All locations" value={f.get('locationId')} onChange={(v) => f.set({ locationId: v })} /></div>
      <section className="panel overflow-hidden"><Loaded q={q}>{(r) => <><Table caption="Sales" rows={r.items} id={(s) => s.id} label={(s) => `Open ${s.number}`} onOpen={(s) => void nav(`/admin/sales/${s.id}`)} empty={f.get('q') || from ? 'No receipt matches' : 'No sales yet'} cols={[{ key: 'n', label: 'Receipt', cell: (s) => <span className="code">{s.number}</span> }, { key: 'a', label: 'Time', cell: (s) => dateTime(s.at) }, { key: 'r', label: 'Register', cell: (s) => s.registerName }, { key: 'b', label: 'Served by', cell: (s) => s.cashierName }, { key: 'c', label: 'Customer', cell: (s) => s.customerName ?? '' }, { key: 'i', label: 'Units', num: true, cell: (s) => count(s.items) }, { key: 'x', label: '', cell: (s) => <>{s.creditMinor > 0 && <Badge>Khata</Badge>} {s.onlineVia && <Badge>{VIA[s.onlineVia]}</Badge>} {s.returnedMinor ? <Badge tone="warn">{s.returnedMinor >= s.totalMinor ? 'Returned' : 'Part returned'}</Badge> : null}</> }, { key: 't', label: 'Total', num: true, cell: (s) => money(s.totalMinor) }]} />{r.total > 0 && <Pager {...r} onPage={(p) => f.set({ page: p })} noun="receipts" />}</>}</Loaded></section>
    </Page>
  );
}
