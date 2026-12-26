import { allocate, cleanText, comboKeyOf, conflict, invalid, mulDiv, normKey, type Rec, type StockState } from '@pos/contracts';
import { addVariant, resolveOptions } from './catalog.ts';
import { balanceId } from './state.ts';
import { addLot, addSerials, balanceOf, extend, postStock, productOf, scaleOf, takeLots, takeSerials } from './stock.ts';
import { postDrawer, requireOpenShift } from './selling.ts';
import { creditBalance, customerIds } from './credit.ts';
import { shiftSummary } from './shifts.ts';
import { newId, type Tx } from './tx.ts';

/* ---------- Adjustments ---------- */
export interface AdjustInput { variantId: string; locationId: string; qty: number; kind: 'ADJUST' | 'WRITE_OFF' | 'RECLASSIFY'; state?: StockState; toState?: StockState; reason: string; unitCostMinor?: number; serials?: string[]; lotCode?: string; expiry?: string | null }
const SERIAL_STATE = { sellable: 'IN_STOCK', damaged: 'DAMAGED', quarantine: 'QUARANTINE' } as const;
export function adjustStock(tx: Tx, i: AdjustInput, doc?: { id: string; no: string; type: Rec<'movements'>['type'] }) {
  const v = tx.must('variants', i.variantId, 'Item'); const p = productOf(tx, v.id); const state = i.state ?? 'sellable';
  tx.must('locations', i.locationId, 'Location');
  if (!i.reason.trim()) throw invalid('reason', 'Give a reason for the change.');
  if (v.components.length) throw invalid('variantId', `${v.sku} is a bundle. Adjust its components instead.`);
  if (!i.qty) throw invalid('qty', 'Enter a quantity.');
  const id = doc?.id ?? newId('adj'); const no = doc?.no ?? tx.docNumber('ADJ'); const base = { variantId: v.id, locationId: i.locationId, docType: doc?.type ?? 'ADJUST', docId: id, docNo: no, reason: i.reason };
  if (i.kind === 'RECLASSIFY') {
    const to = i.toState ?? 'damaged'; if (to === state) throw invalid('toState', 'Choose a different stock state.');
    if (i.qty < 0) throw invalid('qty', 'Enter a quantity above zero.');
    if (p.tracking === 'SERIAL') takeSerials(tx, v.id, i.qty, i.serials ?? [], { status: [SERIAL_STATE[state]], locationId: i.locationId }, { status: SERIAL_STATE[to] });
    if (p.tracking === 'LOT') { if (state === 'sellable') takeLots(tx, v.id, i.locationId, i.qty, true); else addLot(tx, v.id, i.locationId, i.lotCode ?? '', i.expiry ?? null, i.qty); }
    const value = postStock(tx, { ...base, state, qty: -i.qty, type: 'RECLASSIFY', serials: i.serials }); postStock(tx, { ...base, state: to, qty: i.qty, valueMinor: value, type: 'RECLASSIFY', serials: i.serials });
  } else {
    const qty = i.kind === 'WRITE_OFF' ? -Math.abs(i.qty) : i.qty; let lotId: string | undefined;
    if (p.tracking === 'SERIAL') { if (qty > 0) addSerials(tx, v.id, i.locationId, qty, i.serials ?? []); else takeSerials(tx, v.id, -qty, i.serials ?? [], { status: [SERIAL_STATE[state]], locationId: i.locationId }, { status: 'REMOVED', locationId: null }); }
    if (p.tracking === 'LOT' && state === 'sellable') { if (qty > 0) lotId = addLot(tx, v.id, i.locationId, i.lotCode ?? '', i.expiry ?? null, qty); else takeLots(tx, v.id, i.locationId, -qty, true); }
    const bal = balanceOf(tx, v.id, i.locationId)[state];
    // Found stock comes in at today's carrying cost, or the reference cost when there is none on hand.
    const value = qty > 0 ? (i.unitCostMinor !== undefined ? extend(i.unitCostMinor, qty, scaleOf(tx, v.id)) : bal.q > 0 ? mulDiv(bal.v, qty, bal.q) : extend(v.costMinor, qty, scaleOf(tx, v.id))) : undefined;
    postStock(tx, { ...base, state, qty, valueMinor: value, type: doc?.type ?? i.kind, serials: i.serials, lotId });
  }
  if (!doc) tx.audit(`stock.${i.kind.toLowerCase()}`, v.id, v.sku, { document: no, qty: i.qty, state, ...(i.toState ? { toState: i.toState } : {}), reason: i.reason, location: i.locationId });
  return { id, number: no };
}

