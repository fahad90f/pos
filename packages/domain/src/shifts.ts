import { AppError, conflict, invalid, type ApprovalUseRec, type Rec, type ShiftRec } from '@pos/contracts';
import type { View } from './state.ts';
import { newId, type Tx } from './tx.ts';
import { onlineInShift, onlineTotals } from './online.ts';
import { postDrawer, requireHere, requireOpenShift } from './selling.ts';

export function openShift(tx: Tx, registerId: string, openingMinor: number, countLines: ShiftRec['countLines']): ShiftRec {
  const reg = tx.must('registers', registerId, 'Register');
  if (!reg.active) throw conflict('REGISTER_INACTIVE', 'This register is switched off.');
  requireHere(tx, registerId);
  const open = tx.state.openShiftByRegister.get(registerId);
  if (open) throw conflict('SHIFT_ALREADY_OPEN', `${reg.name} already has an open shift run by ${tx.get('shifts', open)!.operatorName}.`, { shiftId: open });
  const number = tx.docNumber('SHF');
  const s = tx.put('shifts', {
    id: newId('shf'), number, registerId, registerName: reg.name, locationId: reg.locationId, businessDate: tx.stamp.businessDate, openedById: tx.actor.id, openedByName: tx.actor.name, operatorId: tx.actor.id, operatorName: tx.actor.name,
    openingMinor, status: 'OPEN', countedMinor: null, countLines, expectedMinor: null, varianceMinor: null, closedAt: null, closedById: null, closedByName: null, note: '', approvals: [], report: null, ...tx.fresh(),
  });
  postDrawer(tx, s.id, 'OPENING', openingMinor, s.id, number, 'Opening cash');
  tx.audit('shift.open', s.id, number, { register: reg.name, openingMinor });
  return s;
}

export function shiftSummary(view: View, shiftId: string) {
  const by: Record<Rec<'drawer'>['type'], { count: number; amountMinor: number }> = Object.fromEntries((['OPENING', 'SALE', 'REFUND', 'EXCHANGE', 'COLLECTION', 'PAID_IN', 'PAID_OUT', 'DROP', 'EXPENSE'] as const).map((k) => [k, { count: 0, amountMinor: 0 }])) as never;
  let expectedMinor = 0;
  for (const id of view.state.drawerByShift.get(shiftId) ?? []) { const d = view.get('drawer', id)!; by[d.type].count++; by[d.type].amountMinor += d.amountMinor; expectedMinor += d.amountMinor; }
  return { by, expectedMinor };
}
export function moveCash(tx: Tx, shiftId: string, type: 'PAID_IN' | 'PAID_OUT' | 'DROP', amountMinor: number, reason: string) {
  const s = requireOpenShift(tx, shiftId);
  if (amountMinor <= 0) throw invalid('amountMinor', 'Enter an amount above zero.');
  if (!reason.trim()) throw invalid('reason', 'Give a reason.');
  if (type !== 'PAID_IN' && amountMinor > shiftSummary(tx, shiftId).expectedMinor) throw conflict('DRAWER_SHORT', 'There is not that much cash in the drawer.');
  postDrawer(tx, shiftId, type, type === 'PAID_IN' ? amountMinor : -amountMinor, null, s.number, reason);
  tx.audit(`drawer.${type.toLowerCase()}`, shiftId, s.number, { amountMinor, reason });
}
const mayRun = (tx: Tx, s: ShiftRec, any: boolean) => { requireHere(tx, s.registerId); if (!any && s.operatorId !== tx.actor.id) throw new AppError(403, 'FORBIDDEN', 'You can only close your own shift.'); };
/** Blind count: the operator submits a count first and only then sees what was expected. */
export function countShift(tx: Tx, id: string, countLines: ShiftRec['countLines'], countedMinor: number, any: boolean): ShiftRec {
  const s = tx.must('shifts', id, 'Shift'); mayRun(tx, s, any);
  if (s.status === 'CLOSED') throw conflict('SHIFT_CLOSED', 'This shift is already closed.');
  if (countLines.length && countLines.reduce((a, l) => a + l.count * l.denominationMinor, 0) !== countedMinor) throw invalid('countedMinor', 'The denominations do not add up to the counted total.');
  const { expectedMinor } = shiftSummary(tx, id);
  tx.audit('shift.count', id, s.number, { countedMinor, expectedMinor });
  return tx.update('shifts', s, { status: 'COUNTING', countLines, countedMinor, expectedMinor, varianceMinor: countedMinor - expectedMinor });
}
export function resumeShift(tx: Tx, id: string, any: boolean): ShiftRec {
  const s = tx.must('shifts', id, 'Shift'); mayRun(tx, s, any);
  if (s.status !== 'COUNTING') throw conflict('NOT_COUNTING', 'This shift is not being counted.');
  tx.audit('shift.count_cancelled', id, s.number);
  return tx.update('shifts', s, { status: 'OPEN', countedMinor: null, expectedMinor: null, varianceMinor: null, countLines: [] });
}
export function closeShift(tx: Tx, id: string, note: string, approvals: ApprovalUseRec[], any: boolean): ShiftRec {
  const s = tx.must('shifts', id, 'Shift'); mayRun(tx, s, any);
  if (s.status !== 'COUNTING') throw conflict(s.status === 'CLOSED' ? 'SHIFT_CLOSED' : 'NOT_COUNTED', s.status === 'CLOSED' ? 'This shift is already closed.' : 'Count the drawer before closing.');
  const v = s.varianceMinor!;
  if (Math.abs(v) > tx.state.settings!.shift.varianceApprovalMinor) {
    if (!note.trim()) throw invalid('note', 'Explain the difference before closing.');
    if (!any && !approvals.some((a) => a.action === 'SHIFT_VARIANCE')) throw new AppError(403, 'APPROVAL_REQUIRED', 'An admin must approve this cash difference.', { details: { needs: [{ action: 'SHIFT_VARIANCE', text: 'Cash difference' }] } });
  }
  const sum = shiftSummary(tx, id);
  const r = tx.update('shifts', s, { status: 'CLOSED', closedAt: tx.stamp.at, closedById: tx.actor.id, closedByName: tx.actor.name, note, approvals, report: { movements: sum.by, online: onlineTotals(onlineInShift(tx.state, id)), expectedMinor: sum.expectedMinor, countedMinor: s.countedMinor, varianceMinor: v } });
  tx.audit('shift.close', id, s.number, { expectedMinor: sum.expectedMinor, countedMinor: s.countedMinor, varianceMinor: v });
  return r;
}
export function handover(tx: Tx, id: string, approvals: ApprovalUseRec[], any: boolean): ShiftRec {
  const s = tx.must('shifts', id, 'Shift');
  if (s.status === 'CLOSED') throw conflict('SHIFT_CLOSED', 'This shift is closed.');
  requireHere(tx, s.registerId); if (s.operatorId === tx.actor.id) return s;
  if (!any && !approvals.some((a) => a.action === 'HANDOVER')) throw new AppError(403, 'APPROVAL_REQUIRED', `${s.operatorName} or an admin must approve the handover.`, { details: { needs: [{ action: 'HANDOVER', text: 'Drawer handover' }] } });
  tx.audit('shift.handover', id, s.number, { from: s.operatorName, to: tx.actor.name });
  return tx.update('shifts', s, { operatorId: tx.actor.id, operatorName: tx.actor.name, approvals: [...s.approvals, ...approvals] });
}
