import { randomBytes } from 'node:crypto';
import { AppError, conflict, invalid, mulDiv, type ApprovalUseRec, type CartRec, type OnlinePartRec, type OnlineWayRec, type Quote, type Rec, type SaleLineRec, type SaleRec, type TotalsRec } from '@pos/contracts';
import { allowCredit, creditBalance, customerNow, khataNoOf, khataOf, khataParts, postReceivable } from './credit.ts';
import { priceCart } from './pricing.ts';
import { postStock, productOf, serialId, takeLots, takeSerials } from './stock.ts';
import type { View } from './state.ts';
import { newId, type Tx } from './tx.ts';
import { daysBetween } from './time.ts';

/**
 * A drawer is run in one place. A linked PC has a register of its own, which the website leaves alone, and the PC leaves the others alone.
 * Otherwise the same cash could be counted twice while the two cannot see each other. Returns why a register cannot be used here, or null.
 */
export function elsewhere(view: View, registerId: string): string | null {
  const l = view.state.get('link', 'link'); if (l) return l.registerId === registerId ? null : `${view.get('registers', registerId)?.name ?? 'This register'} is used in the shop, not on this PC.`;
  for (const d of view.state.all('devices')) if (d.active && d.registerId === registerId) return `This register belongs to the Windows PC ${d.name}. Use it there.`; return null;
}
export function requireHere(tx: Tx, registerId: string) { const why = elsewhere(tx, registerId); if (why) throw conflict('USED_ELSEWHERE', why); }
export function requireOpenShift(tx: Tx, shiftId: string, registerId?: string): Rec<'shifts'> {
  const s = tx.get('shifts', shiftId);
  if (!s || (registerId && s.registerId !== registerId)) throw conflict('NO_OPEN_SHIFT', 'Open a shift on this register first.');
  requireHere(tx, s.registerId);
  if (s.status !== 'OPEN') throw conflict('SHIFT_CLOSED', s.status === 'COUNTING' ? 'This drawer is being counted. Finish or cancel the count first.' : 'This shift is closed. Open a new shift to continue.');
  if (s.operatorId !== tx.actor.id) throw conflict('SHIFT_OTHER_OPERATOR', `${s.operatorName} is running this drawer. Take it over first.`);
  return s;
}
export function postDrawer(tx: Tx, shiftId: string, type: Rec<'drawer'>['type'], amountMinor: number, docId: string | null, docNo: string, reason = '') {
  tx.put('drawer', { id: newId('drw'), shiftId, type, amountMinor, docId, docNo, reason, ...tx.posted() });
}

