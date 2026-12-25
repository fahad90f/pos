import type { SettingsRec } from '@pos/contracts';
import type { Tx } from './tx.ts';

/** First-run records. Tax starts unconfigured on purpose: no rate is ever assumed. */
export function bootstrap(tx: Tx) {
  const settings: SettingsRec = {
    id: 'settings', storeCode: 'MAIN', timeZone: 'Asia/Karachi', currency: { code: 'PKR', decimals: 2, symbol: 'Rs' },
    store: { name: 'My Store', address: '', phone: '', email: '', logoMediaId: null, registrationFields: [], returnPolicy: 'Returns accepted within 14 days with this receipt.' },
    receipt: { width: '80', footer: 'Thank you for shopping with us.', showSku: true }, tax: { configured: false, versions: [] },
    discounts: { cashierMaxBps: 1000, maxCombinedBps: 10000, stackManualOnPromotion: false }, returns: { windowDays: 14, requireApproval: true },
    shift: { varianceApprovalMinor: 10000, denominations: [500000, 100000, 50000, 10000, 5000, 2000, 1000, 500, 200, 100] },
    scanner: { prefix: '', suffix: '', submitKey: 'Enter', beep: true }, shortcuts: { search: 'F2', quantity: 'F4', customer: 'F6', hold: 'F8', complete: 'F9' },
    security: { idleLockMinutes: 15, sessionHours: 14 }, catalog: { skuPattern: '{product}-{color}-{size}-{sequence}', generationConfirmAbove: 500, largeChangeBps: 5000, expiryAlertDays: 30, blockExpired: true },
    priceLists: [{ id: 'WHOLESALE', name: 'Wholesale' }],
    units: [{ code: 'piece', label: 'Piece', scale: 0, step: 1 }, { code: 'kg', label: 'Kilogram', scale: 3, step: 1 }, { code: 'm', label: 'Metre', scale: 2, step: 1 }, { code: 'l', label: 'Litre', scale: 3, step: 1 }],
    backups: { intervalHours: 24, keep: 14 }, expenseCategories: ['Rent', 'Utilities', 'Wages', 'Supplies', 'Transport', 'Repairs', 'Other'], ...tx.fresh(),
  };
  tx.put('settings', settings);
  tx.put('locations', { id: 'MAIN', code: 'MAIN', name: 'Main store', active: true, ...tx.fresh() });
  tx.put('registers', { id: 'reg_01', code: '01', name: 'Register 1', locationId: 'MAIN', active: true, ...tx.fresh() });
}