/* ---------- Counts ---------- */
export function startCount(tx: Tx, i: { locationId: string; variantIds: string[]; blind: boolean; note: string }) {
  tx.must('locations', i.locationId, 'Location'); if (!i.variantIds.length) throw invalid('variantIds', 'Choose at least one item to count.');
  const number = tx.docNumber('CNT');
  const c = tx.put('counts', { id: newId('cnt'), number, locationId: i.locationId, status: 'OPEN', blind: i.blind, note: i.note, createdBy: tx.actor.name, postedAt: null, ...tx.fresh(),
    lines: i.variantIds.map((variantId) => { const v = tx.must('variants', variantId, 'Item'); if (v.components.length) throw invalid('variantIds', `${v.sku} is a bundle and holds no stock.`); const b = balanceOf(tx, variantId, i.locationId); return { variantId, expectedQty: b.sellable.q, expectedVersion: b.stockVersion, counted: null, reason: '' }; }) });
  tx.audit('count.start', c.id, number, { items: c.lines.length }); return c;
}
export function recordCounts(tx: Tx, id: string, entries: { variantId: string; counted: number | null; reason?: string; recount?: boolean }[]) {
  const c = tx.must('counts', id, 'Count'); if (c.status !== 'OPEN') throw conflict('COUNT_CLOSED', 'This count is already finished.');
  const by = new Map(entries.map((e) => [e.variantId, e])); const known = new Set(c.lines.map((l) => l.variantId));
  const lines = c.lines.map((l) => {
    const e = by.get(l.variantId); if (!e) return l;
    // A recount takes a fresh snapshot, because the shelf moved since the first one.
    const snap = e.recount ? balanceOf(tx, l.variantId, c.locationId) : null;
    return { ...l, counted: e.counted, reason: e.reason ?? l.reason, ...(snap ? { expectedQty: snap.sellable.q, expectedVersion: snap.stockVersion } : {}) };
  });
  for (const e of entries) if (!known.has(e.variantId)) { const v = tx.must('variants', e.variantId, 'Item'); if (v.components.length) continue; const b = balanceOf(tx, e.variantId, c.locationId); lines.push({ variantId: e.variantId, expectedQty: b.sellable.q, expectedVersion: b.stockVersion, counted: e.counted, reason: e.reason ?? '' }); }
  return tx.update('counts', c, { lines });
}
export function postCount(tx: Tx, id: string, defaultReason: string) {
  const c = tx.must('counts', id, 'Count'); if (c.status !== 'OPEN') throw conflict('COUNT_CLOSED', 'This count is already finished.');
  const counted = c.lines.filter((l) => l.counted !== null); if (!counted.length) throw invalid('lines', 'Nothing has been counted yet.');
  const stale = counted.filter((l) => balanceOf(tx, l.variantId, c.locationId).stockVersion !== l.expectedVersion);
  if (stale.length) throw conflict('COUNT_STALE', `${stale.length} item${stale.length === 1 ? '' : 's'} sold, arrived or moved during the count. Recount ${stale.length === 1 ? 'it' : 'them'} before posting.`, { variantIds: stale.map((l) => l.variantId), skus: stale.map((l) => tx.get('variants', l.variantId)!.sku) });
  let changed = 0; let net = 0;
  for (const l of counted) {
    const diff = l.counted! - l.expectedQty; if (!diff) continue;
    if (productOf(tx, l.variantId).tracking !== 'NONE') throw conflict('COUNT_TRACKED', `${tx.get('variants', l.variantId)!.sku} is serial or lot tracked. Correct it with an adjustment that names the units.`);
    adjustStock(tx, { variantId: l.variantId, locationId: c.locationId, qty: diff, kind: 'ADJUST', reason: l.reason || defaultReason || `Stock count ${c.number}` }, { id: c.id, no: c.number, type: 'COUNT' }); changed++; net += diff;
  }
  tx.audit('count.post', c.id, c.number, { counted: counted.length, changed, netUnits: net });
  return { count: tx.update('counts', c, { status: 'POSTED', postedAt: tx.stamp.at }), changed, net };
}

