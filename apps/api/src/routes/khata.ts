import { z } from 'zod';
import { conflict, denied, notFound, type CustomerBrief, type KhataRow, type KhataSlip, type KhataView } from '@pos/contracts';
import { adjustKhata, creditBalance, creditLimitOf, customerNow, khataCustomers, khataOf, khataState, khataTotals, openBills, reverseKhata, stamp, takePayment, type KhataState, type State } from '@pos/domain';
import type { Ctx, Router } from '../http.ts';
import { pageOf } from '../services/catalog.ts';
import { paging } from './catalog.ts';

type AnyCtx = Ctx<unknown, unknown>;
const mask = (p: string) => (p.length > 4 ? `${'•'.repeat(Math.min(6, p.length - 4))}${p.slice(-4)}` : p);
/** What the till may know about a customer. Phone numbers are masked for cashiers. */
export const customerBrief = (c: AnyCtx, id: string): CustomerBrief => {
  const s = c.state; const x = s.get('customers', id)!; const owes = c.can('credit.use');
  return { id: x.id, name: x.name, phone: c.can('customer.manage') ? x.phone : mask(x.phone), priceList: s.settings!.priceLists.find((l) => l.id === x.priceListId)?.name ?? null, balanceMinor: owes ? creditBalance(s, x.id) : 0, limitMinor: owes ? creditLimitOf(s, x) : 0 };
};
/** By name, or by at least four digits of the phone number. */
export const customerMatches = (words: string, x: { name: string; phone: string }) => { const q = words.trim().toLowerCase(); const digits = q.replace(/\D/g, ''); return !q || x.name.toLowerCase().includes(q) || (digits.length >= 4 && x.phone.replace(/\D/g, '').includes(digits)); };
const LINES = 200;

