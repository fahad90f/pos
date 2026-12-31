import { conflict, invalid, mulDiv, normKey, type BalanceRec, type Rec, type StockState } from '@pos/contracts';
import { availableOf, balanceId, type View } from './state.ts';
import { newId, type Tx } from './tx.ts';
import { addDays } from './time.ts';

export const unitOf = (view: View, code: string) => view.state.settings?.units.find((u) => u.code === code) ?? { code: 'piece', label: 'Piece', scale: 0, step: 1 };
export const productOf = (view: View, variantId: string) => view.get('products', view.get('variants', variantId)!.productId)!;
export const scaleOf = (view: View, variantId: string) => unitOf(view, productOf(view, variantId).unit).scale;
/** Value of a scaled quantity at a price per whole unit. */
export const extend = (unitMinor: number, qty: number, scale: number) => mulDiv(unitMinor, qty, 10 ** scale);

export function emptyBalance(tx: Tx, variantId: string, locationId: string): BalanceRec {
  return { id: balanceId(variantId, locationId), variantId, locationId, sellable: { q: 0, v: 0 }, damaged: { q: 0, v: 0 }, quarantine: { q: 0, v: 0 }, reorderLevel: 0, targetLevel: 0, stockVersion: 0, version: 0, updatedAt: tx.stamp.at };
}
export const balanceOf = (tx: Tx, variantId: string, locationId: string) => tx.get('balances', balanceId(variantId, locationId)) ?? emptyBalance(tx, variantId, locationId);

/** Weighted-average cost of issuing `q` units. The last unit takes whatever value is left, so nothing is stranded. */
export const issueValue = (b: { q: number; v: number }, q: number) => (q === b.q ? b.v : mulDiv(b.v, q, b.q));

/**
 * The value that goes with a quantity: none for nothing, and never the opposite sign. Stock can only be below zero after two copies of the
 * shop were joined, when the same last piece was sold on both. What is then left over is taken out with a movement of its own.
 */
export const settledValue = (q: number, v: number) => (q === 0 || (v !== 0 && v > 0 !== q > 0) ? 0 : v);

export interface PostInput {
  variantId: string; locationId: string; state?: StockState; qty: number; valueMinor?: number;
  type: Rec<'movements'>['type']; docType: string; docId: string; docNo: string; lineId?: string | null; reason?: string; serials?: string[]; lotId?: string;
}
/** The only way stock changes: append a movement and move the balance projection with it. Returns the value moved (positive). */
export function postStock(tx: Tx, i: PostInput): number {
  const state = i.state ?? 'sellable';
  if (i.qty === 0) return 0;
  const bal = balanceOf(tx, i.variantId, i.locationId);
  const bucket = bal[state];
  if (i.qty < 0 && bucket.q + i.qty < 0) {
    const v = tx.get('variants', i.variantId)!;
    throw conflict('INSUFFICIENT_STOCK', `${v.sku}: only ${Math.max(0, bucket.q)} ${state} available, ${-i.qty} requested.`, { variantId: i.variantId, sku: v.sku, available: Math.max(0, bucket.q), requested: -i.qty });
  }
  const value = i.qty > 0 ? (i.valueMinor ?? 0) : (i.valueMinor ?? issueValue(bucket, -i.qty));
  const got = { q: bucket.q + i.qty, v: bucket.v + (i.qty > 0 ? value : -value) }; const next = { q: got.q, v: settledValue(got.q, got.v) };
  // Only a bucket that was below zero can have something left over. Anywhere else it would be a mistake in this program.
  if (next.v !== got.v && bucket.q >= 0 && bucket.v >= 0) throw new Error(`stock value would not reconcile for ${bal.id}`);
  tx.put('balances', { ...bal, [state]: next, stockVersion: bal.stockVersion + 1, version: bal.version + 1, updatedAt: tx.stamp.at });
  tx.put('movements', {
    id: newId('mv'), variantId: i.variantId, locationId: i.locationId, state, qty: i.qty, valueMinor: i.qty > 0 ? value : -value, type: i.type, docType: i.docType, docId: i.docId, docNo: i.docNo,
    lineId: i.lineId ?? null, reason: i.reason ?? '', ...(i.serials?.length ? { serials: i.serials } : {}), ...(i.lotId ? { lotId: i.lotId } : {}), ...tx.posted(),
  });
  if (next.v !== got.v) tx.put('movements', { id: newId('mv'), variantId: i.variantId, locationId: i.locationId, state, qty: 0, valueMinor: next.v - got.v, type: 'ADJUST', docType: i.docType, docId: i.docId, docNo: i.docNo, lineId: null, reason: 'Value put right after stock was below zero', ...tx.posted() });
  return value;
}

export const serialId = (variantId: string, serial: string) => `${variantId}#${normKey(serial)}`;
export const lotIdOf = (variantId: string, locationId: string, lotCode: string) => `${variantId}@${locationId}#${normKey(lotCode)}`;