/* ---------- Transfers ---------- */
export interface TransferLineIn { variantId: string; qty: number; serials?: string[] }
export function dispatchTransfer(tx: Tx, i: { fromId: string; toId: string; lines: TransferLineIn[]; note: string }) {
  if (i.fromId === i.toId) throw invalid('toId', 'Choose two different locations.');
  tx.must('locations', i.fromId, 'Location'); const to = tx.must('locations', i.toId, 'Location'); if (!to.active) throw conflict('LOCATION_INACTIVE', `${to.name} is switched off.`);
  if (!i.lines.length) throw invalid('lines', 'Add at least one item.'); if (new Set(i.lines.map((l) => l.variantId)).size !== i.lines.length) throw invalid('lines', 'Combine repeated items into one line.');
  const id = newId('trf'); const number = tx.docNumber('TRF');
  const lines = i.lines.map((l) => {
    const v = tx.must('variants', l.variantId, 'Item'); if (v.components.length) throw invalid('lines', `${v.sku} is a bundle. Transfer its components.`); if (l.qty <= 0) throw invalid('lines', `Enter a quantity for ${v.sku}.`);
    const lineId = newId('tl'); const p = productOf(tx, l.variantId); let lots: { lotCode: string; expiry: string | null; qty: number }[] = [];
    if (p.tracking === 'SERIAL') takeSerials(tx, l.variantId, l.qty, l.serials ?? [], { status: ['IN_STOCK'], locationId: i.fromId }, { status: 'IN_TRANSIT', locationId: null });
    if (p.tracking === 'LOT') lots = takeLots(tx, l.variantId, i.fromId, l.qty, true).map((x) => ({ lotCode: x.lotCode, expiry: tx.get('lots', x.lotId)!.expiry, qty: x.qty }));
    const valueMinor = postStock(tx, { variantId: l.variantId, locationId: i.fromId, qty: -l.qty, type: 'TRANSFER_OUT', docType: 'TRANSFER', docId: id, docNo: number, lineId, serials: l.serials, reason: `To ${to.name}` });
    return { id: lineId, variantId: l.variantId, qty: l.qty, received: 0, valueMinor, receivedValueMinor: 0, serials: l.serials ?? [], receivedSerials: [], lots };
  });
  tx.audit('transfer.dispatch', id, number, { from: i.fromId, to: i.toId, lines: lines.length });
  return tx.put('transfers', { id, number, fromId: i.fromId, toId: i.toId, status: 'IN_TRANSIT', note: i.note, sentBy: tx.actor.name, lines, ...tx.fresh() });
}
export function receiveTransfer(tx: Tx, id: string, received: { lineId: string; qty: number; serials?: string[] }[]) {
  const t = tx.must('transfers', id, 'Transfer'); if (t.status === 'RECEIVED') throw conflict('TRANSFER_DONE', 'This transfer is already fully received.');
  const by = new Map(received.filter((r) => r.qty > 0).map((r) => [r.lineId, r])); if (!by.size) throw invalid('lines', 'Enter what arrived.');
  const lines = t.lines.map((l) => {
    const r = by.get(l.id); if (!r) return l; const left = l.qty - l.received; const v = tx.get('variants', l.variantId)!;
    if (r.qty > left) throw conflict('OVER_RECEIPT', `${v.sku}: only ${left} still in transit.`);
    const serials = r.serials ?? [];
    if (productOf(tx, l.variantId).tracking === 'SERIAL') { if (serials.some((s) => !l.serials.some((x) => normKey(x) === normKey(s)))) throw conflict('SERIAL_UNKNOWN', 'A serial number is not part of this transfer.'); takeSerials(tx, l.variantId, r.qty, serials, { status: ['IN_TRANSIT'] }, { status: 'IN_STOCK', locationId: t.toId }); }
    let lq = r.qty; let skip = l.received; for (const lot of l.lots) { const open = Math.max(0, lot.qty - skip); skip = Math.max(0, skip - lot.qty); const q = Math.min(open, lq); if (q) { addLot(tx, l.variantId, t.toId, lot.lotCode, lot.expiry, q); lq -= q; } }
    const cum = mulDiv(l.valueMinor, l.received + r.qty, l.qty); const value = cum - l.receivedValueMinor;
    postStock(tx, { variantId: l.variantId, locationId: t.toId, qty: r.qty, valueMinor: value, type: 'TRANSFER_IN', docType: 'TRANSFER', docId: id, docNo: t.number, lineId: l.id, serials, reason: `From ${tx.get('locations', t.fromId)!.name}` });
    return { ...l, received: l.received + r.qty, receivedValueMinor: cum, receivedSerials: [...l.receivedSerials, ...serials] };
  });
  tx.audit('transfer.receive', id, t.number, { units: [...by.values()].reduce((a, r) => a + r.qty, 0) });
  return tx.update('transfers', t, { lines, status: lines.every((l) => l.received === l.qty) ? 'RECEIVED' : 'PARTIAL' });
}

