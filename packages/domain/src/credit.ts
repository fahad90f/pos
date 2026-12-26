import { AppError, conflict, formatMoney, invalid, notFound, type ApprovalUseRec, type OnlineWayRec, type Rec, type ReceivableRec, type SaleLineRec } from '@pos/contracts';
import { OFFICE, postDrawer, postReturn, requireOpenShift, returnedSoFar } from './selling.ts';
import { shiftSummary } from './shifts.ts';
import type { State, View } from './state.ts';
import { addDays, daysBetween } from './time.ts';
import { newId, type Tx } from './tx.ts';

/*
 * Khata: what customers owe the store. The balance of a customer is the sum of their entries and is never typed in or stored
 * on the customer. Every entry names the document it came from. Entries are never changed on disk. Deleting one adds a linked
 * reversal, and editing one adds a reversal and a new entry that stands in its place.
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
/* A customer can have more than one khata, one after the other, like paper books. Only the newest takes new entries. The customer owes one total; each khata shows which part of it is still open. */
export interface KhataPart { no: number; startedAt: string | null; byName: string; note: string; entries: ReceivableRec[]; /** The balance it began with. */ beforeMinor: number }
export const khataNoOf = (c: Rec<'customers'>) => c.khatas?.at(-1)?.no ?? 1;
/**
 * Entries that cancel each other out: one that was deleted together with its reversal, and deleted goods together with
 * everything that came back of them. They stay on record, but a khata reads as if they had never been written.
 */
export function cancelled(entries: ReceivableRec[]): Set<string> {
  const out = new Set<string>(); const byId = new Map(entries.map((e) => [e.id, e]));
  for (const e of entries) {
    const of = e.reversalOf ? byId.get(e.reversalOf) : undefined; if (!of) continue;
    const group = of.type === 'SALE' ? entries.filter((x) => x.saleId === of.saleId) : [of, e]; if (group.reduce((a, x) => a + x.amountMinor, 0) === 0) for (const x of group) out.add(x.id);
  }
  return out;
}
/** Every khata with its entries, less those that cancel out. An edited entry stands where the first version stood, in the khata it was in. */
export function khataParts(c: Rec<'customers'>, entries: ReceivableRec[]): KhataPart[] {
  const parts: KhataPart[] = [{ no: 1, startedAt: null, byName: '', note: '', entries: [], beforeMinor: 0 }, ...(c.khatas ?? []).map((k) => ({ ...k, entries: [], beforeMinor: 0 }))]; const gone = cancelled(entries); const home = new Map<string, { part: KhataPart; at: number }>(); let now = 0;
  entries.forEach((e, i) => { while (parts[now + 1] && parts[now + 1]!.startedAt! <= e.at) now++; home.set(e.id, home.get(e.correctionOf ?? '') ?? { part: parts[now]!, at: i }); });
  for (const e of entries.filter((x) => !gone.has(x.id)).sort((a, b) => home.get(a.id)!.at - home.get(b.id)!.at)) home.get(e.id)!.part.entries.push(e);
  let sum = 0; for (const p of parts) { p.beforeMinor = sum; for (const e of p.entries) sum += e.amountMinor; } return parts;
}
/** The day an entry counts from: for an edited one, the day of the first version. */
export function firstOf(byId: Map<string, ReceivableRec>, e: ReceivableRec): ReceivableRec { let x = e; for (let hops = 0; x.correctionOf && hops < 100; hops++) { const y = byId.get(x.correctionOf); if (!y) break; x = y; } return x; }
/** Starts another khata for a customer whose khata is full. Nothing already owed changes. */
export function startKhata(tx: Tx, i: { customerId: string; note: string; limitMinor?: number | null | undefined; canManage: boolean }): Rec<'customers'> {
  const c = customerNow(tx, i.customerId); if (!c?.active) throw invalid('customerId', 'That customer is no longer available.'); const now = khataParts(c, khataOf(tx.state, c.id)).at(-1)!;
  if (!now.entries.length) throw conflict('KHATA_EMPTY', `Khata ${now.no} of ${c.name} has nothing in it yet. Use it first.`); if (i.limitMinor !== undefined && !i.canManage) throw new AppError(403, 'FORBIDDEN', 'Only an admin can change the limit.');
  const no = now.no + 1; tx.audit('khata.start', c.id, `Khata ${no}`, { balanceMinor: creditBalance(tx, c.id), ...(i.note.trim() ? { note: i.note.trim() } : {}), ...(i.limitMinor !== undefined ? { limitMinor: i.limitMinor } : {}) });
  return tx.update('customers', c, { khatas: [...(c.khatas ?? []), { no, startedAt: tx.stamp.at, byName: tx.actor.name, note: i.note.trim() }], ...(i.limitMinor !== undefined ? { creditLimitMinor: i.limitMinor } : {}) });
}
/** Undoes the newest khata: its entries go back to the one before. */
export function joinKhata(tx: Tx, customerId: string): Rec<'customers'> {
  const c = customerNow(tx, customerId); if (!c?.active) throw invalid('customerId', 'That customer is no longer available.'); if (!c.khatas?.length) throw conflict('ONE_KHATA', `${c.name} has only one khata.`);
  tx.audit('khata.join', c.id, `Khata ${khataNoOf(c)}`); return tx.update('customers', c, { khatas: c.khatas.slice(0, -1) });
}
export interface OpenBill { entry: ReceivableRec; openMinor: number; lateDays: number }
/**
 * Which bills are still open. A return first lowers the bill it belongs to; everything else pays the oldest bill first.
 * Worked out from the entries each time, so it can never disagree with the balance.
 */