export function khataRoutes(r: Router) {
  const today = (s: State) => stamp(new Date(), s.settings!.timeZone).businessDate;
  const row = (c: AnyCtx, k: KhataState): KhataRow => ({ ...customerBrief(c, k.customer.id), overdueMinor: k.overdueMinor, oldestDue: k.oldestDue, lastPaidAt: k.lastPaidAt });
  const who = (c: AnyCtx) => { const x = customerNow(c.state, c.param('id')); if (!x?.active) throw notFound('Customer'); return x; };
  const slip = (c: AnyCtx, id: string): KhataSlip => {
    const s = c.state; const e = s.get('receivables', id); if (!e) throw notFound('Khata entry'); const store = s.settings!.store;
    return { id: e.id, number: e.number, at: e.at, type: e.type, amountMinor: e.amountMinor, beforeMinor: e.beforeMinor, receivedIn: e.receivedIn, reason: e.reason, actorName: e.actorName, customerName: customerNow(s, e.customerId)?.name ?? '', storeName: store.name, storeAddress: store.address, storePhone: store.phone };
  };
  const view = (c: AnyCtx, id: string): KhataView => {
    const s = c.state; const all = khataOf(s, id); const day = today(s); const undone = new Set(all.map((e) => e.reversalOf)); const { bills } = openBills(all, day); let sum = 0;
    const lines = all.map((e) => ({ id: e.id, number: e.number, at: e.at, type: e.type, amountMinor: e.amountMinor, balanceMinor: (sum += e.amountMinor), dueOn: e.dueOn, reason: e.reason, actorName: e.actorName, receivedIn: e.receivedIn, saleId: e.saleId, reversalOf: e.reversalOf, reversed: undone.has(e.id) })).reverse();
    return { customer: customerBrief(c, id), overdueMinor: bills.reduce((a, b) => a + (b.lateDays > 0 ? b.openMinor : 0), 0), lines: lines.slice(0, LINES), more: Math.max(0, lines.length - LINES), bills: bills.map((b) => ({ id: b.entry.id, number: b.entry.number, at: b.entry.at, amountMinor: b.entry.amountMinor, openMinor: b.openMinor, dueOn: b.entry.dueOn, lateDays: b.lateDays, saleId: b.entry.saleId })) };
  };

  r.get('/khata', { summary: 'Customers with a khata, the largest debt first. Phone numbers are masked for cashiers', perm: 'credit.use', query: z.object({ q: z.string().max(100).default(''), show: z.enum(['owing', 'overdue', 'advance', 'all']).default('owing'), ...paging }) }, (c) => {
    const s = c.state; const day = today(s); const { show, q } = c.query; const rows: KhataState[] = [];
    for (const x of khataCustomers(s)) { if (!x.active || !customerMatches(q, x)) continue; const k = khataState(s, x, day); if (show === 'owing' ? k.balanceMinor > 0 : show === 'overdue' ? k.overdueMinor > 0 : show === 'advance' ? k.balanceMinor < 0 : true) rows.push(k); }
    rows.sort((a, b) => b.balanceMinor - a.balanceMinor || a.customer.name.localeCompare(b.customer.name)); const p = pageOf(rows, c.query.page, c.query.pageSize);
    return { ...p, items: p.items.map((k) => row(c as AnyCtx, k)), totals: c.can('credit.manage') ? khataTotals(s, day) : null };
  });
  r.get('/khata/:id', { summary: 'The khata of one customer: what is open, and every entry with the balance after it', perm: 'credit.use' }, (c) => view(c as AnyCtx, who(c as AnyCtx).id));
  r.get('/khata/entries/:id', { summary: 'One khata entry, for printing', perm: 'credit.use' }, (c) => slip(c as AnyCtx, c.param('id')));
  r.post('/khata/:id/payments', { summary: 'Take a payment towards a khata. It lowers what is owed and is not a sale', perm: 'credit.use', idem: true, op: 'khata.payment', body: z.object({ amountMinor: z.number().int().positive('Enter an amount above zero.').max(100_000_000_000), receivedIn: z.enum(['DRAWER', 'OTHER']).default('DRAWER'), shiftId: z.string().nullable().default(null), reason: z.string().trim().max(300).default(''), allowAdvance: z.boolean().default(false) }) }, async (c) => {
    const id = who(c as AnyCtx).id; if (c.body.receivedIn === 'DRAWER' && c.body.shiftId && c.state.get('shifts', c.body.shiftId)?.registerId !== c.register()) throw conflict('WRONG_REGISTER', 'Use the register you are signed in on.');
    const out = await c.write((tx) => ({ entryId: takePayment(tx, { ...c.body, customerId: id, canManage: c.can('credit.manage') }).id })); return { slip: slip(c as AnyCtx, out.entryId), khata: view(c as AnyCtx, id) };
  });
  r.post('/khata/:id/entries', { summary: 'Record an old balance from before the app was used, or a correction. Above zero the customer owes more', perm: 'credit.manage', idem: true, op: 'khata.adjust', body: z.object({ type: z.enum(['OPENING', 'ADJUST']), amountMinor: z.number().int().min(-100_000_000_000).max(100_000_000_000).refine((n) => n !== 0, 'Enter an amount.'), reason: z.string().trim().min(3, 'Give a reason.').max(300) }) }, async (c) => {
    const id = who(c as AnyCtx).id; await c.write((tx) => ({ entryId: adjustKhata(tx, { ...c.body, customerId: id }).id })); return view(c as AnyCtx, id);
  });
  r.post('/khata/entries/:id/reverse', { summary: 'Undo a payment, an old balance or a correction with a linked entry', perm: 'credit.manage', idem: true, op: 'khata.reverse', body: z.object({ reason: z.string().trim().min(3, 'Give a reason.').max(300), shiftId: z.string().nullable().default(null) }) }, async (c) => {
    const e = c.state.get('receivables', c.param('id')); if (!e) throw notFound('Khata entry'); const x = customerNow(c.state, e.customerId); if (!x) throw denied('This customer no longer exists.');
    await c.write((tx) => ({ entryId: reverseKhata(tx, e.id, c.body.shiftId, c.body.reason).id })); return view(c as AnyCtx, x.id);
  });
}