/* ---------- Purchasing ---------- */
export function saveSupplier(tx: Tx, id: string | null, i: { name: string; contact: string; phone: string; email: string; address: string; terms: string; leadDays: number; active: boolean }) {
  const name = cleanText(i.name); const norm = normKey(name); if (!name) throw invalid('name', 'Enter the supplier name.');
  const dup = tx.state.supplierByNorm.get(norm); if (dup && dup !== id) throw conflict('SUPPLIER_EXISTS', `${name} is already a supplier.`);
  const s = id ? tx.update('suppliers', tx.must('suppliers', id, 'Supplier'), { ...i, name, norm }) : tx.put('suppliers', { id: newId('sup'), ...i, name, norm, ...tx.fresh() });
  tx.audit(id ? 'supplier.update' : 'supplier.create', s.id, name); return s;
}
/** An order can name an item the store already has, or one it is buying for the first time, such as a new color. */
export interface OrderLine { variantId?: string | undefined; newItem?: { productId: string; options: Record<string, string>; priceMinor?: number | null | undefined } | undefined; qty: number; unitCostMinor: number }
/** New items are made together with the order, with no stock. A combination that exists after all is ordered as it is. */
function orderItems(tx: Tx, lines: OrderLine[]) {
  const made = new Map<string, number>(); const out = new Map<string, { variantId: string; qty: number; unitCostMinor: number }>();
  for (const [k, l] of lines.entries()) {
    let id = l.variantId ?? '';
    if (l.newItem) {
      const p = tx.must('products', l.newItem.productId, 'Product'); if (!p.active) throw conflict('INACTIVE_PRODUCT', `${p.name} is archived. Reactivate it before ordering.`);
      const known = tx.comboOwner(p.id, comboKeyOf(resolveOptions(tx, p, l.newItem.options)));
      if (known && !tx.get('variants', known)!.active) throw conflict('ITEM_ARCHIVED', `${tx.get('variants', known)!.sku} is archived. Reactivate it before ordering.`);
      id = known ?? addVariant(tx, p, { options: l.newItem.options, priceMinor: l.newItem.priceMinor ?? null, costMinor: l.unitCostMinor || null }).id; if (!known) made.set(p.id, (made.get(p.id) ?? 0) + 1);
    }
    const same = out.get(id); if (!same) { out.set(id, { variantId: id, qty: l.qty, unitCostMinor: l.unitCostMinor }); continue; }
    if (!l.newItem || same.unitCostMinor !== l.unitCostMinor) throw invalid(`lines.${k}`, `${tx.get('variants', id)?.sku ?? 'An item'} is on this order twice. Combine repeated items into one line.`);
    same.qty += l.qty;
  }
  for (const [pid, items] of made) tx.audit('variant.create', pid, tx.get('products', pid)!.code, { items, from: 'purchase order' });
  return [...out.values()];
}
export function savePurchaseOrder(tx: Tx, id: string | null, i: { supplierId: string; locationId: string; note: string; expectedOn: string | null; lines: OrderLine[] }) {
  const sup = tx.must('suppliers', i.supplierId, 'Supplier'); if (!sup.active) throw conflict('SUPPLIER_INACTIVE', `${sup.name} is archived.`);
  tx.must('locations', i.locationId, 'Location'); if (!i.lines.length) throw invalid('lines', 'Add at least one item.');
  if (id && tx.must('purchaseOrders', id, 'Purchase order').status !== 'DRAFT') throw conflict('PO_LOCKED', 'Only a draft order can be edited.');
  const lines = orderItems(tx, i.lines).map((l) => { const v = tx.must('variants', l.variantId, 'Item'); if (v.components.length) throw invalid('lines', `${v.sku} is a bundle. Order its components.`); return { id: newId('pl'), variantId: l.variantId, qty: l.qty, accepted: 0, rejected: 0, unitCostMinor: l.unitCostMinor }; });
  if (id) return tx.update('purchaseOrders', tx.must('purchaseOrders', id, 'Purchase order'), { ...i, lines });
  const number = tx.docNumber('PO'); const po = tx.put('purchaseOrders', { id: newId('po'), number, ...i, status: 'DRAFT', lines, ...tx.fresh() });
  tx.audit('po.create', po.id, number, { supplier: sup.name, lines: lines.length }); return po;
}
export function setPoStatus(tx: Tx, id: string, action: 'ORDER' | 'CANCEL' | 'CLOSE') {
  const po = tx.must('purchaseOrders', id, 'Purchase order');
  const ok = action === 'ORDER' ? po.status === 'DRAFT' : action === 'CANCEL' ? ['DRAFT', 'ORDERED'].includes(po.status) : ['PARTIAL', 'RECEIVED'].includes(po.status);
  if (!ok) throw conflict('PO_STATE', `A ${po.status.toLowerCase()} order cannot be ${action === 'ORDER' ? 'placed' : action === 'CANCEL' ? 'cancelled' : 'closed'}.`);
  tx.audit(`po.${action.toLowerCase()}`, id, po.number); return tx.update('purchaseOrders', po, { status: action === 'ORDER' ? 'ORDERED' : action === 'CANCEL' ? 'CANCELLED' : 'CLOSED' });
}
export interface ReceiveLine { poLineId: string; accepted: number; rejected: number; rejectReason?: string; unitCostMinor?: number; serials?: string[]; lotCode?: string; expiry?: string | null }
export function receivePurchase(tx: Tx, id: string, i: { supplierDoc: string; freightMinor: number; lines: ReceiveLine[]; allowOver: boolean }) {
  const po = tx.must('purchaseOrders', id, 'Purchase order'); if (!['ORDERED', 'PARTIAL'].includes(po.status)) throw conflict('PO_STATE', `This order is ${po.status.toLowerCase()} and cannot be received.`);
  const doc = cleanText(i.supplierDoc); if (!doc) throw invalid('supplierDoc', "Enter the supplier's invoice or delivery number.");
  if (tx.state.supplierDocs.has(`${po.supplierId}|${normKey(doc)}`)) throw conflict('RECEIPT_EXISTS', `Delivery ${doc} from this supplier was already received.`);
  const active = i.lines.filter((l) => l.accepted > 0 || l.rejected > 0); if (!active.length) throw invalid('lines', 'Enter what arrived.');
  const rid = newId('grn'); const number = tx.docNumber('GRN'); const prep = active.map((r) => { const l = po.lines.find((x) => x.id === r.poLineId); if (!l) throw invalid('lines', 'A line is not on this order.'); return { r, l, unitCostMinor: r.unitCostMinor ?? l.unitCostMinor, goods: extend(r.unitCostMinor ?? l.unitCostMinor, r.accepted, scaleOf(tx, l.variantId)) }; });
  const freight = allocate(i.freightMinor, prep.map((x) => x.goods)); if (i.freightMinor && !freight.some(Boolean)) throw invalid('freightMinor', 'Freight needs at least one accepted item with a cost.');
  const lines = prep.map(({ r, l, unitCostMinor, goods }, k) => {
    const v = tx.get('variants', l.variantId)!; const outstanding = l.qty - l.accepted;
    if (r.accepted > outstanding && !i.allowOver) throw conflict('OVER_RECEIPT', `${v.sku}: ${r.accepted} accepted but only ${outstanding} outstanding. Tick "allow more than ordered" to accept it.`);
    if (r.rejected > 0 && !r.rejectReason?.trim()) throw invalid('rejectReason', `Say why ${r.rejected} of ${v.sku} was rejected.`);
    const landedMinor = goods + freight[k]!; const p = productOf(tx, l.variantId); let lotId: string | undefined;
    if (r.accepted > 0) {
      if (p.tracking === 'SERIAL') addSerials(tx, l.variantId, po.locationId, r.accepted, r.serials ?? []);
      if (p.tracking === 'LOT') lotId = addLot(tx, l.variantId, po.locationId, r.lotCode ?? '', r.expiry ?? null, r.accepted);
      postStock(tx, { variantId: l.variantId, locationId: po.locationId, qty: r.accepted, valueMinor: landedMinor, type: 'RECEIPT', docType: 'RECEIPT', docId: rid, docNo: number, lineId: l.id, serials: r.serials, lotId, reason: po.number });
    }
    return { poLineId: l.id, variantId: l.variantId, accepted: r.accepted, rejected: r.rejected, rejectReason: r.rejectReason ?? '', unitCostMinor, landedMinor, serials: r.serials ?? [], lotCode: r.lotCode ?? '', expiry: r.expiry ?? null };
  });
  const poLines = po.lines.map((l) => { const r = active.find((x) => x.poLineId === l.id); return r ? { ...l, accepted: l.accepted + r.accepted, rejected: l.rejected + r.rejected } : l; });
  tx.update('purchaseOrders', po, { lines: poLines, status: poLines.every((l) => l.accepted >= l.qty) ? 'RECEIVED' : 'PARTIAL' });
  tx.audit('po.receive', id, number, { po: po.number, supplierDoc: doc, accepted: active.reduce((a, l) => a + l.accepted, 0), rejected: active.reduce((a, l) => a + l.rejected, 0), freightMinor: i.freightMinor });
  return tx.put('goodsReceipts', { id: rid, number, poId: id, poNumber: po.number, supplierId: po.supplierId, supplierDoc: doc, locationId: po.locationId, freightMinor: i.freightMinor, lines, ...tx.posted() });
}
export function returnToSupplier(tx: Tx, i: { supplierId: string; locationId: string; reason: string; lines: { variantId: string; qty: number; state: StockState; serials?: string[] }[] }) {
  const s = tx.must('suppliers', i.supplierId, 'Supplier'); if (!i.reason.trim()) throw invalid('reason', 'Give a reason.'); if (!i.lines.length) throw invalid('lines', 'Add at least one item.');
  const id = newId('srt'); const number = tx.docNumber('SRT');
  const lines = i.lines.map((l) => {
    const p = productOf(tx, tx.must('variants', l.variantId, 'Item').id);
    if (p.tracking === 'SERIAL') takeSerials(tx, l.variantId, l.qty, l.serials ?? [], { status: [SERIAL_STATE[l.state]], locationId: i.locationId }, { status: 'REMOVED', locationId: null });
    if (p.tracking === 'LOT' && l.state === 'sellable') takeLots(tx, l.variantId, i.locationId, l.qty, true);
    return { variantId: l.variantId, qty: l.qty, state: l.state, serials: l.serials ?? [], valueMinor: postStock(tx, { variantId: l.variantId, locationId: i.locationId, state: l.state, qty: -l.qty, type: 'SUPPLIER_RETURN', docType: 'SUPPLIER_RETURN', docId: id, docNo: number, reason: i.reason, serials: l.serials }) };
  });
  tx.audit('supplier.return', id, number, { supplier: s.name, reason: i.reason }); return tx.put('supplierReturns', { id, number, supplierId: i.supplierId, locationId: i.locationId, lines, reason: i.reason, ...tx.posted() });
}
/** Units still on their way: open purchase orders plus transfers in transit. */
export function incoming(tx: { state: Tx['state'] }, locationId: string) {
  const m = new Map<string, number>(); const add = (k: string, q: number) => { if (q > 0) m.set(k, (m.get(k) ?? 0) + q); };
  for (const po of tx.state.all('purchaseOrders')) if (po.locationId === locationId && ['ORDERED', 'PARTIAL'].includes(po.status)) for (const l of po.lines) add(l.variantId, l.qty - l.accepted);
  for (const t of tx.state.all('transfers')) if (t.toId === locationId && t.status !== 'RECEIVED') for (const l of t.lines) add(l.variantId, l.qty - l.received);
  return m;
}

