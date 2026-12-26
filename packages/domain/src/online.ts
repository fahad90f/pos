import { ONLINE_VIA, type OnlineViaT } from '@pos/contracts';
import { customerNow } from './credit.ts';
import type { State } from './state.ts';

/** Money that went straight to or from the store's own wallet or bank account. It was never in the drawer. */
export interface OnlineMove { at: string; businessDate: string; kind: 'Sale' | 'Exchange' | 'Return' | 'Khata payment'; number: string; saleId: string | null; customerName: string; via: OnlineViaT; ref: string; /** Below zero it was sent back. */ amountMinor: number; shiftId: string | null; registerId: string | null; locationId: string | null; actorId: string; actorName: string }
export function* onlineMoves(s: State): Generator<OnlineMove> {
  const who = (x: { at: string; businessDate: string; actorId: string; actorName: string }) => ({ at: x.at, businessDate: x.businessDate, actorId: x.actorId, actorName: x.actorName });
  for (const x of s.all('sales')) if (x.online) yield { ...who(x), ...x.online, kind: 'Sale', number: x.number, saleId: x.id, customerName: x.customerName ?? '', shiftId: x.shiftId, registerId: x.registerId, locationId: x.locationId };
  for (const x of s.all('exchanges')) if (x.online) { const n = s.get('sales', x.newSaleId)!; yield { ...who(x), ...x.online, kind: 'Exchange', number: n.number, saleId: n.id, customerName: n.customerName ?? '', shiftId: n.shiftId, registerId: n.registerId, locationId: n.locationId }; }
  for (const x of s.all('returns')) if (x.online) yield { ...who(x), ...x.online, amountMinor: -x.online.amountMinor, kind: 'Return', number: x.number, saleId: x.saleId, customerName: s.get('sales', x.saleId)?.customerName ?? '', shiftId: x.shiftId, registerId: x.registerId, locationId: x.locationId };
  for (const x of s.all('receivables')) if (x.online) { const at = x.shiftId ? s.get('shifts', x.shiftId) : undefined; yield { ...who(x), ...x.online, amountMinor: -x.amountMinor, kind: 'Khata payment', number: x.number, saleId: null, customerName: customerNow(s, x.customerId)?.name ?? '', shiftId: x.shiftId, registerId: at?.registerId ?? null, locationId: at?.locationId ?? null }; }
}
/** What came in by each way, less what was sent back. Only the ways that were used. */
export function onlineTotals(moves: Iterable<OnlineMove>): { via: OnlineViaT; count: number; amountMinor: number }[] {
  const by = new Map<OnlineViaT, { count: number; amountMinor: number }>(); for (const m of moves) { const t = by.get(m.via) ?? { count: 0, amountMinor: 0 }; by.set(m.via, { count: t.count + 1, amountMinor: t.amountMinor + m.amountMinor }); }
  return ONLINE_VIA.flatMap((via) => { const t = by.get(via); return t ? [{ via, ...t }] : []; });
}
export function* onlineInShift(s: State, shiftId: string): Generator<OnlineMove> { for (const m of onlineMoves(s)) if (m.shiftId === shiftId) yield m; }
