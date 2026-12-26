import { z } from 'zod';
import { CartLine, conflict, denied, invalid, notFound, type CartRec, type CustomerBrief, type KhataItem, type KhataProduct, type KhataRow, type KhataSlip, type KhataTaken, type KhataView, type Quote, type ReceivableRec } from '@pos/contracts';
import { OFFICE, Tx, adjustKhata, availableOf, creditBalance, creditLimitOf, customerNow, deleteEntry, deleteKhata, editEntry, firstOf, joinKhata, khataCustomers, khataNoOf, khataOf, khataParts, khataState, khataTotals, openBills, postSale, priceCart, returnedSoFar, stamp, startKhata, takePayment, takenOn, undoKhataSale, type KhataState, type State } from '@pos/domain';
import type { Ctx, Router } from '../http.ts';
import { adminVariant, pageOf } from '../services/catalog.ts';
import { paging } from './catalog.ts';
import { Online } from './selling.ts';

type AnyCtx = Ctx<unknown, unknown>;
const mask = (p: string) => (p.length > 4 ? `${'•'.repeat(Math.min(6, p.length - 4))}${p.slice(-4)}` : p);
/** What the till may know about a customer. Phone numbers are masked for cashiers. */
export const customerBrief = (c: AnyCtx, id: string): CustomerBrief => {
  const s = c.state; const x = s.get('customers', id)!; const owes = c.can('credit.use');
  return { id: x.id, name: x.name, phone: c.can('customer.manage') ? x.phone : mask(x.phone), priceList: s.settings!.priceLists.find((l) => l.id === x.priceListId)?.name ?? null, balanceMinor: owes ? creditBalance(s, x.id) : 0, limitMinor: owes ? creditLimitOf(s, x) : 0, khataNo: owes ? khataNoOf(x) : 1 };
};
/** By name, or by at least four digits of the phone number. */
export const customerMatches = (words: string, x: { name: string; phone: string }) => { const q = words.trim().toLowerCase(); const digits = q.replace(/\D/g, ''); return !q || x.name.toLowerCase().includes(q) || (digits.length >= 4 && x.phone.replace(/\D/g, '').includes(digits)); };
const LINES = 200; const ITEMS = 6; const PRODUCTS = 300; const DELETED = 50;