/** Where goods are given on khata without a till: no register, no shift, no drawer. */
export const OFFICE = 'OFFICE';
export interface SaleInput {
  cart: CartRec; fingerprint: string; registerId: string; /** Null for goods given on khata in the back office. No cash can be taken then. */ shiftId: string | null; /** Used only without a shift. */ locationId?: string; cashReceivedMinor: number | null; approvals: ApprovalUseRec[]; canOverride: boolean; holdId?: string | null; exchangeId?: string | null; /** The khata entry these goods are written in place of. */ corrects?: string;
  /** The part that goes on the customer's khata instead of being paid now. */ creditMinor?: number; /** May go above the customer's limit. */ canCredit?: boolean;
  /** The part paid online. The app only notes it down. */ online?: OnlinePartRec | null;
}
/** Post a completed sale: invoice, stock movements, cost snapshot, drawer entry and khata entry, all in one transaction. */
export function postSale(tx: Tx, i: SaleInput): { sale: SaleRec; quote: Quote } {
  const till = i.shiftId === null ? null : requireOpenShift(tx, i.shiftId, i.registerId); const reg = till ? tx.must('registers', i.registerId, 'Register') : { id: OFFICE, name: 'Back office' }; const shift = { id: till?.id ?? OFFICE, locationId: till?.locationId ?? tx.must('locations', i.locationId ?? 'MAIN', 'Location').id };
  const s = tx.state.settings!;
  const quote = priceCart(tx, i.cart, { now: tx.now, locationId: shift.locationId, canOverride: i.canOverride });
  if (quote.shortages.length) throw conflict('INSUFFICIENT_STOCK', quote.shortages.map((x) => `${x.sku}: ${x.available} available, ${x.requested} requested`).join('. ') + '.', { shortages: quote.shortages });
  if (quote.fingerprint !== i.fingerprint) throw conflict('QUOTE_CHANGED', 'Prices or offers changed since this cart was totalled. Review the new total.', { quote });
  for (const n of quote.needs) if (!i.approvals.some((a) => a.action === n.action)) throw new AppError(403, 'APPROVAL_REQUIRED', n.text, { details: { needs: quote.needs, fingerprint: quote.fingerprint } });
  const manual = quote.lines.some((l) => l.price.source === 'OVERRIDE');
  if (manual && !i.cart.reason.trim() && !i.approvals.some((a) => a.action !== 'CREDIT_LIMIT')) throw invalid('reason', 'Give a reason for the changed price.');
  const total = quote.totals.totalMinor;
  // Cash, online and khata together make exactly the total. Only cash can give change, and only cash goes into the drawer.
  const onKhata = i.creditMinor ?? 0; const online = i.online ?? null; const due = total - onKhata - (online?.amountMinor ?? 0); if (onKhata < 0 || onKhata > total) throw invalid('creditMinor', 'This is more than the total.'); if (online && (online.amountMinor <= 0 || due < 0)) throw invalid('online', 'This is more than what is left to pay.'); if (!till && (due || online || !onKhata)) throw invalid('creditMinor', onKhata ? 'Cash needs an open shift. Put all of it on the khata.' : 'There is nothing to put on the khata.');
  if (i.cashReceivedMinor !== null && !i.exchangeId && i.cashReceivedMinor < due) throw invalid('cashReceivedMinor', online ? 'The cash and the online part together are less than the total.' : onKhata ? 'The cash and the khata together are less than the total.' : 'Cash received is less than the total.');
  const credit = onKhata ? allowCredit(tx, i.cart.customerId, onKhata, i.approvals, i.canCredit ?? false) : null;
  // Edited goods stay in the khata they were in, and are due on the same day.
  const wrong = i.corrects ? tx.must('receivables', i.corrects, 'Khata entry') : null; const khataNo = !credit ? 1 : wrong ? khataParts(credit.customer, khataOf(tx.state, credit.customer.id)).find((k) => k.entries.some((e) => e.id === wrong.id))?.no ?? 1 : khataNoOf(credit.customer); const dueOn = wrong?.dueOn ?? credit?.dueOn;

  const id = newId('sale'); const number = tx.docNumber('INV');
  const customer = i.cart.customerId ? tx.get('customers', i.cart.customerId)! : null;
  // The slip also names what is still open from before, when this sale leaves the khata alone.
  const owedMinor = customer && !credit ? creditBalance(tx, customer.id) : 0;
  const lines = quote.lines.map((l): SaleLineRec => {
    const { product, variant } = { product: productOf(tx, l.variantId), variant: tx.get('variants', l.variantId)! };
    const lineId = newId('ln'); const base = { locationId: shift.locationId, type: 'SALE' as const, docType: 'SALE', docId: id, docNo: number, lineId };
    let costMinor = 0; let lots: SaleLineRec['lots'] = []; const components: SaleLineRec['components'] = [];
    if (variant.components.length) {
      for (const c of variant.components) { const cost = postStock(tx, { ...base, variantId: c.variantId, qty: -c.qty * l.qty, reason: `Part of ${variant.sku}` }); components.push({ variantId: c.variantId, qty: c.qty * l.qty, costMinor: cost }); costMinor += cost; }
    } else {
      if (product.tracking === 'SERIAL') takeSerials(tx, variant.id, l.qty, l.serials, { status: ['IN_STOCK'], locationId: shift.locationId }, { status: 'SOLD', saleId: id });
      if (product.tracking === 'LOT') { lots = takeLots(tx, variant.id, shift.locationId, l.qty); for (const lot of lots) costMinor += postStock(tx, { ...base, variantId: variant.id, qty: -lot.qty, lotId: lot.lotId }); }
      else costMinor = postStock(tx, { ...base, variantId: variant.id, qty: -l.qty, serials: l.serials });
    }
    const { lineId: _x, imageId: _y, tracking: _z, ...rest } = l;
    return {
      ...rest, id: lineId, categoryId: product.categoryId, brandId: product.brandId, categoryName: product.categoryId ? (tx.get('categories', product.categoryId)?.name ?? '') : '', brandName: product.brandId ? (tx.get('brands', product.brandId)?.name ?? '') : '',
      costMinor, lots, components,
    };
  });
  const sale = tx.put('sales', {
    id, number, lookup: `R${randomBytes(9).toString('hex').toUpperCase()}`, locationId: shift.locationId, registerId: reg.id, registerName: reg.name, shiftId: shift.id, customerId: customer?.id ?? null, customerName: customer?.name ?? null,
    lines, totals: quote.totals, cashReceivedMinor: i.exchangeId ? null : i.cashReceivedMinor, changeMinor: i.exchangeId || i.cashReceivedMinor === null ? 0 : i.cashReceivedMinor - due,
    couponCode: i.cart.coupon, note: i.cart.note, exchangeId: i.exchangeId ?? null, approvals: i.approvals, overrideReason: i.cart.reason || null, ...(credit ? { credit: { amountMinor: onKhata, beforeMinor: credit.beforeMinor, dueOn: dueOn!, ...(khataNo > 1 ? { khataNo } : {}) } } : {}), ...(owedMinor ? { owedMinor } : {}), ...(online ? { online } : {}),
    storeSnapshot: { ...s.store, footer: s.receipt.footer, currency: s.currency.code, decimals: s.currency.decimals, taxName: quote.taxName }, ...tx.posted(),
  });
  if (!i.exchangeId && (due || (!credit && !online))) postDrawer(tx, shift.id, 'SALE', due, id, number);
  if (credit) postReceivable(tx, credit.customer.id, { number, type: 'SALE', amountMinor: onKhata, docType: 'SALE', docId: id, saleId: id, dueOn: dueOn!, shiftId: till?.id ?? null, ...(wrong ? { correctionOf: wrong.id } : {}) });
  if (i.holdId) {
    const h = tx.get('holds', i.holdId);
    if (!h || h.status !== 'CLAIMED' || h.claimedBy !== tx.actor.id) throw conflict('HOLD_TAKEN', 'This held cart was already completed or taken by someone else.');
    tx.update('holds', h, { status: 'SOLD' });
  }
  tx.audit('sale.post', id, number, { totalMinor: total, lines: lines.length, ...(quote.totals.discountMinor ? { discountMinor: quote.totals.discountMinor } : {}), ...(credit ? { creditMinor: onKhata } : {}), ...(online ? { onlineMinor: online.amountMinor, via: online.via } : {}), ...(i.approvals.length ? { approvals: i.approvals.map((a) => `${a.action} by ${a.approverName}`) } : {}) });
  return { sale, quote };
}