/* ---------- Expenses ---------- */
export function postExpense(tx: Tx, i: { category: string; payee: string; date: string; amountMinor: number; paidFrom: 'DRAWER' | 'OTHER'; shiftId: string | null; note: string; locationId: string }) {
  if (i.amountMinor <= 0) throw invalid('amountMinor', 'Enter an amount above zero.'); if (!cleanText(i.category)) throw invalid('category', 'Choose a category.');
  const id = newId('exp'); const number = tx.docNumber('EXP');
  if (i.paidFrom === 'DRAWER') {
    if (!i.shiftId) throw invalid('shiftId', 'Open a shift to pay an expense from the drawer.'); requireOpenShift(tx, i.shiftId);
    if (i.amountMinor > shiftSummary(tx, i.shiftId).expectedMinor) throw conflict('DRAWER_SHORT', 'There is not that much cash in the drawer.');
    postDrawer(tx, i.shiftId, 'EXPENSE', -i.amountMinor, id, number, `${i.category}${i.payee ? `: ${i.payee}` : ''}`);
  }
  tx.audit('expense.post', id, number, { category: i.category, amountMinor: i.amountMinor, paidFrom: i.paidFrom });
  return tx.put('expenses', { id, number, ...i, category: cleanText(i.category), shiftId: i.paidFrom === 'DRAWER' ? i.shiftId : null, reversalOf: null, ...tx.posted() });
}
export function reverseExpense(tx: Tx, id: string, shiftId: string | null, reason: string) {
  const e = tx.must('expenses', id, 'Expense'); if (e.reversalOf) throw conflict('IS_REVERSAL', 'This entry is itself a reversal.'); if (!reason.trim()) throw invalid('reason', 'Give a reason.');
  for (const x of tx.state.all('expenses')) if (x.reversalOf === id) throw conflict('ALREADY_REVERSED', 'This expense was already reversed.');
  const rid = newId('exp'); const number = tx.docNumber('EXP');
  if (e.paidFrom === 'DRAWER') { if (!shiftId) throw invalid('shiftId', 'Open a shift to put the cash back in the drawer.'); requireOpenShift(tx, shiftId); postDrawer(tx, shiftId, 'EXPENSE', e.amountMinor, rid, number, `Reversal of ${e.number}`); }
  tx.audit('expense.reverse', rid, number, { of: e.number, reason });
  return tx.put('expenses', { ...e, id: rid, number, amountMinor: -e.amountMinor, shiftId: e.paidFrom === 'DRAWER' ? shiftId : null, date: tx.stamp.businessDate, note: reason, reversalOf: id, ...tx.posted() });
}

