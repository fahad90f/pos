import type { Column, Report, Row } from '@pos/contracts';
import { Printer } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router';
import { api, qs } from '../lib/api.ts';
import { count, dateTime, day, money, shiftDay, today } from '../lib/format.ts';
import { printNode } from '../lib/print.tsx';
import { useAction, useGet } from '../lib/query.ts';
import { useMe } from '../lib/session.tsx';
import { Button, ErrorNote, Loaded } from '../ui/kit.tsx';
import { Pager, Table } from '../ui/table.tsx';
import { DateRange, ExportMenu, Page, SearchBox, Select, named, useFilters, useLookups } from './common.tsx';

type View = Report & { total: number; page: number; pageSize: number; from: string; to: string };
interface Index { reports: { name: string; title: string; group: string; ranged: boolean }[]; options: { by: string; label: string }[] }
const HELP: Record<string, string> = {
  sales: 'By day, hour, item, product, color, size, cashier, customer or register', receipts: 'Every receipt with its discount, tax and total', returns: 'What came back, why, and what was exchanged', discounts: 'Discounts, offers and prices changed by hand', tax: 'Taxable amounts and tax by rate', 'zero-sales': 'Items in stock that sold little or nothing',
  'stock-value': 'Units and cost value of what you hold', movements: 'Every change to stock, with its document', reorder: 'What to order next and how much', expiry: 'Lots that expired or will soon', purchases: 'Deliveries, what was rejected and what it cost', shifts: 'Expected cash, counted cash and the difference', expenses: 'Recorded running costs', profit: 'Gross profit less recorded expenses', reconciliation: 'Checks receipts against drawer and stock records', imports: 'Files imported and what they changed', khata: 'Who owes the store, how much is late and since when', 'khata-entries': 'Every sale on khata, payment, return and correction',
};
const BY: [string, string][] = [['day', 'Day'], ['hour', 'Hour of the day'], ['sku', 'Item'], ['product', 'Product'], ['category', 'Category'], ['brand', 'Brand'], ['cashier', 'Cashier'], ['customer', 'Customer'], ['register', 'Register'], ['location', 'Location']];
const LOCAL = new Set(['sales', 'receipts', 'returns', 'discounts', 'tax', 'zero-sales', 'stock-value', 'movements', 'reorder', 'purchases']);
const PEOPLE = new Set(['sales', 'receipts', 'returns', 'discounts', 'tax', 'shifts']);

export const show = (v: Row[string] | undefined, t: Column['type']): string => v === null || v === undefined || v === '' ? (t === 'pct' ? '–' : '') : t === 'money' ? money(Number(v)) : t === 'pct' ? `${v}%` : t === 'qty' || t === 'int' ? Number(v).toLocaleString('en', { maximumFractionDigits: 4 }) : t === 'time' ? dateTime(String(v)) : t === 'date' ? day(String(v)) : String(v);
const right = (t: Column['type']) => ['money', 'qty', 'int', 'pct'].includes(t);
const target = (r: Row, c: Column) => { const id = String(r.id ?? ''); if (!id) return null; return c.link === 'sale' ? `/admin/sales/${id}` : c.link === 'item' ? `/admin/items/${id}` : c.link === 'product' ? `/admin/products/${id}` : c.link === 'shift' ? `/admin/registers?shift=${id}` : c.link === 'customer' ? `/admin/customers/${id}` : null; };

export function ReportIndex() {
  const q = useGet<Index>('/reports');
  return (
    <Page title="Reports" narrow>
      <Loaded q={q}>{(d) => <div className="space-y-4">{[...new Set(d.reports.map((r) => r.group))].map((g) => <section key={g} className="panel overflow-hidden"><h2 className="border-b border-line px-4 py-3">{g}</h2><ul className="divide-y divide-[#e8edeb]">{d.reports.filter((r) => r.group === g).map((r) => <li key={r.name}><Link className="flex min-h-14 flex-wrap items-center gap-x-4 px-4 py-2 hover:bg-page" to={`/admin/reports/${r.name}`}><span className="w-56 font-medium text-accent">{r.title}</span><span className="text-soft">{HELP[r.name]}</span></Link></li>)}</ul></section>)}</div>}</Loaded>
    </Page>
  );
}
export function ReportPage() { const { name } = useParams(); return <ReportView key={name} name={name!} back={['/admin/reports', 'All reports']} />; }