export interface Returned { qty: number; grossMinor: number; discountMinor: number; netMinor: number; taxMinor: number; totalMinor: number; costMinor: number; serials: string[]; comp: Map<string, number> }
export function returnedSoFar(tx: { state: Tx['state'] }, sale: SaleRec): Map<string, Returned> {
  const m = new Map<string, Returned>();
  for (const l of sale.lines) m.set(l.id, { qty: 0, grossMinor: 0, discountMinor: 0, netMinor: 0, taxMinor: 0, totalMinor: 0, costMinor: 0, serials: [], comp: new Map() });
  for (const rid of tx.state.returnsBySale.get(sale.id) ?? []) for (const l of tx.state.tables.returns.get(rid)!.lines) {
    const a = m.get(l.saleLineId)!; a.qty += l.qty; a.serials.push(...l.serials);
    for (const k of ['grossMinor', 'discountMinor', 'netMinor', 'taxMinor', 'totalMinor', 'costMinor'] as const) a[k] += l[k];
  }
  return m;
}
export interface ReturnLineInput { saleLineId: string; qty: number; disposition: 'sellable' | 'damaged' | 'quarantine'; serials?: string[] }
/** Each amount is the cumulative entitlement less what was already refunded, so the last unit absorbs any rounding. */
export function priceReturn(view: { state: Tx['state'] }, sale: SaleRec, input: ReturnLineInput[]) {
  const prior = returnedSoFar(view, sale); const seen = new Set<string>();
  if (!input.length) throw invalid('lines', 'Choose at least one item to return.');
  const totals: TotalsRec = { grossMinor: 0, discountMinor: 0, netMinor: 0, taxMinor: 0, totalMinor: 0 };
  const lines = input.map((r, i) => {
    const l = sale.lines.find((x) => x.id === r.saleLineId); if (!l) throw invalid(`lines.${i}.saleLineId`, 'That line is not on this receipt.');
    // Units of one line may come back in different conditions, once per condition.
    const key = `${l.id}:${r.disposition}`; if (seen.has(key)) throw invalid(`lines.${i}`, 'Combine quantities of the same receipt line.');
    seen.add(key);
    const running = prior.get(l.id)!; const p = { ...running };
    if (r.qty <= 0 || !Number.isSafeInteger(r.qty)) throw invalid(`lines.${i}.qty`, 'Enter a quantity to return.');
    if (p.qty + r.qty > l.qty) throw conflict('RETURN_EXCEEDS', `${l.sku}: only ${(l.qty - p.qty) / 10 ** l.scale} can still be returned.`, { saleLineId: l.id, returnable: l.qty - p.qty });
    const part = (k: 'grossMinor' | 'discountMinor' | 'netMinor' | 'taxMinor' | 'costMinor') => mulDiv(l[k], p.qty + r.qty, l.qty) - p[k];
    const netMinor = part('netMinor'); const taxMinor = part('taxMinor');
    const line = { saleLine: l, prior: p, qty: r.qty, disposition: r.disposition, serials: r.serials ?? [], grossMinor: part('grossMinor'), discountMinor: part('discountMinor'), taxMinor, netMinor, totalMinor: netMinor + taxMinor, costMinor: part('costMinor') };
    for (const k of Object.keys(totals) as (keyof TotalsRec)[]) { totals[k] += line[k]; running[k] += line[k]; }
    running.qty += r.qty; running.costMinor += line.costMinor;
    return line;
  });
  return { lines, totals };
}