export function openBills(entries: ReceivableRec[], today: string): { bills: OpenBill[]; advanceMinor: number } {
  const gone = cancelled(entries); const bills: OpenBill[] = []; const bySale = new Map<string, OpenBill>(); let first = 0; let spare = 0;
  for (const e of entries) {
    if (gone.has(e.id)) continue;
    if (e.amountMinor > 0) { const used = Math.min(spare, e.amountMinor); spare -= used; const b = { entry: e, openMinor: e.amountMinor - used, lateDays: e.dueOn ? Math.max(0, daysBetween(e.dueOn, today)) : 0 }; bills.push(b); if (e.saleId) bySale.set(e.saleId, b); continue; }
    let left = -e.amountMinor; const pay = (b: OpenBill) => { const used = Math.min(left, b.openMinor); b.openMinor -= used; left -= used; };
    const own = e.saleId ? bySale.get(e.saleId) : undefined; if (own) pay(own);
    while (left && first < bills.length) { pay(bills[first]!); if (!bills[first]!.openMinor) first++; }
    spare += left;
  }
  return { bills: bills.filter((b) => b.openMinor > 0), advanceMinor: spare };
}

type EntryIn = Pick<ReceivableRec, 'type' | 'amountMinor' | 'docType' | 'docId' | 'number'> & Partial<Pick<ReceivableRec, 'id' | 'saleId' | 'dueOn' | 'receivedIn' | 'online' | 'shiftId' | 'reason' | 'reversalOf' | 'productId' | 'productName' | 'correctionOf'>>;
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