/* ---------- Customers ---------- */
export function saveCustomer(tx: Tx, id: string | null, i: { name: string; phone: string; email: string; address: string; notes: string; priceListId: string | null; marketingConsent: boolean; creditLimitMinor?: number | null }) {
  const name = cleanText(i.name); if (!name) throw invalid('name', 'Enter a name.'); if (i.priceListId && !tx.state.settings!.priceLists.some((p) => p.id === i.priceListId)) throw invalid('priceListId', 'Choose a price list from Settings.');
  const c = id ? tx.update('customers', tx.must('customers', id, 'Customer'), { ...i, name }) : tx.put('customers', { id: newId('cus'), ...i, name, active: true, mergedInto: null, ...tx.fresh() });
  tx.audit(id ? 'customer.update' : 'customer.create', c.id, 'Customer'); return c;
}
/** Remove personal details but keep the sales they are attached to. Whoever still owes, or paid in advance, has to be settled first. */
export function anonymizeCustomer(tx: Tx, id: string) {
  tx.must('customers', id, 'Customer'); if (creditBalance(tx, id)) throw conflict('KHATA_OPEN', 'This customer still has an open khata. Settle it to zero first.'); tx.audit('customer.anonymize', id, 'Customer');
  for (const x of customerIds(tx.state, id)) tx.update('customers', tx.get('customers', x)!, { ...(tx.get('customers', x)!.khatas ? { khatas: tx.get('customers', x)!.khatas!.map((k) => ({ ...k, note: '' })) } : {}), name: `Removed customer ${x.slice(-5)}`, phone: '', email: '', address: '', notes: '', marketingConsent: false, active: false });
}
/** The receipts and the khata of the duplicate count for the one that stays. */
export function mergeCustomers(tx: Tx, keepId: string, fromId: string) {
  if (keepId === fromId) throw invalid('fromId', 'Choose two different customers.'); const keep = tx.must('customers', keepId, 'Customer'); const from = tx.must('customers', fromId, 'Customer');
  if (!keep.active || !from.active) throw conflict('CUSTOMER_GONE', 'One of these customers was already merged or removed.');
  tx.audit('customer.merge', keepId, 'Customer', { from: fromId }); tx.update('customers', from, { active: false, mergedInto: keepId });
  const khatas = keep.khatas ?? from.khatas; return tx.update('customers', keep, { ...(khatas ? { khatas } : {}), phone: keep.phone || from.phone, email: keep.email || from.email, address: keep.address || from.address });
}
export const locationStock = (tx: Tx, variantId: string) => [...tx.state.tables.locations.values()].map((l) => ({ location: l, balance: tx.get('balances', balanceId(variantId, l.id)) }));
