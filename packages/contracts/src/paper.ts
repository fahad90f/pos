import type { ReceiptView, ReturnView } from './api.ts';
import { formatQty } from './money.ts';

/** What the paper receipt and its PDF both say, so the two can never differ. */
export type PaperRow = [label: string, amountMinor: number, strong?: boolean];

/** A quantity as people say it: "24", "1.5 kg" or "2 boxes of 12 (24)". */
export function qtyText(l: { qty: number; scale: number; unit: string; boxQty?: number | null }): string {
  const all = `${formatQty(l.qty, l.scale)}${l.unit === 'piece' ? '' : ` ${l.unit}`}`; if (!l.boxQty) return all;
  const n = l.qty / l.boxQty; return `${n} ${n === 1 ? 'box' : 'boxes'} of ${formatQty(l.boxQty, l.scale)} (${all})`;
}
export const balanceRow = (n: number): PaperRow => (n < 0 ? ['Paid in advance', -n, true] : ['Khata balance now', n, true]);
/** How a receipt was settled: cash, change and khata. */
export function settled(v: Pick<ReceiptView, 'exchange' | 'credit' | 'owedMinor' | 'cashReceivedMinor' | 'changeMinor' | 'totals'>): PaperRow[] {
  const out: PaperRow[] = []; const x = v.exchange;
  if (x) {
    out.push([`Returned goods (${x.returnNumber})`, -x.returnTotalMinor]); const drawer = x.differenceMinor - x.creditMinor;
    if (x.creditMinor > 0) out.push(['Put on khata', x.creditMinor]); if (x.creditMinor < 0) out.push(['Taken off khata', -x.creditMinor]);
    if (drawer || !x.creditMinor) out.push([drawer >= 0 ? 'Difference collected' : 'Difference returned', Math.abs(drawer), true]);
    if (x.balanceMinor !== null) out.push(balanceRow(x.balanceMinor)); else if (v.owedMinor) out.push(balanceRow(v.owedMinor)); return out;
  }
  const c = v.credit; if (c && v.cashReceivedMinor === null && v.totals.totalMinor > c.amountMinor) out.push(['Paid in cash', v.totals.totalMinor - c.amountMinor]);
  if (v.cashReceivedMinor !== null && !(c && !v.cashReceivedMinor)) out.push(['Cash received', v.cashReceivedMinor], ['Change', v.changeMinor]);
  if (c) out.push([c.khataNo ? `Put on khata ${c.khataNo}` : 'Put on khata', c.amountMinor, true], c.beforeMinor < 0 ? ['Paid in advance before', -c.beforeMinor] : ['Owed before', c.beforeMinor], balanceRow(c.beforeMinor + c.amountMinor)); else if (v.owedMinor) out.push(balanceRow(v.owedMinor));
  return out;
}
/** How a return was settled. In an exchange only the difference is settled, so no cash is named here. */
export function settledReturn(v: Pick<ReturnView, 'credit' | 'totals' | 'exchangeId'>): PaperRow[] {
  const c = v.credit; if (!c) return []; const back = v.totals.totalMinor - c.amountMinor;
  return [['Taken off khata', c.amountMinor], ...(back && !v.exchangeId ? [['Given back in cash', back] as PaperRow] : []), balanceRow(c.beforeMinor - c.amountMinor)];
}
