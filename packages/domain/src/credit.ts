import { AppError, conflict, formatMoney, invalid, type ApprovalUseRec, type Rec, type ReceivableRec } from '@pos/contracts';
import { postDrawer, requireOpenShift } from './selling.ts';
import { shiftSummary } from './shifts.ts';
import type { State, View } from './state.ts';
import { addDays, daysBetween } from './time.ts';
import { newId, type Tx } from './tx.ts';

/*
 * Khata: what customers owe the store. The balance of a customer is the sum of their entries and is never typed in or stored
 * on the customer. Every entry names the document it came from. Entries are never changed; a mistake gets a linked reversal.
 */
export const creditRules = (view: View) => view.state.settings!.credit ?? { enabled: false, limitMinor: 0, dueDays: 30 };
/** The record that counts today: a customer that was merged stands for the one it was merged into. */
export function customerNow(view: View, id: string | null | undefined): Rec<'customers'> | null {
  let c = id ? view.get('customers', id) : undefined; for (let hops = 0; c?.mergedInto && hops < 100; hops++) c = view.get('customers', c.mergedInto); return c ?? null;
}
/** This customer and everyone merged into them. */
export function customerIds(s: State, id: string): string[] { const out = new Set([id]); for (const x of out) for (const y of s.mergedFrom.get(x) ?? []) out.add(y); return [...out]; }
/** Every receipt of a customer, oldest first, including those of the people merged into them. */
export function salesOf(s: State, id: string): string[] { const ids = customerIds(s, id); const all = ids.flatMap((x) => s.salesByCustomer.get(x) ?? []); return ids.length > 1 ? all.sort((a, b) => (s.get('sales', a)!.at < s.get('sales', b)!.at ? -1 : 1)) : all; }
export const creditLimitOf = (view: View, c: Rec<'customers'>) => c.creditLimitMinor ?? creditRules(view).limitMinor;

/** What a customer owes. Below zero they have paid in advance. */
export function creditBalance(view: View, customerId: string): number {
  const ids = customerIds(view.state, customerId); let sum = 0; for (const id of ids) sum += view.state.creditTotals.get(id) ?? 0;
  if (view !== view.state) for (const c of (view as Tx).changes.values()) if (c.t === 'receivables' && ids.includes((c.r as ReceivableRec).customerId)) sum += (c.r as ReceivableRec).amountMinor;
  return sum;
}
/** All entries of a customer in the order they were recorded. */
export function khataOf(s: State, customerId: string): ReceivableRec[] {
  const ids = customerIds(s, customerId); const all = ids.flatMap((id) => (s.creditByCustomer.get(id) ?? []).map((x) => s.get('receivables', x)!));
  return ids.length > 1 ? all.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)) : all;
}
export interface OpenBill { entry: ReceivableRec; openMinor: number; lateDays: number }
/**
 * Which bills are still open. A return first lowers the bill it belongs to; everything else pays the oldest bill first.
 * Worked out from the entries each time, so it can never disagree with the balance.
 */
export function openBills(entries: ReceivableRec[], today: string): { bills: OpenBill[]; advanceMinor: number } {
  const undone = new Set(entries.flatMap((e) => (e.reversalOf ? [e.reversalOf] : []))); const bills: OpenBill[] = []; const bySale = new Map<string, OpenBill>(); let first = 0; let spare = 0;
  for (const e of entries) {
    if (e.reversalOf || undone.has(e.id)) continue;
    if (e.amountMinor > 0) { const used = Math.min(spare, e.amountMinor); spare -= used; const b = { entry: e, openMinor: e.amountMinor - used, lateDays: e.dueOn ? Math.max(0, daysBetween(e.dueOn, today)) : 0 }; bills.push(b); if (e.saleId) bySale.set(e.saleId, b); continue; }
    let left = -e.amountMinor; const pay = (b: OpenBill) => { const used = Math.min(left, b.openMinor); b.openMinor -= used; left -= used; };
    const own = e.saleId ? bySale.get(e.saleId) : undefined; if (own) pay(own);
    while (left && first < bills.length) { pay(bills[first]!); if (!bills[first]!.openMinor) first++; }
    spare += left;
  }
  return { bills: bills.filter((b) => b.openMinor > 0), advanceMinor: spare };
}

type EntryIn = Pick<ReceivableRec, 'type' | 'amountMinor' | 'docType' | 'docId' | 'number'> & Partial<Pick<ReceivableRec, 'id' | 'saleId' | 'dueOn' | 'receivedIn' | 'shiftId' | 'reason' | 'reversalOf'>>;
/** The only way a balance changes. */
export function postReceivable(tx: Tx, customerId: string, i: EntryIn): ReceivableRec {
  if (!i.amountMinor) throw invalid('amountMinor', 'Enter an amount above zero.');
  return tx.put('receivables', { id: newId('kht'), customerId, beforeMinor: creditBalance(tx, customerId), saleId: null, dueOn: null, receivedIn: null, shiftId: null, reason: '', reversalOf: null, ...i, ...tx.posted() });
}
const dueFrom = (tx: Tx) => addDays(tx.stamp.businessDate, creditRules(tx).dueDays);

