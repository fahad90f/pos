import { VIA, formatMoney, invalid, type Column, type Rec, type ReceivableRec, type Report, type Row, type SaleLineRec, type SaleRec } from '@pos/contracts';
import { creditLimitOf, creditRules, customerNow, khataCustomers, khataOf, khataParts, khataState, khataTotals, takenOn } from './credit.ts';
import { onlineMoves, onlineTotals } from './online.ts';
import { OFFICE } from './selling.ts';
import { stockLevel, type State } from './state.ts';
import { incoming } from './operations.ts';
import { expiringLots, scaleOf, unitOf } from './stock.ts';
import { stamp, addDays } from './time.ts';

export interface ReportFilter { from: string; to: string; locationId?: string; userId?: string; registerId?: string; by?: string }

export function* salesIn(s: State, f: ReportFilter): Generator<SaleRec> {
  for (const d of s.dates) if (d >= f.from && d <= f.to) for (const id of s.salesByDate.get(d) ?? []) { const x = s.get('sales', id)!; if (match(x, f)) yield x; }
}
export function* returnsIn(s: State, f: ReportFilter): Generator<Rec<'returns'>> {
  for (const d of s.dates) if (d >= f.from && d <= f.to) for (const id of s.returnsByDate.get(d) ?? []) { const x = s.get('returns', id)!; if (match(x, f)) yield x; }
}
const match = (x: { locationId: string; actorId: string; registerId: string }, f: ReportFilter) => (!f.locationId || x.locationId === f.locationId) && (!f.userId || x.actorId === f.userId) && (!f.registerId || x.registerId === f.registerId);
const pct = (a: number, b: number) => (b === 0 ? null : Math.round((a * 10000) / b) / 100);

interface Agg { label: string; id: string; qty: number; gross: number; discount: number; returns: number; net: number; tax: number; cogs: number; tickets: number }
const blank = (id: string, label: string): Agg => ({ id, label, qty: 0, gross: 0, discount: 0, returns: 0, net: 0, tax: 0, cogs: 0, tickets: 0 });
const SALES_COLS: Column[] = [
  { key: 'qty', label: 'Units net', type: 'qty' }, { key: 'gross', label: 'Gross sales', type: 'money' }, { key: 'discount', label: 'Discounts', type: 'money' }, { key: 'returns', label: 'Returns', type: 'money' },
  { key: 'net', label: 'Net sales ex tax', type: 'money' }, { key: 'tax', label: 'Tax', type: 'money' }, { key: 'cogs', label: 'Cost of goods', type: 'money' }, { key: 'profit', label: 'Gross profit', type: 'money' }, { key: 'margin', label: 'Margin %', type: 'pct' },
];
const finish = (a: Agg): Row => ({ id: a.id, label: a.label, tickets: a.tickets, qty: a.qty, gross: a.gross, discount: a.discount, returns: a.returns, net: a.net, tax: a.tax, cogs: a.cogs, profit: a.net - a.cogs, margin: pct(a.net - a.cogs, a.net) });
export function sumRows(rows: Row[], cols: Column[]): Row {
  const t: Row = {}; for (const c of cols) if (['money', 'int', 'qty'].includes(c.type)) t[c.key] = rows.reduce((a, r) => a + (Number(r[c.key]) || 0), 0);
  if (cols.some((c) => c.key === 'margin')) t.margin = pct(Number(t.profit ?? 0), Number(t.net ?? 0)); return t;
}