export interface ReturnInput { saleId: string; lines: ReturnLineInput[]; reason: string; registerId: string; /** Null only when goods are deleted from a khata: no cash moves then. */ shiftId: string | null; approvals: ApprovalUseRec[]; canApprove: boolean; /** The khata entry that is deleted. Everything comes off the khata, also what was paid at once. */ undoes?: string; exchangeId?: string | null; /** What the customer is due back, when a replacement already used up part of it. */ backMinor?: number; /** The money goes back online instead of out of the drawer. */ online?: OnlineWayRec | null }
export function returnWindow(tx: Tx, sale: SaleRec) { const days = tx.state.settings!.returns.windowDays; const age = daysBetween(sale.businessDate, tx.stamp.businessDate); return { days, age, expired: age > days }; }
export function postReturn(tx: Tx, i: ReturnInput): Rec<'returns'> {
  const sale = tx.must('sales', i.saleId, 'Receipt'); if (i.shiftId === null && !i.undoes) throw invalid('shiftId', 'Open a shift first.'); const till = i.shiftId === null ? null : requireOpenShift(tx, i.shiftId, i.registerId); const shift = { id: till?.id ?? OFFICE, locationId: till?.locationId ?? sale.locationId };
  if (!i.reason.trim()) throw invalid('reason', 'Give a reason for the return.');
  const { expired } = returnWindow(tx, sale);
  if (!i.canApprove && (tx.state.settings!.returns.requireApproval || expired) && !i.approvals.some((a) => a.action === 'RETURN')) throw new AppError(403, 'APPROVAL_REQUIRED', expired ? 'This receipt is past the return window. An admin must approve.' : 'An admin must approve this return.', { details: { needs: [{ action: 'RETURN', text: 'Return approval' }] } });
  const priced = priceReturn(tx, sale, i.lines); const id = newId('ret'); const number = tx.docNumber('RET');
  const lines = priced.lines.map((r) => {
    const l = r.saleLine; const lineId = newId('rl'); const base = { locationId: shift.locationId, state: r.disposition, type: 'RETURN' as const, docType: 'RETURN', docId: id, docNo: number, lineId, reason: i.reason };
    const tracking = tx.get('products', l.productId)?.tracking ?? 'NONE';
    if (l.components.length) {
      let left = r.costMinor;
      l.components.forEach((c, k) => { const per = c.qty / l.qty; const v = k === l.components.length - 1 ? left : Math.min(left, mulDiv(c.costMinor, r.prior.qty + r.qty, l.qty) - mulDiv(c.costMinor, r.prior.qty, l.qty)); left -= v; postStock(tx, { ...base, variantId: c.variantId, qty: per * r.qty, valueMinor: v }); });
    } else if (tracking === 'LOT' && l.lots.length) {
      // Units go back to the lots they came from, in the order they were issued.
      let skip = r.prior.qty; let left = r.qty; let value = r.costMinor;
      for (const lot of l.lots) {
        const avail = Math.max(0, lot.qty - skip); skip = Math.max(0, skip - lot.qty); const q = Math.min(avail, left); if (!q) continue;
        left -= q; const v = left === 0 ? value : mulDiv(r.costMinor, q, r.qty); value -= v;
        const rec = tx.get('lots', lot.lotId)!; if (r.disposition === 'sellable') tx.put('lots', { ...rec, qty: rec.qty + q, updatedAt: tx.stamp.at });
        postStock(tx, { ...base, variantId: l.variantId, qty: q, valueMinor: v, lotId: lot.lotId });
      }
    } else {
      if (tracking === 'SERIAL') {
        for (const s of r.serials) if (tx.get('serials', serialId(l.variantId, s))?.saleId !== sale.id) throw conflict('SERIAL_NOT_ON_SALE', `Serial ${s} was not sold on ${sale.number}.`);
        takeSerials(tx, l.variantId, r.qty, r.serials, { status: ['SOLD'] }, { status: r.disposition === 'sellable' ? 'IN_STOCK' : r.disposition === 'damaged' ? 'DAMAGED' : 'QUARANTINE', locationId: shift.locationId, saleId: null });
      }
      postStock(tx, { ...base, variantId: l.variantId, qty: r.qty, valueMinor: r.costMinor, serials: r.serials });
    }
    const { saleLine: _a, prior: _b, ...money } = r;
    return { id: lineId, saleLineId: l.id, variantId: l.variantId, sku: l.sku, productName: l.productName, optionText: l.optionText, scale: l.scale, ...money };
  });
  // Whoever still owes gets it taken off the khata first. Cash goes back only for what is left after that.
  const back = i.backMinor ?? priced.totals.totalMinor; const customer = customerNow(tx, sale.customerId); const beforeMinor = customer ? creditBalance(tx, customer.id) : 0; const offKhata = i.undoes ? back : Math.max(0, Math.min(back, beforeMinor));
  const given = back - offKhata; const online = till && !i.exchangeId && i.online && given ? { ...i.online, amountMinor: given } : null;
  const ret = tx.put('returns', { id, number, saleId: sale.id, saleNumber: sale.number, locationId: shift.locationId, registerId: i.registerId, shiftId: shift.id, lines, totals: priced.totals, reason: i.reason, exchangeId: i.exchangeId ?? null, approvals: i.approvals, customerId: sale.customerId, ...(offKhata ? { credit: { amountMinor: offKhata, beforeMinor } } : {}), ...(online ? { online } : {}), ...tx.posted() });
  if (offKhata) postReceivable(tx, customer!.id, { number, type: 'RETURN', amountMinor: -offKhata, docType: 'RETURN', docId: id, saleId: sale.id, shiftId: till?.id ?? null, reason: i.reason, ...(i.undoes ? { reversalOf: i.undoes } : {}) });
  if (till && !i.exchangeId && !online && (given || !offKhata)) postDrawer(tx, shift.id, 'REFUND', 0 - given, id, number, i.reason);
  tx.audit('return.post', id, number, { sale: sale.number, totalMinor: priced.totals.totalMinor, reason: i.reason, expired, ...(offKhata ? { offKhataMinor: offKhata } : {}), ...(online ? { onlineMinor: online.amountMinor, via: online.via } : {}) });
  return ret;
}