export interface PaymentInput { customerId: string; amountMinor: number; receivedIn: 'DRAWER' | 'OTHER'; shiftId: string | null; reason: string; allowAdvance: boolean; canManage: boolean; /** Set when it was sent to the store's wallet or bank account. It never touches the drawer. */ online?: OnlineWayRec | null; /** The entry this one replaces. */ correctionOf?: string }
/** Money a customer pays towards their khata. It is not a sale: it lowers what they owe and, when it is cash, goes into the drawer once. */
export function takePayment(tx: Tx, i: PaymentInput): ReceivableRec {
  if (i.amountMinor <= 0) throw invalid('amountMinor', 'Enter an amount above zero.');
  const c = customerNow(tx, i.customerId); if (!c?.active) throw invalid('customerId', 'That customer is no longer available.'); const owed = creditBalance(tx, c.id);
  if (i.amountMinor > Math.max(0, owed) && !i.allowAdvance) throw conflict('KHATA_ADVANCE', owed > 0 ? `${c.name} owes ${formatMoney(owed, tx.state.settings!.currency.decimals)}. The rest would be kept as an advance.` : `${c.name} owes nothing. This would be kept as an advance.`, { balanceMinor: owed });
  const online = i.online ?? null; const where = online ? 'OTHER' : i.receivedIn; let shiftId = i.shiftId;
  if (where === 'OTHER' && !online && !i.canManage) throw new AppError(403, 'FORBIDDEN', 'Only an admin can record a payment that did not go into the drawer.');
  if (where === 'OTHER' && !online && !i.reason.trim()) throw invalid('reason', 'Say how it was paid, such as bank transfer.');
  // An online payment at the till is listed with the shift it came in on, so it can be checked against the phone.
  if (online) { if (!i.canManage) { if (!shiftId) throw invalid('shiftId', 'Open a shift first.'); requireOpenShift(tx, shiftId); } else if (shiftId && tx.get('shifts', shiftId)?.status !== 'OPEN') shiftId = null; } else if (where === 'OTHER') shiftId = null;
  const id = newId('kht'); const number = tx.docNumber('KHT');
  if (where === 'DRAWER') { if (!i.shiftId) throw invalid('shiftId', 'Open a shift to put this cash in the drawer.'); requireOpenShift(tx, i.shiftId); postDrawer(tx, i.shiftId, 'COLLECTION', i.amountMinor, id, number, 'Khata payment'); }
  tx.audit('khata.payment', c.id, number, { amountMinor: i.amountMinor, receivedIn: where, ...(online ? { via: online.via } : {}) });
  return postReceivable(tx, c.id, { id, number, type: 'PAYMENT', amountMinor: -i.amountMinor, docType: 'KHATA', docId: id, receivedIn: where, ...(online ? { online } : {}), shiftId, reason: i.reason.trim(), ...(i.correctionOf ? { correctionOf: i.correctionOf } : {}) });
}
/** An amount owed from before the app was used, or a correction. Above zero the customer owes more. */
export function adjustKhata(tx: Tx, i: { customerId: string; type: 'OPENING' | 'ADJUST'; amountMinor: number; reason: string; /** What it was for. Stock does not change. */ productId?: string | null; /** The entry this one replaces. */ instead?: ReceivableRec }): ReceivableRec {
  const c = customerNow(tx, i.customerId); if (!c?.active) throw invalid('customerId', 'That customer is no longer available.'); if (!i.reason.trim()) throw invalid('reason', 'Give a reason.');
  if (i.type === 'OPENING') { const all = khataOf(tx.state, c.id); if (all.some((e) => e.type === 'OPENING' && !e.reversalOf && e.id !== i.instead?.id && !all.some((x) => x.reversalOf === e.id))) throw conflict('OPENING_EXISTS', `${c.name} already has an old balance. Edit that entry instead.`); }
  const p = i.productId ? tx.must('products', i.productId, 'Product') : null; const id = newId('kht'); const number = tx.docNumber('KHT'); tx.audit(i.type === 'OPENING' ? 'khata.opening' : 'khata.adjust', c.id, number, { amountMinor: i.amountMinor, reason: i.reason, ...(p ? { product: p.name } : {}) });
  return postReceivable(tx, c.id, { id, number, type: i.type, amountMinor: i.amountMinor, docType: 'KHATA', docId: id, dueOn: i.amountMinor > 0 ? (i.instead?.dueOn ?? dueFrom(tx)) : null, reason: i.reason.trim(), ...(p ? { productId: p.id, productName: p.name } : {}), ...(i.instead ? { correctionOf: i.instead.id } : {}) });
}
/** The shift an entry came in on, while it is still open. */
const stillOpen = (tx: Tx, e: ReceivableRec) => (e.shiftId && tx.get('shifts', e.shiftId)?.status === 'OPEN' ? e.shiftId : null);
/** Delete a payment, an old balance or a correction. */
export function reverseKhata(tx: Tx, entryId: string, shiftId: string | null, reason: string): ReceivableRec {
  const e = tx.must('receivables', entryId, 'Khata entry'); if (!reason.trim()) throw invalid('reason', 'Give a reason.');
  if (e.docType !== 'KHATA') throw conflict('USE_RETURN', 'This entry belongs to a receipt.'); if (e.reversalOf) throw conflict('IS_REVERSAL', 'This entry only cancels another one.');
  const c = customerNow(tx, e.customerId)!; if (khataOf(tx.state, c.id).some((x) => x.reversalOf === e.id)) throw conflict('ALREADY_REVERSED', 'This entry was already deleted.');
  const id = newId('kht'); const number = tx.docNumber('KHT');
  if (e.receivedIn === 'DRAWER') {
    if (!shiftId) throw invalid('shiftId', 'Open a shift to take the cash back out of the drawer.'); requireOpenShift(tx, shiftId);
    if (-e.amountMinor > shiftSummary(tx, shiftId).expectedMinor) throw conflict('DRAWER_SHORT', 'There is not that much cash in the drawer.'); postDrawer(tx, shiftId, 'COLLECTION', e.amountMinor, id, number, `Reversal of ${e.number}`);
  }
  tx.audit('khata.reverse', c.id, number, { of: e.number, reason });
  return postReceivable(tx, c.id, { id, number, type: e.type, amountMinor: -e.amountMinor, docType: 'KHATA', docId: id, receivedIn: e.receivedIn, ...(e.online ? { online: e.online } : {}), shiftId: e.receivedIn === 'DRAWER' ? shiftId : e.online ? stillOpen(tx, e) : null, reason: reason.trim(), reversalOf: e.id, ...(e.productId ? { productId: e.productId, productName: e.productName ?? '' } : {}) });
}