/** Require exactly one valid serial per unit and move each into its next state. */
export function takeSerials(tx: Tx, variantId: string, qty: number, serials: string[], from: { status: Rec<'serials'>['status'][]; locationId?: string }, to: Partial<Rec<'serials'>>) {
  const v = tx.get('variants', variantId)!;
  const keys = new Set(serials.map(normKey));
  if (serials.length !== qty || keys.size !== qty) throw invalid('serials', `${v.sku} is serial tracked: enter ${qty} different serial number${qty === 1 ? '' : 's'}.`);
  for (const s of serials) {
    const rec = tx.get('serials', serialId(variantId, s));
    if (!rec) throw conflict('SERIAL_UNKNOWN', `Serial ${s} is not on record for ${v.sku}.`);
    if (!from.status.includes(rec.status) || (from.locationId && rec.locationId !== from.locationId)) throw conflict('SERIAL_UNAVAILABLE', `Serial ${s} of ${v.sku} is ${rec.status.toLowerCase().replace('_', ' ')} and cannot be used here.`);
    tx.put('serials', { ...rec, ...to, updatedAt: tx.stamp.at });
  }
}
export function addSerials(tx: Tx, variantId: string, locationId: string, qty: number, serials: string[]) {
  const v = tx.get('variants', variantId)!;
  if (serials.length !== qty || new Set(serials.map(normKey)).size !== qty) throw invalid('serials', `${v.sku} is serial tracked: enter ${qty} different serial numbers.`);
  for (const s of serials) {
    const id = serialId(variantId, s); const rec = tx.get('serials', id);
    if (rec && rec.status !== 'REMOVED') throw conflict('SERIAL_EXISTS', `Serial ${s} of ${v.sku} is already on record.`);
    tx.put('serials', { id, variantId, serial: s.trim(), status: 'IN_STOCK', locationId, saleId: null, updatedAt: tx.stamp.at });
  }
}
export function addLot(tx: Tx, variantId: string, locationId: string, lotCode: string, expiry: string | null, qty: number) {
  if (!lotCode.trim()) throw invalid('lotCode', `${tx.get('variants', variantId)!.sku} is lot tracked: enter a lot code.`);
  const id = lotIdOf(variantId, locationId, lotCode); const rec = tx.get('lots', id);
  if (rec && expiry && rec.expiry !== expiry) throw conflict('LOT_EXPIRY', `Lot ${lotCode} is already recorded with expiry ${rec.expiry ?? 'none'}.`);
  tx.put('lots', { id, variantId, locationId, lotCode: lotCode.trim(), expiry: rec?.expiry ?? expiry, qty: (rec?.qty ?? 0) + qty, updatedAt: tx.stamp.at });
  return id;
}
/** Earliest usable expiry first. Expired lots are skipped, so running out of fresh stock blocks the sale. */
export function takeLots(tx: Tx, variantId: string, locationId: string, qty: number, allowExpired = false) {
  const today = tx.stamp.businessDate; const block = tx.state.settings!.catalog.blockExpired && !allowExpired;
  const lots = [...(tx.state.lotsByVariant.get(variantId) ?? [])].map((id) => tx.get('lots', id)!).filter((l) => l.locationId === locationId && l.qty > 0 && !(block && l.expiry && l.expiry < today))
    .sort((a, b) => (a.expiry ?? '9999').localeCompare(b.expiry ?? '9999') || a.lotCode.localeCompare(b.lotCode));
  const out: { lotId: string; lotCode: string; qty: number }[] = []; let left = qty;
  for (const l of lots) {
    if (!left) break;
    const q = Math.min(left, l.qty); left -= q;
    tx.put('lots', { ...l, qty: l.qty - q, updatedAt: tx.stamp.at });
    out.push({ lotId: l.id, lotCode: l.lotCode, qty: q });
  }
  if (left) throw conflict('LOT_UNAVAILABLE', `${tx.get('variants', variantId)!.sku}: not enough unexpired stock in any lot.`);
  return out;
}
export const expiringLots = (view: View, today: string, days: number) => [...view.state.all('lots')].filter((l) => l.qty > 0 && l.expiry && l.expiry <= addDays(today, days)).sort((a, b) => a.expiry!.localeCompare(b.expiry!));

/** Sum what a cart needs of each stocked item, opening bundles into components. */
export function demandOf(view: View, lines: { variantId: string; qty: number }[]): Map<string, number> {
  const need = new Map<string, number>();
  const add = (id: string, q: number) => {
    const v = view.get('variants', id);
    if (v?.components.length) for (const c of v.components) add(c.variantId, c.qty * q);
    else need.set(id, (need.get(id) ?? 0) + q);
  };
  for (const l of lines) add(l.variantId, l.qty);
  return need;
}
export function shortages(view: View, lines: { variantId: string; qty: number }[], locationId: string) {
  const out: { variantId: string; sku: string; available: number; requested: number }[] = [];
  for (const [id, requested] of demandOf(view, lines)) {
    const available = availableOf(view, id, locationId);
    if (available < requested) out.push({ variantId: id, sku: view.get('variants', id)?.sku ?? id, available, requested });
  }
  return out;
}

/** Recompute every balance from the movement history. Used by verification, restore and tests. */
export function reconcileStock(view: View): string[] {
  const sum = new Map<string, Record<StockState, { q: number; v: number }>>();
  for (const m of view.state.all('movements')) {
    const k = balanceId(m.variantId, m.locationId);
    let s = sum.get(k); if (!s) sum.set(k, (s = { sellable: { q: 0, v: 0 }, damaged: { q: 0, v: 0 }, quarantine: { q: 0, v: 0 } }));
    s[m.state].q += m.qty; s[m.state].v += m.valueMinor;
  }
  const bad: string[] = [];
  for (const b of view.state.all('balances')) {
    const s = sum.get(b.id); sum.delete(b.id);
    for (const k of ['sellable', 'damaged', 'quarantine'] as const) if ((s?.[k].q ?? 0) !== b[k].q || (s?.[k].v ?? 0) !== b[k].v) bad.push(`${b.id} ${k}: balance ${b[k].q}/${b[k].v}, movements ${s?.[k].q ?? 0}/${s?.[k].v ?? 0}`);
  }
  for (const k of sum.keys()) bad.push(`${k}: movements without a balance`);
  return bad;
}