/** Sales, returns, tax and profit grouped by any dimension. Returns count on the day they were taken back. */
export function salesBy(s: State, f: ReportFilter): Row[] {
  const by = f.by ?? 'day'; const out = new Map<string, Agg>(); const tz = s.settings!.timeZone; const hourFmt = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', hourCycle: 'h23' });
  const get = (id: string, label: string) => { let a = out.get(id); if (!a) out.set(id, (a = blank(id, label))); return a; };
  const docKey = (x: SaleRec | Rec<'returns'>): [string, string] | null => {
    switch (by) {
      case 'day': return [x.businessDate, x.businessDate];
      case 'hour': { const h = hourFmt.format(new Date(x.at)); return [h, `${h}:00`]; }
      case 'cashier': return [x.actorId, x.actorName];
      case 'customer': { const c = customerNow(s, x.customerId); return [c?.id ?? '', c?.name ?? 'Walk-in']; }
      case 'register': return [x.registerId, s.get('registers', x.registerId)?.name ?? (x.registerId === OFFICE ? 'Back office' : x.registerId)];
      case 'location': return [x.locationId, s.get('locations', x.locationId)?.name ?? x.locationId];
      default: return null;
    }
  };
  const lineKey = (l: SaleLineRec): [string, string] => {
    switch (by) {
      case 'sku': return [l.variantId, `${l.sku} · ${l.productName}${l.optionText ? ` (${l.optionText})` : ''}`];
      case 'product': return [l.productId, l.productName];
      case 'category': return [l.categoryId ?? '', l.categoryName || 'No category'];
      case 'brand': return [l.brandId ?? '', l.brandName || 'No brand'];
      default: { if (!by.startsWith('option:')) throw invalid('by', 'Choose a grouping from the list.'); const o = l.options.find((x) => x.key === by.slice(7)); return o ? [o.value.toUpperCase(), o.value] : ['', `No ${by.slice(7)}`]; }
    }
  };
  for (const x of salesIn(s, f)) {
    const dk = docKey(x); const seen = new Set<string>();
    for (const l of x.lines) { const [id, label] = dk ?? lineKey(l); const a = get(id, label); a.qty += l.qty / 10 ** l.scale; a.gross += l.grossMinor; a.discount += l.discountMinor; a.net += l.netMinor; a.tax += l.taxMinor; a.cogs += l.costMinor; if (!seen.has(id)) { seen.add(id); a.tickets++; } }
  }
  for (const r of returnsIn(s, f)) {
    const dk = docKey(r); const sale = s.get('sales', r.saleId)!;
    for (const l of r.lines) { const orig = sale.lines.find((x) => x.id === l.saleLineId)!; const [id, label] = dk ?? lineKey(orig); const a = get(id, label); a.qty -= l.qty / 10 ** l.scale; a.returns += l.netMinor; a.net -= l.netMinor; a.tax -= l.taxMinor; a.cogs -= l.costMinor; }
  }
  return [...out.values()].map(finish).sort((a, b) => (by === 'day' || by === 'hour' ? String(a.id).localeCompare(String(b.id)) : Number(b.net) - Number(a.net)));
}

const GROUPS: Record<string, string> = { day: 'Day', hour: 'Hour', sku: 'Item', product: 'Product', category: 'Category', brand: 'Brand', cashier: 'Cashier', customer: 'Customer', register: 'Register', location: 'Location' };
export const REPORTS: { name: string; title: string; group: string; ranged: boolean }[] = [
  { name: 'sales', title: 'Sales', group: 'Sales', ranged: true }, { name: 'receipts', title: 'Receipts', group: 'Sales', ranged: true }, { name: 'returns', title: 'Returns and exchanges', group: 'Sales', ranged: true }, { name: 'online', title: 'Online payments', group: 'Sales', ranged: true },
  { name: 'discounts', title: 'Discounts and price changes', group: 'Sales', ranged: true }, { name: 'tax', title: 'Tax', group: 'Sales', ranged: true }, { name: 'zero-sales', title: 'Slow and unsold items', group: 'Sales', ranged: true },
  { name: 'stock-value', title: 'Stock valuation', group: 'Stock', ranged: false }, { name: 'movements', title: 'Stock movements', group: 'Stock', ranged: true }, { name: 'reorder', title: 'Reorder suggestions', group: 'Stock', ranged: false }, { name: 'expiry', title: 'Expiring lots', group: 'Stock', ranged: false }, { name: 'purchases', title: 'Goods received', group: 'Stock', ranged: true },
  { name: 'khata', title: 'Khata: who owes what', group: 'Khata', ranged: false }, { name: 'khata-entries', title: 'Khata entries', group: 'Khata', ranged: true }, { name: 'khata-products', title: 'Khata: products taken', group: 'Khata', ranged: true },
  { name: 'shifts', title: 'Shifts and cash differences', group: 'Cash', ranged: true }, { name: 'expenses', title: 'Expenses', group: 'Cash', ranged: true }, { name: 'profit', title: 'Profit after recorded expenses', group: 'Cash', ranged: true }, { name: 'reconciliation', title: 'Ledger reconciliation', group: 'Checks', ranged: true }, { name: 'imports', title: 'Import history', group: 'Checks', ranged: true },
];