/** Deletes goods from a khata: whatever has not come back yet goes back to stock, and its full price comes off the khata. No cash moves. */
export function undoKhataSale(tx: Tx, entryId: string, reason: string): ReceivableRec {
  const e = tx.must('receivables', entryId, 'Khata entry'); if (e.type !== 'SALE' || !e.saleId) throw conflict('NOT_GOODS', 'This entry has no goods.'); const c = customerNow(tx, e.customerId)!; if (khataOf(tx.state, c.id).some((x) => x.reversalOf === e.id)) throw conflict('ALREADY_REVERSED', 'This entry was already deleted.');
  const sale = tx.must('sales', e.saleId, 'Receipt'); const back = returnedSoFar(tx, sale); if (sale.exchangeId || (tx.state.returnsBySale.get(sale.id) ?? []).some((r) => tx.get('returns', r)!.exchangeId)) throw conflict('USE_RETURN', `${sale.number} is part of an exchange. Take the goods back at the till instead.`);
  const lines = sale.lines.flatMap((l) => { const b = back.get(l.id)!; return l.qty > b.qty ? [{ saleLineId: l.id, qty: l.qty - b.qty, disposition: 'sellable' as const, serials: l.serials.filter((x) => !b.serials.includes(x)) }] : []; }); if (!lines.length) throw conflict('ALREADY_REVERSED', `All goods of ${sale.number} came back already.`);
  tx.audit('khata.reverse', c.id, sale.number, { of: e.number, reason }); const r = postReturn(tx, { saleId: sale.id, lines, reason, registerId: OFFICE, shiftId: null, approvals: [], canApprove: true, undoes: e.id }); for (const x of tx.changes.values()) if (x.t === 'receivables' && (x.r as ReceivableRec).docId === r.id) return x.r as ReceivableRec;
  throw conflict('NOTHING_OWED', 'The goods that are left had no price, so there is nothing to take off the khata.');
}
/** Deletes one entry, whatever it is. */
export const deleteEntry = (tx: Tx, entryId: string, shiftId: string | null, reason: string) => (tx.must('receivables', entryId, 'Khata entry').type === 'SALE' ? undoKhataSale(tx, entryId, reason) : reverseKhata(tx, entryId, shiftId, reason));
/** Writes a payment, an old balance or a correction again with the right details. The wrong version is cancelled and the new one stands in its place. */
export function editEntry(tx: Tx, i: { entryId: string; amountMinor: number; note: string; receivedIn: 'DRAWER' | 'OTHER' | null; online: OnlineWayRec | null; productId: string | null; shiftId: string | null; reason: string }): ReceivableRec {
  const e = tx.must('receivables', i.entryId, 'Khata entry'); if (e.docType !== 'KHATA') throw conflict('USE_GOODS', 'Edit the goods of this entry instead.'); if (e.reversalOf) throw conflict('IS_REVERSAL', 'This entry only cancels another one.'); if (khataOf(tx.state, customerNow(tx, e.customerId)!.id).some((x) => x.reversalOf === e.id)) throw conflict('ALREADY_REVERSED', 'This entry was already deleted.');
  // The new cash is counted in first, so only the difference has to be in the drawer.
  const online = i.online ?? (i.receivedIn ? null : (e.online ?? null));
  const next = e.type === 'PAYMENT' ? takePayment(tx, { customerId: e.customerId, amountMinor: -i.amountMinor, receivedIn: i.receivedIn ?? e.receivedIn ?? 'OTHER', online, shiftId: online ? (stillOpen(tx, e) ?? i.shiftId) : i.shiftId, reason: i.note, allowAdvance: true, canManage: true, correctionOf: e.id }) : adjustKhata(tx, { customerId: e.customerId, type: e.type === 'OPENING' ? 'OPENING' : 'ADJUST', amountMinor: i.amountMinor, reason: i.note, productId: i.productId, instead: e });
  reverseKhata(tx, e.id, i.shiftId, i.reason); return next;
}
/** Deletes a whole khata that was a mistake: every entry in it is cancelled and its goods go back to stock. The customer stays. */
export function deleteKhata(tx: Tx, i: { customerId: string; no: number; shiftId: string | null; reason: string }): number {
  const c = customerNow(tx, i.customerId); if (!c?.active) throw invalid('customerId', 'That customer is no longer available.'); if (!i.reason.trim()) throw invalid('reason', 'Give a reason.'); const part = khataParts(c, khataOf(tx.state, c.id)).find((k) => k.no === i.no); if (!part) throw notFound('Khata');
  // Payments with the most cash first would need the most in the drawer, so take them in the order they came.
  let n = 0; for (const e of part.entries) { if (e.type === 'RETURN') continue; if (e.type === 'SALE' && ![...returnedSoFar(tx, tx.must('sales', e.saleId!, 'Receipt'))].some(([id, b]) => b.qty < tx.get('sales', e.saleId!)!.lines.find((l) => l.id === id)!.qty)) continue; deleteEntry(tx, e.id, i.shiftId, i.reason); n++; }
  if (!n) throw conflict('KHATA_EMPTY', `Khata ${i.no} of ${c.name} has nothing to delete.`); tx.audit('khata.delete', c.id, `Khata ${i.no}`, { entries: n, reason: i.reason });
  if (i.no > 1 && i.no === khataNoOf(c)) tx.update('customers', c, { khatas: c.khatas!.slice(0, -1) }); return n;
}