/** A linked return and replacement sale. Only the difference is settled: through the drawer, online, or on or off the khata. */
export function postExchange(tx: Tx, r: Omit<ReturnInput, 'exchangeId' | 'backMinor' | 'undoes' | 'shiftId'> & { shiftId: string }, s: Omit<SaleInput, 'exchangeId' | 'cashReceivedMinor' | 'registerId' | 'shiftId' | 'corrects' | 'online'>) {
  const id = newId('exc');
  // Replacement stock is checked first, so a sold-out item leaves the original sale untouched.
  const { sale } = postSale(tx, { ...s, registerId: r.registerId, shiftId: r.shiftId, cashReceivedMinor: null, exchangeId: id });
  const original = tx.must('sales', r.saleId, 'Receipt'); const differenceMinor = sale.totals.totalMinor - priceReturn(tx, original, r.lines).totals.totalMinor; const onKhata = sale.credit?.amountMinor ?? 0;
  if (onKhata > Math.max(0, differenceMinor)) throw invalid('creditMinor', 'This is more than the difference to pay.');
  const ret = postReturn(tx, { ...r, exchangeId: id, backMinor: Math.max(0, -differenceMinor) }); const creditMinor = onKhata - (ret.credit?.amountMinor ?? 0); const rest = differenceMinor - creditMinor; const online = r.online && rest ? { ...r.online, amountMinor: rest } : null;
  const exchange = tx.put('exchanges', { id, saleId: r.saleId, returnId: ret.id, newSaleId: sale.id, returnTotalMinor: ret.totals.totalMinor, newTotalMinor: sale.totals.totalMinor, differenceMinor, ...(creditMinor ? { creditMinor } : {}), ...(online ? { online } : {}), ...tx.posted() });
  if (!online && (rest || !creditMinor)) postDrawer(tx, r.shiftId, 'EXCHANGE', rest, id, `${ret.number} / ${sale.number}`, r.reason);
  tx.audit('exchange.post', id, sale.number, { returned: ret.number, differenceMinor, ...(creditMinor ? { creditMinor } : {}), ...(online ? { onlineMinor: rest, via: online.via } : {}) });
  return { exchange, sale, ret };
}