/** `fill` adds the text that is slow to build for every row; the caller runs it on the rows it is going to show. */
export function runReport(s: State, name: string, f: ReportFilter): Report & { fill?: (r: Row) => void } {
  const def = REPORTS.find((r) => r.name === name); if (!def) throw invalid('name', 'Unknown report.');
  const make = (columns: Column[], rows: Row[], note = '', totals = true): Report => ({ name, title: def.title, columns, rows, totals: totals && rows.length ? sumRows(rows, columns) : null, note });
  const loc = f.locationId ?? 'MAIN'; const skuOf = (id: string) => s.get('variants', id)?.sku ?? id; const nameOf = (id: string) => { const v = s.get('variants', id); return v ? `${s.get('products', v.productId)!.name}${label(s, id)}` : ''; };
  const units = (id: string, q: number) => q / 10 ** scaleOf(s, id);
  switch (name) {
    case 'sales': {
      const by = f.by ?? 'day'; const rows = salesBy(s, { ...f, by });
      return make([{ key: 'label', label: GROUPS[by] ?? by.slice(7).replace(/^./, (c) => c.toUpperCase()), type: 'text', ...(by === 'sku' ? { link: 'item' as const } : by === 'product' ? { link: 'product' as const } : {}) }, { key: 'tickets', label: 'Receipts', type: 'int' }, ...SALES_COLS], rows,
        'Net sales are after discounts and returns, excluding tax. A return counts on the day it was taken back. Margin is blank when net sales are zero.');
    }
    case 'receipts': return make([{ key: 'at', label: 'Time', type: 'time' }, { key: 'number', label: 'Receipt', type: 'text', link: 'sale' }, { key: 'cashier', label: 'Cashier', type: 'text' }, { key: 'customer', label: 'Customer', type: 'text' }, { key: 'gross', label: 'Gross', type: 'money' }, { key: 'discount', label: 'Discount', type: 'money' }, { key: 'net', label: 'Net ex tax', type: 'money' }, { key: 'tax', label: 'Tax', type: 'money' }, { key: 'total', label: 'Total', type: 'money' }, { key: 'khata', label: 'On khata', type: 'money' }, { key: 'online', label: 'Paid online', type: 'money' }, { key: 'cogs', label: 'Cost', type: 'money' }],
      [...salesIn(s, f)].reverse().map((x) => ({ id: x.id, at: x.at, number: x.number, cashier: x.actorName, customer: x.customerName ?? 'Walk-in', gross: x.totals.grossMinor, discount: x.totals.discountMinor, net: x.totals.netMinor, tax: x.totals.taxMinor, total: x.totals.totalMinor, khata: x.credit?.amountMinor ?? 0, online: x.online?.amountMinor ?? 0, cogs: x.lines.reduce((a, l) => a + l.costMinor, 0) })));
    case 'online': {
      const moves = [...onlineMoves(s)].filter((m) => m.businessDate >= f.from && m.businessDate <= f.to && (!f.locationId || m.locationId === f.locationId) && (!f.userId || m.actorId === f.userId) && (!f.registerId || m.registerId === f.registerId)).sort((x, y) => (x.at < y.at ? 1 : x.at > y.at ? -1 : 0)); const d = s.settings!.currency.decimals;
      return make([{ key: 'at', label: 'Time', type: 'time' }, { key: 'number', label: 'Document', type: 'text', link: 'sale' }, { key: 'kind', label: 'Type', type: 'text' }, { key: 'customer', label: 'Customer', type: 'text' }, { key: 'via', label: 'Paid by', type: 'text' }, { key: 'ref', label: 'Transaction ID', type: 'text' }, { key: 'in', label: 'Received', type: 'money' }, { key: 'out', label: 'Sent back', type: 'money' }, { key: 'who', label: 'By', type: 'text' }],
        moves.map((m) => ({ id: m.saleId, at: m.at, number: m.number, kind: m.kind, customer: m.customerName, via: VIA[m.via], ref: m.ref, in: Math.max(0, m.amountMinor), out: Math.max(0, -m.amountMinor), who: m.actorName })),
        `${onlineTotals(moves).map((t) => `${VIA[t.via]}: ${formatMoney(t.amountMinor, d)}. `).join('')}Compare this with your EasyPaisa, JazzCash and bank statements. This money was never in the drawer.`);
    }
    case 'returns': return make([{ key: 'at', label: 'Time', type: 'time' }, { key: 'number', label: 'Return', type: 'text' }, { key: 'sale', label: 'Receipt', type: 'text', link: 'sale' }, { key: 'kind', label: 'Type', type: 'text' }, { key: 'items', label: 'Items', type: 'text' }, { key: 'reason', label: 'Reason', type: 'text' }, { key: 'total', label: 'Refund value', type: 'money' }, { key: 'cost', label: 'Cost returned', type: 'money' }],
      [...returnsIn(s, f)].reverse().map((r) => ({ id: r.saleId, at: r.at, number: r.number, sale: r.saleNumber, kind: r.exchangeId ? 'Exchange' : 'Return', items: r.lines.map((l) => `${l.qty / 10 ** l.scale} x ${l.sku} (${l.disposition})`).join(', '), reason: r.reason, total: r.totals.totalMinor, cost: r.lines.reduce((a, l) => a + l.costMinor, 0) })));
    case 'discounts': {
      const rows: Row[] = []; for (const x of salesIn(s, f)) for (const l of x.lines) { const cut = l.price.source === 'OVERRIDE' ? Math.round((l.price.listMinor - l.unitPriceMinor) * (l.qty / 10 ** l.scale)) : 0; if (l.discountMinor || cut) rows.push({ id: x.id, at: x.at, number: x.number, sku: l.sku, cashier: x.actorName, promo: l.promoDiscountMinor, line: l.lineDiscountMinor, order: l.orderDiscountMinor, override: cut, why: l.promotionName ?? x.overrideReason ?? '', approver: x.approvals.map((a) => a.approverName).join(', ') }); }
      return make([{ key: 'at', label: 'Time', type: 'time' }, { key: 'number', label: 'Receipt', type: 'text', link: 'sale' }, { key: 'sku', label: 'Item', type: 'text' }, { key: 'cashier', label: 'Cashier', type: 'text' }, { key: 'promo', label: 'Promotion', type: 'money' }, { key: 'line', label: 'Line discount', type: 'money' }, { key: 'order', label: 'Order discount', type: 'money' }, { key: 'override', label: 'Price change', type: 'money' }, { key: 'why', label: 'Reason or offer', type: 'text' }, { key: 'approver', label: 'Approved by', type: 'text' }], rows.reverse());
    }
    case 'tax': {
      const m = new Map<string, Row>(); const add = (n: string, mode: string, bps: number, net: number, tax: number) => { const k = `${mode}|${bps}`; const r = m.get(k) ?? { id: k, label: mode === 'NONE' ? 'No tax' : mode === 'EXEMPT' ? 'Exempt' : `${n} ${bps / 100}% ${mode.toLowerCase()}`, net: 0, tax: 0, total: 0 }; r.net = Number(r.net) + net; r.tax = Number(r.tax) + tax; r.total = Number(r.total) + net + tax; m.set(k, r); };
      for (const x of salesIn(s, f)) for (const l of x.lines) add(x.storeSnapshot.taxName, l.taxMode, l.taxBps, l.netMinor, l.taxMinor);
      for (const r of returnsIn(s, f)) { const sale = s.get('sales', r.saleId)!; for (const l of r.lines) { const o = sale.lines.find((x) => x.id === l.saleLineId)!; add(sale.storeSnapshot.taxName, o.taxMode, o.taxBps, -l.netMinor, -l.taxMinor); } }
      return make([{ key: 'label', label: 'Tax treatment', type: 'text' }, { key: 'net', label: 'Taxable amount, net of returns', type: 'money' }, { key: 'tax', label: 'Tax', type: 'money' }, { key: 'total', label: 'Total', type: 'money' }], [...m.values()], 'Calculated from the rates saved on each receipt. Confirm filing rules with your tax adviser.');
    }
    case 'zero-sales': {
      const sold = new Map<string, { q: number; last: string }>(); for (const x of salesIn(s, f)) for (const l of x.lines) { const r = sold.get(l.variantId) ?? { q: 0, last: '' }; r.q += l.qty; r.last = x.businessDate; sold.set(l.variantId, r); }
      const rows: Row[] = []; for (const b of s.all('balances')) { if (b.locationId !== loc || b.sellable.q <= 0) continue; const r = sold.get(b.variantId); rows.push({ id: b.variantId, sku: skuOf(b.variantId), name: nameOf(b.variantId), sold: units(b.variantId, r?.q ?? 0), last: r?.last ?? '', qty: units(b.variantId, b.sellable.q), value: b.sellable.v }); }
      return make([{ key: 'sku', label: 'SKU', type: 'text', link: 'item' }, { key: 'name', label: 'Item', type: 'text' }, { key: 'sold', label: 'Sold in period', type: 'qty' }, { key: 'last', label: 'Last sold in period', type: 'text' }, { key: 'qty', label: 'On hand', type: 'qty' }, { key: 'value', label: 'Stock value', type: 'money' }], rows.sort((a, b) => Number(a.sold) - Number(b.sold) || Number(b.value) - Number(a.value)), 'Items in stock, slowest first.');
    }
    case 'stock-value': {
      const rows: Row[] = []; const per = new Map<string, number>(); const places = new Map([...s.all('locations')].map((l) => [l.id, l.name]));
      for (const b of s.all('balances')) { if (f.locationId && b.locationId !== f.locationId) continue; if (!b.sellable.q && !b.damaged.q && !b.quarantine.q) continue; const v = s.get('variants', b.variantId)!; let sc = per.get(v.productId); if (!sc) per.set(v.productId, (sc = 10 ** unitOf(s, s.get('products', v.productId)!.unit).scale)); rows.push({ id: b.variantId, sku: v.sku, name: '', location: places.get(b.locationId) ?? '', qty: b.sellable.q / sc, value: b.sellable.v, retail: Math.round((v.priceMinor * b.sellable.q) / sc), other: (b.damaged.q + b.quarantine.q) / sc, otherValue: b.damaged.v + b.quarantine.v }); }
      return { fill: (r: Row) => { r.name = nameOf(String(r.id)); }, ...make([{ key: 'sku', label: 'SKU', type: 'text', link: 'item' }, { key: 'name', label: 'Item', type: 'text' }, { key: 'location', label: 'Location', type: 'text' }, { key: 'qty', label: 'Sellable', type: 'qty' }, { key: 'value', label: 'Value at cost', type: 'money' }, { key: 'retail', label: 'Value at retail', type: 'money' }, { key: 'other', label: 'Damaged or held', type: 'qty' }, { key: 'otherValue', label: 'Damaged or held value', type: 'money' }], rows.sort((a, b) => Number(b.value) - Number(a.value)), 'Cost is the running weighted average of what was received, not the reference cost.') };
    }
    case 'movements': {
      const rows: Row[] = []; for (const m of s.all('movements')) if (m.businessDate >= f.from && m.businessDate <= f.to && (!f.locationId || m.locationId === f.locationId)) rows.push({ id: m.variantId, at: m.at, sku: skuOf(m.variantId), type: MOVES[m.type], state: STATE[m.state], qty: units(m.variantId, m.qty), value: m.valueMinor, doc: m.docNo, reason: m.reason, who: m.actorName });
      return make([{ key: 'at', label: 'Time', type: 'time' }, { key: 'sku', label: 'SKU', type: 'text', link: 'item' }, { key: 'type', label: 'Type', type: 'text' }, { key: 'state', label: 'Stock state', type: 'text' }, { key: 'qty', label: 'Quantity', type: 'qty' }, { key: 'value', label: 'Value', type: 'money' }, { key: 'doc', label: 'Document', type: 'text' }, { key: 'reason', label: 'Reason', type: 'text' }, { key: 'who', label: 'By', type: 'text' }], rows.reverse());
    }
    case 'reorder': {
      const inc = incoming({ state: s }, loc); const rows: Row[] = [];
      for (const v of s.all('variants')) { const p = s.get('products', v.productId)!; if (!v.active || !p.active || p.draft) continue; const b = stockLevel(s, v.id, loc); if (!b.low) continue; const ref = v.supplierRefs[0]; const sc = 10 ** unitOf(s, p.unit).scale; const target = Math.max(b.target, b.reorder + sc); const need = Math.max(0, target - b.q - (inc.get(v.id) ?? 0)) / sc; const pack = ref?.packSize ?? 1; rows.push({ id: v.id, sku: v.sku, name: nameOf(v.id), qty: b.q / sc, reorder: b.reorder / sc, target: target / sc, incoming: (inc.get(v.id) ?? 0) / sc, suggest: Math.ceil(need / pack) * pack, supplier: ref ? (s.get('suppliers', ref.supplierId)?.name ?? '') : '', lead: ref ? (s.get('suppliers', ref.supplierId)?.leadDays ?? 0) : null }); }
      return make([{ key: 'sku', label: 'SKU', type: 'text', link: 'item' }, { key: 'name', label: 'Item', type: 'text' }, { key: 'qty', label: 'Available', type: 'qty' }, { key: 'reorder', label: 'Reorder at', type: 'qty' }, { key: 'target', label: 'Target', type: 'qty' }, { key: 'incoming', label: 'Incoming', type: 'qty' }, { key: 'suggest', label: 'Suggested order', type: 'qty' }, { key: 'supplier', label: 'Supplier', type: 'text' }, { key: 'lead', label: 'Lead days', type: 'int' }], rows.sort((a, b) => Number(a.qty) - Number(b.qty)), 'Target less available and incoming, rounded up to the supplier pack size.', false);
    }
    case 'khata': {
      const today = stamp(new Date(), s.settings!.timeZone).businessDate; const rows: Row[] = [];
      for (const c of khataCustomers(s)) { const k = khataState(s, c, today); if (!k.balanceMinor) continue; const part = (from: number, to: number) => k.bills.reduce((a, b) => a + (b.lateDays >= from && b.lateDays <= to ? b.openMinor : 0), 0); rows.push({ id: c.id, name: c.name, phone: c.phone, balance: k.balanceMinor, current: part(0, 0), d30: part(1, 30), d60: part(31, 60), d90: part(61, 90), older: part(91, Infinity), advance: Math.max(0, -k.balanceMinor), limit: creditLimitOf(s, c), paid: k.lastPaidAt }); }
      return make([{ key: 'name', label: 'Customer', type: 'text', link: 'customer' }, { key: 'phone', label: 'Phone', type: 'text' }, { key: 'balance', label: 'Owes now', type: 'money' }, { key: 'current', label: 'Not due yet', type: 'money' }, { key: 'd30', label: '1 to 30 days late', type: 'money' }, { key: 'd60', label: '31 to 60', type: 'money' }, { key: 'd90', label: '61 to 90', type: 'money' }, { key: 'older', label: 'Over 90', type: 'money' }, { key: 'advance', label: 'Paid in advance', type: 'money' }, { key: 'limit', label: 'Limit', type: 'money' }, { key: 'paid', label: 'Last payment', type: 'time' }], rows.sort((a, b) => Number(b.balance) - Number(a.balance)), 'As of now. Payments settle the oldest bill first. Below zero means the customer paid in advance.');
    }
    case 'khata-entries': {
      const rows: Row[] = []; for (const e of s.all('receivables')) { if (e.businessDate < f.from || e.businessDate > f.to || (f.userId && e.actorId !== f.userId)) continue; const c = customerNow(s, e.customerId); rows.push({ id: c?.id ?? '', at: e.at, number: e.number, customer: c?.name ?? '', type: khataWord(e), up: Math.max(0, e.amountMinor), down: Math.max(0, -e.amountMinor), how: e.online ? `${VIA[e.online.via]}${e.online.ref ? ` (${e.online.ref})` : ''}` : e.receivedIn === 'DRAWER' ? 'Cash drawer' : e.receivedIn === 'OTHER' ? 'Not through the drawer' : '', reason: e.reason, who: e.actorName }); }
      return make([{ key: 'at', label: 'Time', type: 'time' }, { key: 'number', label: 'Document', type: 'text' }, { key: 'customer', label: 'Customer', type: 'text', link: 'customer' }, { key: 'type', label: 'Type', type: 'text' }, { key: 'up', label: 'Added to khata', type: 'money' }, { key: 'down', label: 'Taken off', type: 'money' }, { key: 'how', label: 'Received in', type: 'text' }, { key: 'reason', label: 'Note', type: 'text' }, { key: 'who', label: 'By', type: 'text' }], rows.reverse(), 'A payment lowers what a customer owes. It is not a sale and never counts as revenue.');
    }
    case 'khata-products': {
      const rows: Row[] = []; for (const c of khataCustomers(s)) for (const k of khataParts(c, khataOf(s, c.id))) for (const x of takenOn(s, k.entries)) { if (x.entry.businessDate < f.from || x.entry.businessDate > f.to) continue; rows.push({ id: c.id, at: x.entry.at, customer: c.name, khata: k.no, number: x.entry.number, sku: x.line?.sku ?? '', name: x.line ? x.line.productName : (x.entry.productName ?? ''), option: x.line?.optionText ?? '', qty: x.line ? x.qty / 10 ** x.line.scale : null, total: x.totalMinor }); }
      return make([{ key: 'at', label: 'Time', type: 'time' }, { key: 'customer', label: 'Customer', type: 'text', link: 'customer' }, { key: 'khata', label: 'Khata no.', type: 'text' }, { key: 'number', label: 'Document', type: 'text' }, { key: 'sku', label: 'SKU', type: 'text' }, { key: 'name', label: 'Product', type: 'text' }, { key: 'option', label: 'Options', type: 'text' }, { key: 'qty', label: 'Quantity', type: 'qty' }, { key: 'total', label: 'Amount', type: 'money' }], rows.sort((x, y) => (String(x.at) < String(y.at) ? 1 : -1)), 'Goods given on khata, less what came back. The amount is the price of the goods, even when part of it was paid at once.');
    }
    case 'expiry': return make([{ key: 'expiry', label: 'Expiry', type: 'date' }, { key: 'sku', label: 'SKU', type: 'text', link: 'item' }, { key: 'name', label: 'Item', type: 'text' }, { key: 'lot', label: 'Lot', type: 'text' }, { key: 'location', label: 'Location', type: 'text' }, { key: 'qty', label: 'Units', type: 'qty' }], expiringLots(s, stamp(new Date(), s.settings!.timeZone).businessDate, s.settings!.catalog.expiryAlertDays).map((l) => ({ id: l.variantId, expiry: l.expiry, sku: skuOf(l.variantId), name: nameOf(l.variantId), lot: l.lotCode, location: s.get('locations', l.locationId)?.name ?? '', qty: units(l.variantId, l.qty) })), `Expired or expiring within ${s.settings!.catalog.expiryAlertDays} days.`, false);
    case 'purchases': { const rows: Row[] = []; for (const g of s.all('goodsReceipts')) if (g.businessDate >= f.from && g.businessDate <= f.to && (!f.locationId || g.locationId === f.locationId)) rows.push({ id: g.poId, at: g.at, number: g.number, po: g.poNumber, supplier: s.get('suppliers', g.supplierId)?.name ?? '', doc: g.supplierDoc, accepted: g.lines.reduce((a, l) => a + units(l.variantId, l.accepted), 0), rejected: g.lines.reduce((a, l) => a + units(l.variantId, l.rejected), 0), freight: g.freightMinor, value: g.lines.reduce((a, l) => a + l.landedMinor, 0) });
      return make([{ key: 'at', label: 'Time', type: 'time' }, { key: 'number', label: 'Receipt', type: 'text' }, { key: 'po', label: 'Order', type: 'text' }, { key: 'supplier', label: 'Supplier', type: 'text' }, { key: 'doc', label: 'Supplier document', type: 'text' }, { key: 'accepted', label: 'Accepted', type: 'qty' }, { key: 'rejected', label: 'Rejected', type: 'qty' }, { key: 'freight', label: 'Freight', type: 'money' }, { key: 'value', label: 'Landed value', type: 'money' }], rows.reverse()); }
    case 'shifts': { const rows: Row[] = []; for (const x of s.all('shifts')) if (x.businessDate >= f.from && x.businessDate <= f.to && (!f.registerId || x.registerId === f.registerId)) rows.push({ id: x.id, date: x.businessDate, number: x.number, register: x.registerName, by: x.operatorName, status: x.status, opening: x.openingMinor, expected: x.expectedMinor, counted: x.countedMinor, variance: x.varianceMinor, note: x.note });
      return make([{ key: 'date', label: 'Date', type: 'date' }, { key: 'number', label: 'Shift', type: 'text', link: 'shift' }, { key: 'register', label: 'Register', type: 'text' }, { key: 'by', label: 'Run by', type: 'text' }, { key: 'status', label: 'Status', type: 'text' }, { key: 'opening', label: 'Opening', type: 'money' }, { key: 'expected', label: 'Expected', type: 'money' }, { key: 'counted', label: 'Counted', type: 'money' }, { key: 'variance', label: 'Over / short', type: 'money' }, { key: 'note', label: 'Note', type: 'text' }], rows.reverse()); }
    case 'expenses': { const rows: Row[] = []; for (const e of s.all('expenses')) if (e.date >= f.from && e.date <= f.to) rows.push({ id: e.id, date: e.date, number: e.number, category: e.category, payee: e.payee, from: e.paidFrom === 'DRAWER' ? 'Drawer' : 'Other', note: e.reversalOf ? `Reversal: ${e.note}` : e.note, amount: e.amountMinor });
      return make([{ key: 'date', label: 'Date', type: 'date' }, { key: 'number', label: 'Number', type: 'text' }, { key: 'category', label: 'Category', type: 'text' }, { key: 'payee', label: 'Paid to', type: 'text' }, { key: 'from', label: 'Paid from', type: 'text' }, { key: 'note', label: 'Note', type: 'text' }, { key: 'amount', label: 'Amount', type: 'money' }], rows.reverse()); }
    case 'profit': {
      const t = sumRows(salesBy(s, { ...f, by: 'location' }), SALES_COLS); let exp = 0; for (const e of s.all('expenses')) if (e.date >= f.from && e.date <= f.to) exp += e.amountMinor; let loss = 0; for (const m of s.all('movements')) if (m.businessDate >= f.from && m.businessDate <= f.to && ['WRITE_OFF', 'ADJUST', 'COUNT'].includes(m.type)) loss += m.valueMinor;
      const n = (k: string) => Number(t[k] ?? 0); const rows: Row[] = [{ label: 'Net sales excluding tax', amount: n('net') }, { label: 'Less cost of goods sold', amount: -n('cogs') }, { label: 'Gross profit', amount: n('profit') }, { label: 'Stock adjustments and write-offs', amount: loss }, { label: 'Less recorded expenses', amount: -exp }, { label: 'Estimate after recorded items', amount: n('profit') + loss - exp }];
      return make([{ key: 'label', label: 'Line', type: 'text' }, { key: 'amount', label: 'Amount', type: 'money' }], rows, 'An estimate from what is recorded here. It is not a full set of accounts.', false);
    }
    case 'reconciliation': {
      const rows: Row[] = []; const check = (what: string, a: number, b: number) => rows.push({ label: what, a, b, diff: a - b, ok: a === b ? 'Matches' : 'Check' }); let sales = 0; let refunds = 0; let cost = 0; let costBack = 0;
      for (const x of salesIn(s, { from: f.from, to: f.to })) { sales += x.totals.totalMinor; for (const l of x.lines) cost += l.costMinor; } for (const r of returnsIn(s, { from: f.from, to: f.to })) { refunds += r.totals.totalMinor; for (const l of r.lines) costBack += l.costMinor; }
      let drawer = 0; for (const d of s.all('drawer')) if (d.businessDate >= f.from && d.businessDate <= f.to && ['SALE', 'REFUND', 'EXCHANGE'].includes(d.type)) drawer += d.amountMinor;
      let online = 0; for (const m of onlineMoves(s)) if (m.saleId && m.businessDate >= f.from && m.businessDate <= f.to) online += m.amountMinor;
      let khata = 0; let paid = 0; for (const e of s.all('receivables')) if (e.businessDate >= f.from && e.businessDate <= f.to) { if (e.docType !== 'KHATA') khata += e.amountMinor; else if (e.receivedIn === 'DRAWER') paid -= e.amountMinor; } let collected = 0; for (const d of s.all('drawer')) if (d.type === 'COLLECTION' && d.businessDate >= f.from && d.businessDate <= f.to) collected += d.amountMinor;
      let out = 0; let back = 0; for (const m of s.all('movements')) if (m.businessDate >= f.from && m.businessDate <= f.to) { if (m.type === 'SALE') out -= m.valueMinor; if (m.type === 'RETURN') back += m.valueMinor; }
      check('Receipts less returns, against drawer, online and khata entries', sales - refunds, drawer + online + khata); check('Khata payments in cash, against drawer entries', paid, collected); check('Cost on receipts, against stock issued', cost, out); check('Cost on returns, against stock taken back', costBack, back);
      return make([{ key: 'label', label: 'Check', type: 'text' }, { key: 'a', label: 'Documents', type: 'money' }, { key: 'b', label: 'Ledger', type: 'money' }, { key: 'diff', label: 'Difference', type: 'money' }, { key: 'ok', label: 'Result', type: 'text' }], rows, 'Covers all registers and locations in the period.', false);
    }
    case 'imports': return make([{ key: 'at', label: 'Time', type: 'time' }, { key: 'file', label: 'File', type: 'text' }, { key: 'mode', label: 'Mode', type: 'text' }, { key: 'who', label: 'By', type: 'text' }, { key: 'created', label: 'Created', type: 'int' }, { key: 'updated', label: 'Updated', type: 'int' }, { key: 'units', label: 'Opening units', type: 'qty' }, { key: 'value', label: 'Opening value', type: 'money' }, { key: 'status', label: 'Status', type: 'text' }],
      [...s.all('imports')].filter((b) => b.businessDate >= f.from && b.businessDate <= f.to).reverse().map((b) => ({ id: b.id, at: b.at, file: b.filename, mode: b.mode, who: b.actorName, created: b.counts.variantsCreated, updated: b.counts.variantsUpdated, units: b.counts.openingUnits, value: b.counts.openingValueMinor, status: b.status })));
    default: throw invalid('name', 'Unknown report.');
  }
}
export const khataWord = (e: Pick<ReceivableRec, 'type' | 'reversalOf'>) => `${{ OPENING: 'Old balance', SALE: 'Sale', RETURN: 'Return', PAYMENT: 'Payment', ADJUST: 'Correction' }[e.type]}${e.reversalOf ? ', deleted' : ''}`;
const MOVES: Record<Rec<'movements'>['type'], string> = { OPENING: 'Opening stock', SALE: 'Sale', RETURN: 'Customer return', ADJUST: 'Adjustment', WRITE_OFF: 'Write-off', COUNT: 'Count', RECEIPT: 'Delivery', SUPPLIER_RETURN: 'Sent to supplier', TRANSFER_OUT: 'Sent to location', TRANSFER_IN: 'Received from location', RECLASSIFY: 'State changed', IMPORT_UNDO: 'Import undone', KIT: 'Sold in a bundle' };
const STATE = { sellable: 'Sellable', damaged: 'Damaged', quarantine: 'Held' };
export const label = (s: State, variantId: string) => { const v = s.get('variants', variantId)!; const p = s.get('products', v.productId)!; const o = p.attributeIds.map((a) => s.get('attributes', a)?.values.find((x) => x.id === v.options[a])?.label).filter(Boolean).join(' / '); return o ? ` (${o})` : ''; };