/** Checks that a customer may take this much more on khata, and says when it is due. */
export function allowCredit(tx: Tx, customerId: string | null, amountMinor: number, approvals: ApprovalUseRec[], canManage: boolean): { customer: Rec<'customers'>; beforeMinor: number; dueOn: string } {
  if (!creditRules(tx).enabled) throw conflict('CREDIT_OFF', 'Khata is switched off. An admin can turn it on under Settings, Khata.');
  const customer = customerNow(tx, customerId); if (!customer?.active) throw invalid('customerId', 'Choose the customer whose khata this goes on.');
  const beforeMinor = creditBalance(tx, customer.id); const limit = creditLimitOf(tx, customer);
  if (beforeMinor + amountMinor > limit && !canManage && !approvals.some((a) => a.action === 'CREDIT_LIMIT')) throw new AppError(403, 'APPROVAL_REQUIRED', overLimit(tx, customer, beforeMinor + amountMinor), { details: { needs: [{ action: 'CREDIT_LIMIT', text: overLimit(tx, customer, beforeMinor + amountMinor) }] } });
  return { customer, beforeMinor, dueOn: dueFrom(tx) };
}
export function overLimit(view: View, c: Rec<'customers'>, afterMinor: number) { const d = view.state.settings!.currency.decimals; return `${c.name} would owe ${formatMoney(afterMinor, d)}. The limit is ${formatMoney(creditLimitOf(view, c), d)}.`; }

export interface PaymentInput { customerId: string; amountMinor: number; receivedIn: 'DRAWER' | 'OTHER'; shiftId: string | null; reason: string; allowAdvance: boolean; canManage: boolean }
/** Money a customer pays towards their khata. It is not a sale: it lowers what they owe and, when it is cash, goes into the drawer once. */
export function takePayment(tx: Tx, i: PaymentInput): ReceivableRec {
  if (i.amountMinor <= 0) throw invalid('amountMinor', 'Enter an amount above zero.');
  const c = customerNow(tx, i.customerId); if (!c?.active) throw invalid('customerId', 'That customer is no longer available.'); const owed = creditBalance(tx, c.id);
  if (i.amountMinor > Math.max(0, owed) && !i.allowAdvance) throw conflict('KHATA_ADVANCE', owed > 0 ? `${c.name} owes ${formatMoney(owed, tx.state.settings!.currency.decimals)}. The rest would be kept as an advance.` : `${c.name} owes nothing. This would be kept as an advance.`, { balanceMinor: owed });
  if (i.receivedIn === 'OTHER' && !i.canManage) throw new AppError(403, 'FORBIDDEN', 'Only an admin can record a payment that did not go into the drawer.');
  if (i.receivedIn === 'OTHER' && !i.reason.trim()) throw invalid('reason', 'Say how it was paid, such as bank transfer.');
  const id = newId('kht'); const number = tx.docNumber('KHT');
  if (i.receivedIn === 'DRAWER') { if (!i.shiftId) throw invalid('shiftId', 'Open a shift to put this cash in the drawer.'); requireOpenShift(tx, i.shiftId); postDrawer(tx, i.shiftId, 'COLLECTION', i.amountMinor, id, number, 'Khata payment'); }
  tx.audit('khata.payment', c.id, number, { amountMinor: i.amountMinor, receivedIn: i.receivedIn });
  return postReceivable(tx, c.id, { id, number, type: 'PAYMENT', amountMinor: -i.amountMinor, docType: 'KHATA', docId: id, receivedIn: i.receivedIn, shiftId: i.receivedIn === 'DRAWER' ? i.shiftId : null, reason: i.reason.trim() });
}
/** An amount owed from before the app was used, or a correction. Above zero the customer owes more. */
export function adjustKhata(tx: Tx, i: { customerId: string; type: 'OPENING' | 'ADJUST'; amountMinor: number; reason: string }): ReceivableRec {
  const c = customerNow(tx, i.customerId); if (!c?.active) throw invalid('customerId', 'That customer is no longer available.'); if (!i.reason.trim()) throw invalid('reason', 'Give a reason.');
  if (i.type === 'OPENING') { const all = khataOf(tx.state, c.id); if (all.some((e) => e.type === 'OPENING' && !e.reversalOf && !all.some((x) => x.reversalOf === e.id))) throw conflict('OPENING_EXISTS', `${c.name} already has an old balance. Reverse that entry first, or add a correction.`); }
  const id = newId('kht'); const number = tx.docNumber('KHT'); tx.audit(i.type === 'OPENING' ? 'khata.opening' : 'khata.adjust', c.id, number, { amountMinor: i.amountMinor, reason: i.reason });
  return postReceivable(tx, c.id, { id, number, type: i.type, amountMinor: i.amountMinor, docType: 'KHATA', docId: id, dueOn: i.amountMinor > 0 ? dueFrom(tx) : null, reason: i.reason.trim() });
}
/** Undo a payment, an old balance or a correction. Sales are undone with a return, so goods and khata stay together. */
export function reverseKhata(tx: Tx, entryId: string, shiftId: string | null, reason: string): ReceivableRec {
  const e = tx.must('receivables', entryId, 'Khata entry'); if (!reason.trim()) throw invalid('reason', 'Give a reason.');
  if (e.docType !== 'KHATA') throw conflict('USE_RETURN', 'This entry belongs to a receipt. Take the goods back with a return instead.'); if (e.reversalOf) throw conflict('IS_REVERSAL', 'This entry is itself a reversal.');
  const c = customerNow(tx, e.customerId)!; if (khataOf(tx.state, c.id).some((x) => x.reversalOf === e.id)) throw conflict('ALREADY_REVERSED', 'This entry was already reversed.');
  const id = newId('kht'); const number = tx.docNumber('KHT');
  if (e.receivedIn === 'DRAWER') {
    if (!shiftId) throw invalid('shiftId', 'Open a shift to take the cash back out of the drawer.'); requireOpenShift(tx, shiftId);
    if (-e.amountMinor > shiftSummary(tx, shiftId).expectedMinor) throw conflict('DRAWER_SHORT', 'There is not that much cash in the drawer.'); postDrawer(tx, shiftId, 'COLLECTION', e.amountMinor, id, number, `Reversal of ${e.number}`);
  }
  tx.audit('khata.reverse', c.id, number, { of: e.number, reason });
  return postReceivable(tx, c.id, { id, number, type: e.type, amountMinor: -e.amountMinor, docType: 'KHATA', docId: id, receivedIn: e.receivedIn, shiftId: e.receivedIn === 'DRAWER' ? shiftId : null, reason: reason.trim(), reversalOf: e.id });
}

