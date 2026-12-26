import type { DashTotals, DashboardView } from '@pos/contracts';
import { Link, useNavigate } from 'react-router';
import { cash, count, dateTime, day, decimals, money, percent, plural, timeOnly } from '../lib/format.ts';
import { useGet } from '../lib/query.ts';
import { Loaded, Notice } from '../ui/kit.tsx';
import { Table } from '../ui/table.tsx';
import { Columns } from './chart.tsx';
import { LocationSelect, Page, Stat, useFilters } from './common.tsx';

const short = (d: string) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short' }).format(new Date(`${d}T00:00:00Z`));
/** Says how today compares, without inventing a percentage when there is nothing to compare with. */
const versus = (now: number, then: number) => (then === 0 ? `Same day last week: ${then === now ? 'also 0' : 'no sales'}` : `${now >= then ? 'Up' : 'Down'} ${percent(Math.round((Math.abs(now - then) / Math.abs(then)) * 10_000))} on the same day last week`);
const compact = (v: number) => new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(v);
const average = (t: DashTotals) => (t.tickets ? cash(Math.round((t.net + t.returns) / t.tickets)) : '–');

export function Dashboard() {
  const { get, set } = useFilters(); const loc = get('locationId'); const q = useGet<DashboardView>(`/dashboard${loc ? `?locationId=${loc}` : ''}`, ['sales', 'returns', 'balances', 'shifts', 'products', 'variants', 'audit', 'expenses', 'receivables']); const nav = useNavigate(); const at = loc ? `&locationId=${loc}` : '';
  return (
    <Page title="Dashboard" sub={q.data && day(q.data.today)} actions={<LocationSelect value={loc} onChange={(v) => set({ locationId: v })} />}>
      <Loaded q={q}>{(d) => { const t = `from=${d.today}&to=${d.today}${at}`; return (
        <div className="space-y-4">
          {!d.backup.ok && <Notice tone="bad" title="Backups need attention" actions={<Link className="btn" to="/admin/backups">Open backups</Link>}>{d.backup.message}</Notice>}
          {d.backup.ok && !d.backup.at && <Notice tone="warn" actions={<Link className="btn" to="/admin/backups">Make the first backup</Link>}>This store has no backup yet.</Notice>}
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
            <Stat label="Net sales today" value={cash(d.now.net)} note={versus(d.now.net, d.lastWeek.net)} to={`/admin/reports/sales?by=hour&${t}`} />
            <Stat label="Receipts today" value={count(d.now.tickets)} note={`Yesterday: ${count(d.yesterday.tickets)}`} to={`/admin/sales?${t}`} />
            <Stat label="Average receipt" value={average(d.now)} note={`Yesterday: ${average(d.yesterday)}`} to={`/admin/reports/receipts?${t}`} />
            <Stat label="Gross profit today" value={cash(d.now.profit)} note={d.now.net > 0 ? `${percent(Math.round((d.now.profit / d.now.net) * 10_000))} of net sales` : 'No margin without sales'} to={`/admin/reports/sales?by=product&${t}`} />
            <Stat label="Returned today" value={cash(d.now.returns)} note={`Yesterday: ${cash(d.yesterday.returns)}`} to={`/admin/returns?${t}`} />
            <Stat label="Low stock" value={count(d.low)} note="At or below the reorder level" to={`/admin/products?view=items&stock=low${at}`} tone={d.low ? 'warn' : undefined} />
            <Stat label="Sold out" value={count(d.out)} note="Active items with nothing to sell" to={`/admin/products?view=items&stock=out${at}`} />
            <Stat label="Open shifts" value={count(d.openShifts.length)} note={d.openShifts[0] ? d.openShifts.map((s) => s.register).join(', ') : 'No register is open'} to="/admin/registers?status=OPEN" />
            {d.khata && <Stat label="Owed on khata" value={cash(d.khata.owedMinor)} note={d.khata.overdueMinor ? `${cash(d.khata.overdueMinor)} is late` : plural(d.khata.owing, 'customer')} to="/admin/khata" tone={d.khata.overdueMinor ? 'warn' : undefined} />}
            <Stat label="Stock at cost" value={cash(d.stockValue)} note="Sellable units" to={`/admin/reports/stock-value${loc ? `?locationId=${loc}` : ''}`} />
            <Stat label="Last backup" value={d.backup.at ? timeOnly(d.backup.at) : 'None'} note={d.backup.at ? dateTime(d.backup.at) : 'Make one in Backups'} to="/admin/backups" tone={d.backup.ok && d.backup.at ? undefined : 'warn'} />
          </div>
          {(d.drafts > 0 || d.expiring > 0) && <Notice tone="info">{d.drafts > 0 && <Link className="linkish mr-4" to="/admin/products?status=draft">{plural(d.drafts, 'draft product')} not on sale yet</Link>}{d.expiring > 0 && <Link className="linkish" to="/admin/reports/expiry">{plural(d.expiring, 'lot')} expired or expiring soon</Link>}</Notice>}
          <Columns title="Net sales, last 14 days" axis={(v) => compact(v / 10 ** decimals())} bars={d.series.map((x) => ({ key: x.day, label: short(x.day), value: x.net, text: cash(x.net), extra: plural(x.tickets, 'receipt') }))} onPick={(b) => void nav(`/admin/sales?from=${b.key}&to=${b.key}${at}`)} />
          <div className="grid items-start gap-4 xl:grid-cols-2">
            <section className="panel overflow-hidden"><h2 className="px-4 py-3">Latest receipts</h2><Table caption="Latest receipts" rows={d.recent} id={(r) => r.id} label={(r) => `Open ${r.number}`} onOpen={(r) => void nav(`/admin/sales/${r.id}`)} empty="No sales yet" cols={[{ key: 'n', label: 'Receipt', cell: (r) => <span className="code">{r.number}</span> }, { key: 'a', label: 'Time', cell: (r) => dateTime(r.at) }, { key: 'b', label: 'Served by', cell: (r) => r.cashierName }, { key: 't', label: 'Total', num: true, cell: (r) => money(r.totalMinor) }]} /></section>
            <section className="panel overflow-hidden"><h2 className="px-4 py-3">Best sellers, last 7 days</h2><Table caption="Best sellers" rows={d.topItems} id={(r) => r.id} onOpen={(r) => void nav(`/admin/products/${r.id}`)} empty="No sales in this period" cols={[{ key: 'n', label: 'Product', cell: (r) => r.label }, { key: 'q', label: 'Units', num: true, cell: (r) => count(r.qty) }, { key: 't', label: 'Net sales', num: true, cell: (r) => money(r.net) }]} /></section>
          </div>
        </div>); }}</Loaded>
    </Page>
  );
}