export interface KhataState { customer: Rec<'customers'>; balanceMinor: number; overdueMinor: number; bills: OpenBill[]; oldestDue: string | null; lastPaidAt: string | null }
export function khataState(s: State, c: Rec<'customers'>, today: string): KhataState {
  const all = khataOf(s, c.id); const { bills } = openBills(all, today); const gone = cancelled(all); const byId = new Map(all.map((e) => [e.id, e])); const paid = all.findLast((e) => e.type === 'PAYMENT' && !gone.has(e.id));
  return { customer: c, balanceMinor: creditBalance(s, c.id), overdueMinor: bills.reduce((a, b) => a + (b.lateDays > 0 ? b.openMinor : 0), 0), bills, oldestDue: bills.reduce<string | null>((a, b) => (b.entry.dueOn && (!a || b.entry.dueOn < a) ? b.entry.dueOn : a), null), lastPaidAt: paid ? firstOf(byId, paid).at : null };
}
/** Goods taken on khata, item by item, less what came back since. Amounts entered by hand count when they name a product. */
export interface TakenLine { entry: ReceivableRec; line: SaleLineRec | null; variantId: string | null; productId: string; qty: number; totalMinor: number }
export function* takenOn(s: State, entries: ReceivableRec[]): Generator<TakenLine> {
  const undone = new Set(entries.flatMap((e) => (e.reversalOf ? [e.reversalOf] : [])));
  for (const e of entries) {
    if (e.productId && !e.reversalOf && !undone.has(e.id)) yield { entry: e, line: null, variantId: null, productId: e.productId, qty: 0, totalMinor: e.amountMinor };
    if (e.type !== 'SALE' || !e.saleId) continue; const back = new Map<string, { qty: number; total: number }>();
    for (const r of s.returnsBySale.get(e.saleId) ?? []) for (const l of s.get('returns', r)!.lines) { const b = back.get(l.saleLineId) ?? { qty: 0, total: 0 }; back.set(l.saleLineId, { qty: b.qty + l.qty, total: b.total + l.totalMinor }); }
    for (const l of s.get('sales', e.saleId)!.lines) { const b = back.get(l.id); const qty = l.qty - (b?.qty ?? 0); if (qty > 0) yield { entry: e, line: l, variantId: l.variantId, productId: l.productId, qty, totalMinor: l.totalMinor - (b?.total ?? 0) }; }
  }
}
/** Everyone with a khata, including those who owe nothing now, but not those whose khata was deleted. */
export function* khataCustomers(s: State): Generator<Rec<'customers'>> { const seen = new Set<string>(); for (const id of s.creditByCustomer.keys()) { const c = customerNow(s, id); if (!c || seen.has(c.id)) continue; seen.add(c.id); const all = khataOf(s, c.id); if (cancelled(all).size < all.length) yield c; } }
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