/** One report with its filters, export and print. Also used as the Returns screen. */
export function ReportView({ name, back, title, sub }: { name: string; back?: [string, string]; title?: string; sub?: ReactNode }) {
  const f = useFilters(); const t = today(); const me = useMe(); const lk = useLookups(); const index = useGet<Index>('/reports'); const def = index.data?.reports.find((r) => r.name === name); const act = useAction(); const [printing, setPrinting] = useState(false);
  const from = f.get('from', shiftDay(t, -29)); const to = f.get('to', t); const by = f.get('by', 'day');
  const params = { from, to, by: name === 'sales' ? by : '', locationId: f.get('locationId'), userId: f.get('userId'), registerId: f.get('registerId'), q: f.get('q') };
  const q = useGet<View>(`/reports/${name}${qs({ ...params, page: f.page, pageSize: 100 })}`, ['sales', 'returns', 'exchanges', 'receivables', 'balances', 'shifts', 'expenses', 'movements', 'imports']);
  const print = () => act.run(async () => {
    setPrinting(true);
    try {
      const all: Row[] = []; let head: View | null = null; for (let page = 1; page <= 25; page++) { head = await api.get<View>(`/reports/${name}${qs({ ...params, page, pageSize: 200 })}`); all.push(...head.rows); if (all.length >= head.total) break; }
      if (head!.total > all.length) throw new Error(`This report has ${count(head!.total)} rows. Printing stops at ${count(all.length)}; narrow the dates or export it instead.`);
      await printNode(<div className="paper paper-report"><h1>{head!.title}</h1><p>{me.config.store.name}. {def?.ranged ? `${day(head!.from)} to ${day(head!.to)}. ` : ''}Printed {dateTime(new Date().toISOString())} by {me.user.name}.</p><table className="mt-3 w-full border-collapse"><thead><tr>{head!.columns.map((c) => <th key={c.key} className={`border-b border-black px-1 py-1 ${right(c.type) ? 'text-right' : 'text-left'}`}>{c.label}</th>)}</tr></thead><tbody>{all.map((r, i) => <tr key={i}>{head!.columns.map((c) => <td key={c.key} className={`border-b border-[#ccc] px-1 py-0.5 ${right(c.type) ? 'text-right whitespace-nowrap' : ''}`}>{show(r[c.key], c.type)}</td>)}</tr>)}</tbody>{head!.totals && <tfoot><tr>{head!.columns.map((c, i) => <td key={c.key} className={`border-t border-black px-1 py-1 font-semibold ${right(c.type) ? 'text-right' : ''}`}>{i === 0 ? 'Total' : show(head!.totals![c.key], c.type)}</td>)}</tr></tfoot>}</table><p className="mt-3">{head!.note}</p></div>);
    } finally { setPrinting(false); }
  });
  return (
    <Page title={title ?? def?.title ?? 'Report'} sub={sub} {...(back ? { back } : {})} actions={<>{name === 'reorder' && <Link className="btn" to="/admin/purchasing/new?reorder=1">Order these</Link>}<Button icon={<Printer size={18} aria-hidden />} busy={printing} onClick={() => void print()}>Print or save as PDF</Button><ExportMenu path={`/reports/${name}/export`} params={params} /></>}>
      <div className="flex flex-wrap items-end gap-3">
        {name === 'sales' && <Select label="Group by" value={by} onChange={(v) => f.set({ by: v })} options={[...BY, ...(index.data?.options ?? []).map((o) => [o.by, o.label] as [string, string])]} />}
        {def?.ranged !== false && <DateRange from={from} to={to} onChange={(p) => f.set(p)} />}
        {LOCAL.has(name) && (lk?.locations.length ?? 0) > 1 && <Select label="Location" value={params.locationId} any="All locations" onChange={(v) => f.set({ locationId: v })} options={named(lk?.locations)} />}
        {PEOPLE.has(name) && <Select label="Staff" value={params.userId} any="Everyone" onChange={(v) => f.set({ userId: v })} options={named(lk?.staff)} />}
        {PEOPLE.has(name) && (lk?.registers.length ?? 0) > 1 && <Select label="Register" value={params.registerId} any="All registers" onChange={(v) => f.set({ registerId: v })} options={named(lk?.registers)} />}
        <SearchBox label="Find in this report" value={params.q} onChange={(v) => f.set({ q: v })} className="max-w-80" />
      </div>
      <ErrorNote error={act.error} />
      <section className="panel overflow-hidden"><Loaded q={q}>{(d) => <><Table<{ r: Row; k: string }> caption={d.title} rows={d.rows.map((r, i) => ({ r, k: `${i}` }))} id={(x) => x.k} empty={params.q ? 'No row matches' : name === 'reorder' ? 'Nothing needs ordering' : 'Nothing recorded in this period'} cols={d.columns.map((c, i) => ({ key: c.key, label: c.label, num: right(c.type), cell: ({ r }) => { const text = show(r[c.key], c.type); const link = name === 'sales' && by === 'day' && c.key === 'label' ? `/admin/sales?from=${r.id}&to=${r.id}` : name === 'sales' && by === 'customer' && c.key === 'label' && r.id ? `/admin/customers/${r.id}` : target(r, c); return name === 'sales' && by === 'day' && c.key === 'label' ? <Link className="linkish" to={link!}>{day(String(r.id))}</Link> : link && text ? <Link className="linkish" to={link}>{text}</Link> : text; }, ...(d.totals ? { foot: i === 0 ? 'Total' : show(d.totals[c.key], c.type) } : {}) }))} />{d.total > 0 && <Pager page={d.page} pageSize={d.pageSize} total={d.total} onPage={(p) => f.set({ page: p })} />}{d.note && <p className="border-t border-line px-4 py-3 text-soft">{d.note}</p>}</>}</Loaded></section>
    </Page>
  );
}