export interface KhataState { customer: Rec<'customers'>; balanceMinor: number; overdueMinor: number; bills: OpenBill[]; oldestDue: string | null; lastPaidAt: string | null }
export function khataState(s: State, c: Rec<'customers'>, today: string): KhataState {
  const all = khataOf(s, c.id); const { bills } = openBills(all, today); const undone = new Set(all.flatMap((e) => (e.reversalOf ? [e.reversalOf] : [])));
  return { customer: c, balanceMinor: creditBalance(s, c.id), overdueMinor: bills.reduce((a, b) => a + (b.lateDays > 0 ? b.openMinor : 0), 0), bills, oldestDue: bills.reduce<string | null>((a, b) => (b.entry.dueOn && (!a || b.entry.dueOn < a) ? b.entry.dueOn : a), null), lastPaidAt: all.findLast((e) => e.type === 'PAYMENT' && !e.reversalOf && !undone.has(e.id))?.at ?? null };
}
/** Everyone with a khata, including those who owe nothing now. */
export function* khataCustomers(s: State): Generator<Rec<'customers'>> { const seen = new Set<string>(); for (const id of s.creditByCustomer.keys()) { const c = customerNow(s, id); if (c && !seen.has(c.id)) { seen.add(c.id); yield c; } } }
export function khataTotals(s: State, today: string) {
  const t = { owedMinor: 0, overdueMinor: 0, advanceMinor: 0, owing: 0, overdue: 0 };
  for (const c of khataCustomers(s)) { const b = creditBalance(s, c.id); if (b < 0) t.advanceMinor -= b; if (b <= 0) continue; t.owing++; t.owedMinor += b; const late = khataState(s, c, today).overdueMinor; if (late) { t.overdue++; t.overdueMinor += late; } }
  return t;
}
/** Compare the khata with the receipts, returns and drawer it came from. Used by verification, restore and tests. */
export function reconcileKhata(view: View): string[] {
  const s = view.state; const bad: string[] = []; const byDoc = new Map<string, number>(); const cash = new Map<string, number>();
  for (const e of s.all('receivables')) { if (e.docType !== 'KHATA') byDoc.set(e.docId, (byDoc.get(e.docId) ?? 0) + e.amountMinor); else if (e.receivedIn === 'DRAWER') cash.set(e.id, -e.amountMinor); }
  const doc = (id: string, number: string, want: number) => { const have = byDoc.get(id) ?? 0; byDoc.delete(id); if (have !== want) bad.push(`${number}: khata ${have}, document ${want}`); };
  for (const x of s.all('sales')) if (x.credit || byDoc.has(x.id)) doc(x.id, x.number, x.credit?.amountMinor ?? 0);
  for (const x of s.all('returns')) if (x.credit || byDoc.has(x.id)) doc(x.id, x.number, -(x.credit?.amountMinor ?? 0));
  for (const k of byDoc.keys()) bad.push(`${k}: khata entry without a document`);
  for (const d of s.all('drawer')) if (d.type === 'COLLECTION') { const want = cash.get(d.docId ?? ''); if (want !== d.amountMinor) bad.push(`${d.docNo}: drawer ${d.amountMinor}, khata ${want ?? 0}`); cash.delete(d.docId ?? ''); }
  for (const k of cash.keys()) bad.push(`${k}: khata payment without its drawer entry`);
  return bad;
}