export function khataRoutes(r: Router) {
  const today = (s: State) => stamp(new Date(), s.settings!.timeZone).businessDate;
  const row = (c: AnyCtx, k: KhataState, taken: KhataTaken | null): KhataRow => ({ ...customerBrief(c, k.customer.id), overdueMinor: k.overdueMinor, oldestDue: k.oldestDue, lastPaidAt: k.lastPaidAt, taken });
  /** How much of one product a customer took on khata and did not bring back. */
  const tookOf = (s: State, id: string, productId: string): KhataTaken | null => {
    let t = null as KhataTaken | null; for (const x of takenOn(s, khataOf(s, id))) if (x.productId === productId) t = { qty: (t?.qty ?? 0) + x.qty, scale: x.line?.scale ?? t?.scale ?? 0, unit: x.line?.unit ?? t?.unit ?? 'piece', totalMinor: (t?.totalMinor ?? 0) + x.totalMinor, lastAt: t && t.lastAt > x.entry.at ? t.lastAt : x.entry.at }; return t;
  };
  /** Whether anything of a receipt is still with the customer. */
  const goodsLeft = (s: State, saleId: string) => { const sale = s.get('sales', saleId)!; const back = returnedSoFar({ state: s }, sale); return sale.lines.some((l) => l.qty > back.get(l.id)!.qty); };
  const goodsOf = (s: State, e: ReceivableRec): KhataItem[] => {
    const lines = e.type === 'SALE' ? s.get('sales', e.docId)?.lines : e.type === 'RETURN' ? s.get('returns', e.docId)?.lines : null; const sold = e.type === 'RETURN' ? s.get('sales', e.saleId ?? '')?.lines : null;
    if (!lines) return e.productName ? [{ name: e.productName, optionText: '', qty: 0, scale: 0, unit: 'piece', boxQty: null, totalMinor: Math.abs(e.amountMinor) }] : [];
    return lines.map((l) => ({ name: l.productName, optionText: l.optionText, qty: l.qty, scale: l.scale, unit: 'unit' in l ? l.unit : (sold?.find((x) => x.id === l.saleLineId)?.unit ?? 'piece'), boxQty: 'boxQty' in l ? (l.boxQty ?? null) : null, totalMinor: l.totalMinor }));
  };
  const productsOf = (s: State, entries: ReceivableRec[], byId: Map<string, ReceivableRec>, loc: string): KhataProduct[] => {
    const out = new Map<string, KhataProduct>();
    for (const x of takenOn(s, entries)) { const k = x.variantId ?? x.productId; const at = firstOf(byId, x.entry).at; const o = out.get(k); if (o) { o.qty += x.qty; o.totalMinor += x.totalMinor; if (at > o.lastAt) o.lastAt = at; } else out.set(k, { variantId: x.variantId, sku: x.line?.sku ?? '', name: x.line?.productName ?? x.entry.productName ?? '', optionText: x.line?.optionText ?? '', qty: x.qty, scale: x.line?.scale ?? 0, unit: x.line?.unit ?? 'piece', totalMinor: x.totalMinor, lastAt: at, inStock: x.variantId && s.get('variants', x.variantId) ? availableOf(s, x.variantId, loc) : null }); }
    return [...out.values()].sort((a, b) => (a.lastAt < b.lastAt ? 1 : a.lastAt > b.lastAt ? -1 : a.name.localeCompare(b.name) || a.optionText.localeCompare(b.optionText)));
  };
  const who = (c: AnyCtx) => { const x = customerNow(c.state, c.param('id')); if (!x?.active) throw notFound('Customer'); return x; };
  const slip = (c: AnyCtx, id: string): KhataSlip => {
    const s = c.state; const e = s.get('receivables', id); if (!e) throw notFound('Khata entry'); const store = s.settings!.store;
    return { id: e.id, number: e.number, at: e.at, type: e.type, amountMinor: e.amountMinor, beforeMinor: e.beforeMinor, receivedIn: e.receivedIn, online: e.online ?? null, reason: e.reason, actorName: e.actorName, customerName: customerNow(s, e.customerId)?.name ?? '', productName: e.productName ?? '', storeName: store.name, storeAddress: store.address, storePhone: store.phone };
  };
  /** One khata of a customer, the newest unless another is asked for. What is owed is always the total. */
  const view = (c: AnyCtx, id: string, want?: number): KhataView => {
    const s = c.state; const all = khataOf(s, id); const byId = new Map(all.map((e) => [e.id, e])); const undo = new Map(all.flatMap((e) => (e.reversalOf ? [[e.reversalOf, e] as const] : []))); const next = new Set(all.map((e) => e.correctionOf)); const { bills } = openBills(all, today(s)); const parts = khataParts(customerNow(s, id)!, all); const at = want === undefined ? parts.at(-1)! : parts.find((k) => k.no === want); if (!at) throw notFound('Khata');
    const inside = new Map(parts.flatMap((k) => k.entries.map((e) => [e.id, k.no] as const))); const bySale = new Map(all.flatMap((e) => (e.type === 'SALE' && inside.has(e.id) ? [[e.saleId, inside.get(e.id)!] as const] : []))); const open = new Map<number, number>(); for (const b of bills) { const no = inside.get(b.entry.id)!; open.set(no, (open.get(no) ?? 0) + b.openMinor); }
    // What came back lowers the khata the goods were on, also when that was an earlier one.
    const taken = new Map<number, number>(); for (const k of parts) for (const e of k.entries) if (e.type !== 'PAYMENT') { const no = (e.type === 'RETURN' ? bySale.get(e.saleId) : undefined) ?? k.no; taken.set(no, (taken.get(no) ?? 0) + e.amountMinor); }
    const goods = (e: ReceivableRec) => { const items = goodsOf(s, e); return { items: items.slice(0, ITEMS), itemCount: items.length }; }; const exchanged = (saleId: string | null) => !!s.get('sales', saleId ?? '')?.exchangeId || (s.returnsBySale.get(saleId ?? '') ?? []).some((x) => s.get('returns', x)!.exchangeId);
    let sum = at.beforeMinor; const lines = at.entries.map((e) => ({ e, balanceMinor: (sum += e.amountMinor) })).reverse(); const products = productsOf(s, at.entries, byId, c.location()); const gone = all.flatMap((e) => { const by = undo.get(e.id); return by && !inside.has(e.id) ? [{ e, by }] : []; }).reverse();
    return {
      customer: customerBrief(c, id), overdueMinor: bills.reduce((a, b) => a + (b.lateDays > 0 ? b.openMinor : 0), 0), no: at.no, beforeMinor: at.beforeMinor,
      khatas: parts.map((k) => ({ no: k.no, startedAt: k.startedAt, byName: k.byName, note: k.note, entries: k.entries.length, takenMinor: taken.get(k.no) ?? 0, openMinor: open.get(k.no) ?? 0 })),
      lines: lines.slice(0, LINES).map(({ e, balanceMinor }) => { const old = e.correctionOf ? byId.get(e.correctionOf) : undefined; const left = e.type === 'SALE' && !undo.has(e.id) && !exchanged(e.saleId) && goodsLeft(s, e.saleId!); return { id: e.id, number: e.number, at: firstOf(byId, e).at, type: e.type, amountMinor: e.amountMinor, balanceMinor, dueOn: e.dueOn, reason: e.reason, actorName: e.actorName, receivedIn: e.receivedIn, online: e.online ?? null, saleId: e.saleId, reversalOf: e.reversalOf, edit: e.docType === 'KHATA' ? 'AMOUNT' : left ? 'GOODS' : null, productId: e.productId ?? null, was: old ? { amountMinor: old.amountMinor, byName: e.actorName, at: e.at } : null, ...goods(e) }; }), more: Math.max(0, lines.length - LINES),
      deleted: gone.slice(0, DELETED).map(({ e, by }) => ({ id: e.id, number: e.number, at: firstOf(byId, e).at, type: e.type, receivedIn: e.receivedIn, online: e.online ?? null, saleId: e.saleId, amountMinor: e.amountMinor, deletedAt: by.at, byName: by.actorName, reason: by.reason, edited: next.has(e.id), ...goods(e) })),
      bills: bills.filter((b) => inside.get(b.entry.id) === at.no).map((b) => ({ id: b.entry.id, number: b.entry.number, at: firstOf(byId, b.entry).at, amountMinor: b.entry.amountMinor, openMinor: b.openMinor, dueOn: b.entry.dueOn, lateDays: b.lateDays, saleId: b.entry.saleId })), products: products.slice(0, PRODUCTS), moreProducts: Math.max(0, products.length - PRODUCTS),
    };
  };

  r.get('/khata', { summary: 'Customers with a khata, the largest debt first, or those who took one product on khata. Phone numbers are masked for cashiers', perm: 'credit.use', query: z.object({ q: z.string().max(100).default(''), show: z.enum(['owing', 'overdue', 'advance', 'all']).default('owing'), productId: z.string().optional(), ...paging }) }, (c) => {
    const s = c.state; const day = today(s); const { show, q, productId } = c.query; const rows: KhataState[] = []; const took = new Map<string, KhataTaken>(); const product = productId ? s.get('products', productId) : null; if (productId && !product) throw notFound('Product');
    for (const x of khataCustomers(s)) { if (!x.active || !customerMatches(q, x)) continue; if (product) { const t = tookOf(s, x.id, product.id); if (!t) continue; took.set(x.id, t); } const k = khataState(s, x, day); if (show === 'owing' ? k.balanceMinor > 0 : show === 'overdue' ? k.overdueMinor > 0 : show === 'advance' ? k.balanceMinor < 0 : true) rows.push(k); }
    rows.sort((a, b) => b.balanceMinor - a.balanceMinor || a.customer.name.localeCompare(b.customer.name)); const p = pageOf(rows, c.query.page, c.query.pageSize);
    return { ...p, items: p.items.map((k) => row(c as AnyCtx, k, took.get(k.customer.id) ?? null)), product: product ? { id: product.id, name: product.name } : null, totals: c.can('credit.manage') ? khataTotals(s, day) : null };
  });
  r.get('/khata/:id', { summary: 'The khata of one customer: what is open, the goods they took, and every entry with the balance after it. `khata` asks for an earlier one', perm: 'credit.use', query: z.object({ khata: z.coerce.number().int().min(1).optional() }) }, (c) => view(c as AnyCtx, who(c as AnyCtx).id, c.query.khata));
  r.get('/khata/entries/:id', { summary: 'One khata entry, for printing', perm: 'credit.use' }, (c) => slip(c as AnyCtx, c.param('id')));
  r.post('/khata/:id/payments', { summary: 'Take a payment towards a khata. It lowers what is owed and is not a sale', perm: 'credit.use', idem: true, op: 'khata.payment', body: z.object({ amountMinor: z.number().int().positive('Enter an amount above zero.').max(100_000_000_000), receivedIn: z.enum(['DRAWER', 'OTHER']).default('DRAWER'), online: Online.nullable().default(null), shiftId: z.string().nullable().default(null), reason: z.string().trim().max(300).default(''), allowAdvance: z.boolean().default(false) }) }, async (c) => {
    const id = who(c as AnyCtx).id; if ((c.body.online || c.body.receivedIn === 'DRAWER') && c.body.shiftId && c.state.get('shifts', c.body.shiftId)?.registerId !== c.register()) throw conflict('WRONG_REGISTER', 'Use the register you are signed in on.');
    const out = await c.write((tx) => ({ entryId: takePayment(tx, { ...c.body, customerId: id, canManage: c.can('credit.manage') }).id })); return { slip: slip(c as AnyCtx, out.entryId), khata: view(c as AnyCtx, id) };
  });
  r.post('/khata/:id/entries', { summary: 'Record an old balance from before the app was used, or a correction. Above zero the customer owes more', perm: 'credit.manage', idem: true, op: 'khata.adjust', body: z.object({ type: z.enum(['OPENING', 'ADJUST']), amountMinor: z.number().int().min(-100_000_000_000).max(100_000_000_000).refine((n) => n !== 0, 'Enter an amount.'), reason: z.string().trim().min(3, 'Give a reason.').max(300), productId: z.string().nullable().default(null) }) }, async (c) => {
    const id = who(c as AnyCtx).id; await c.write((tx) => ({ entryId: adjustKhata(tx, { ...c.body, customerId: id }).id })); return view(c as AnyCtx, id);
  });
  r.post('/khata/:id/start', { summary: 'Start another khata for this customer when the one in use is full. What they owe does not change; new entries go on the new khata', perm: 'credit.use', idem: true, op: 'khata.start', body: z.object({ note: z.string().trim().max(200).default(''), limitMinor: z.number().int().min(0).max(100_000_000_000).nullable().optional() }) }, async (c) => {
    const id = who(c as AnyCtx).id; await c.write((tx) => ({ no: khataNoOf(startKhata(tx, { ...c.body, customerId: id, canManage: c.can('credit.manage') })) })); return view(c as AnyCtx, id);
  });
  r.post('/khata/:id/join', { summary: 'Undo the newest khata. Its entries go back to the one before', perm: 'credit.manage', idem: true, op: 'khata.join', body: z.object({}) }, async (c) => {
    const id = who(c as AnyCtx).id; await c.write((tx) => ({ no: khataNoOf(joinKhata(tx, id)) })); return view(c as AnyCtx, id);
  });

  /* ---------- Goods given on khata from the back office ---------- */
  const Goods = { lines: z.array(CartLine).min(1, 'Add a product.').max(500), note: z.string().trim().max(300).default(''), locationId: z.string().optional(), replaces: z.string().nullable().default(null) }; const cart = (id: string, b: { lines: CartRec['lines']; note: string }): CartRec => ({ lines: b.lines, customerId: id, coupon: null, orderDiscount: null, reason: '', note: b.note });
  /** The goods entry that is being edited, when it belongs to this customer. */
  const wrong = (c: AnyCtx, id: string, entryId: string | null) => { if (!entryId) return null; const e = c.state.get('receivables', entryId); if (!e || customerNow(c.state, e.customerId)?.id !== id) throw notFound('Khata entry'); return e; };
  r.post('/khata/:id/goods/quote', { summary: 'Total goods before they go on a khata, with what is in stock. `replaces` names the entry that is being edited; its goods count as back in stock', perm: 'credit.manage', body: z.object(Goods) }, (c): Quote => { const id = who(c as AnyCtx).id; const old = wrong(c as AnyCtx, id, c.body.replaces); let on: State | Tx = c.state; if (old) { on = new Tx(c.state, c.actor); undoKhataSale(on, old.id, 'Edit'); } return priceCart(on, cart(id, c.body), { now: new Date(), locationId: c.location(c.body.locationId), canOverride: c.can('price.override') }); });
  r.post('/khata/:id/goods', { summary: 'Give goods on khata without a till, or put right goods given before. It is a sale: stock goes down, the khata goes up, and no cash moves', perm: 'credit.manage', idem: true, op: 'khata.goods', body: z.object({ ...Goods, fingerprint: z.string(), totalMinor: z.number().int().positive('There is nothing to put on the khata.') }) }, async (c) => {
    const id = who(c as AnyCtx).id; const locationId = c.location(c.body.locationId); if (c.body.lines.some((l) => l.discount || l.overrideMinor !== null || l.feeMinor)) throw invalid('lines', 'Discounts and changed prices are given at the till.');
    const old = wrong(c as AnyCtx, id, c.body.replaces); const out = await c.write((tx) => { if (old) undoKhataSale(tx, old.id, 'Edited'); return { saleId: postSale(tx, { ...(old ? { corrects: old.id } : {}), cart: cart(id, c.body), fingerprint: c.body.fingerprint, registerId: OFFICE, shiftId: null, locationId, cashReceivedMinor: null, creditMinor: c.body.totalMinor, canCredit: true, approvals: [], canOverride: c.can('price.override') }).sale.id }; }); const sale = c.state.get('sales', out.saleId)!;
    return { sale: { id: sale.id, number: sale.number, totalMinor: sale.totals.totalMinor }, khata: view(c as AnyCtx, id) };
  });
  r.post('/khata/entries/:id/reverse', { summary: 'Delete one entry with a linked one that cancels it. Goods go back to stock; cash comes back out of the drawer', perm: 'credit.manage', idem: true, op: 'khata.reverse', body: z.object({ reason: z.string().trim().min(3, 'Give a reason.').max(300), shiftId: z.string().nullable().default(null) }) }, async (c) => {
    const e = c.state.get('receivables', c.param('id')); if (!e) throw notFound('Khata entry'); const x = customerNow(c.state, e.customerId); if (!x) throw denied('This customer no longer exists.');
    await c.write((tx) => ({ entryId: deleteEntry(tx, e.id, c.body.shiftId, c.body.reason).id })); return view(c as AnyCtx, x.id);
  });
  r.post('/khata/entries/:id/edit', { summary: 'Put right the amount or details of a payment, an old balance or a correction. The new version stands in its place and the wrong one is kept as deleted', perm: 'credit.manage', idem: true, op: 'khata.edit', body: z.object({ amountMinor: z.number().int().min(-100_000_000_000).max(100_000_000_000).refine((n) => n !== 0, 'Enter an amount.'), note: z.string().trim().max(300).default(''), receivedIn: z.enum(['DRAWER', 'OTHER']).nullable().default(null), online: Online.nullable().default(null), productId: z.string().nullable().default(null), shiftId: z.string().nullable().default(null), reason: z.string().trim().max(300).default('Edited') }) }, async (c) => {
    const e = c.state.get('receivables', c.param('id')); if (!e) throw notFound('Khata entry'); const x = customerNow(c.state, e.customerId); if (!x) throw denied('This customer no longer exists.');
    await c.write((tx) => ({ entryId: editEntry(tx, { ...c.body, reason: c.body.reason || 'Edited', entryId: e.id }).id })); return view(c as AnyCtx, x.id);
  });
  r.get('/khata/entries/:id/goods', { summary: 'The goods of one entry that have not come back, ready to edit', perm: 'credit.manage' }, (c) => {
    const s = c.state; const e = s.get('receivables', c.param('id')); const sale = e?.type === 'SALE' ? s.get('sales', e.saleId ?? '') : null; if (!e || !sale) throw notFound('Khata entry'); const back = returnedSoFar({ state: s }, sale); let totalMinor = 0;
    const lines = sale.lines.flatMap((l) => { const b = back.get(l.id)!; const qty = l.qty - b.qty; if (!qty) return []; totalMinor += l.totalMinor - b.totalMinor; return [{ item: adminVariant(s, l.variantId, sale.locationId), qty, box: !!l.boxQty && qty % l.boxQty === 0 }]; });
    return { entryId: e.id, number: sale.number, note: sale.note, locationId: sale.locationId, totalMinor, /** Paid at once at the till. It stays with the customer's khata as money received. */ paidMinor: sale.totals.totalMinor - (sale.credit?.amountMinor ?? 0), lines };
  });
  r.post('/khata/:id/delete', { summary: 'Delete a whole khata that was a mistake. Every entry is cancelled and the goods go back to stock; the customer stays', perm: 'credit.manage', idem: true, op: 'khata.delete', body: z.object({ khata: z.number().int().min(1), reason: z.string().trim().min(3, 'Give a reason.').max(300), shiftId: z.string().nullable().default(null) }) }, async (c) => {
    const id = who(c as AnyCtx).id; await c.write((tx) => ({ entries: deleteKhata(tx, { customerId: id, no: c.body.khata, shiftId: c.body.shiftId, reason: c.body.reason }) })); return view(c as AnyCtx, id);
  });
}