export function dashboard(s: State, locationId: string, now = new Date()) {
  const today = stamp(now, s.settings!.timeZone).businessDate; const tot = (from: string, to: string) => { const r = sumRows(salesBy(s, { from, to, locationId, by: 'day' }), [{ key: 'tickets', label: '', type: 'int' }, ...SALES_COLS]); return { net: Number(r.net ?? 0), tickets: Number(r.tickets ?? 0), profit: Number(r.profit ?? 0), returns: Number(r.returns ?? 0), units: Number(r.qty ?? 0) }; };
  const days = new Map(salesBy(s, { from: addDays(today, -13), to: today, locationId, by: 'day' }).map((r) => [r.id as string, r]));
  let low = 0; let out = 0; let value = 0; for (const b of s.all('balances')) if (b.locationId === locationId) value += b.sellable.v; for (const p of s.all('products')) if (p.active && !p.draft) { const x = s.productStats(p.id, locationId); low += x.low; out += x.soldOut; }
  return {
    today, now: tot(today, today), lastWeek: tot(addDays(today, -7), addDays(today, -7)), yesterday: tot(addDays(today, -1), addDays(today, -1)), series: Array.from({ length: 14 }, (_, i) => { const d = addDays(today, i - 13); return { day: d, net: Number(days.get(d)?.net ?? 0), tickets: Number(days.get(d)?.tickets ?? 0) }; }),
    low, out, stockValue: value, topItems: salesBy(s, { from: addDays(today, -6), to: today, locationId, by: 'product' }).slice(0, 5).map((r) => ({ id: r.id, label: r.label, net: r.net, qty: r.qty })),
    openShifts: [...s.openShiftByRegister.values()].map((id) => { const x = s.get('shifts', id)!; return { id, number: x.number, register: x.registerName, operator: x.operatorName, openedAt: x.createdAt, status: x.status }; }),
    drafts: [...s.all('products')].filter((p) => p.draft).length, khata: creditRules(s).enabled || s.creditByCustomer.size ? khataTotals(s, today) : null,
  };
}
