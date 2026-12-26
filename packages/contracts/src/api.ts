import type { Permission, Role } from './permissions.ts';
import type { Rec, SettingsRec, TotalsRec, ImportModeT } from './records.ts';

/** Response shapes shared by the server and the web app. */
export interface QuoteLine {
  lineId: string; variantId: string; productId: string; sku: string; productName: string; optionText: string; options: { key: string; label: string; value: string }[];
  qty: number; unit: string; scale: number; unitPriceMinor: number; price: { source: 'LIST' | 'EXPLICIT' | 'INHERITED' | 'TIER' | 'OVERRIDE'; detail: string; listMinor: number; version: number };
  feeMinor: number; note: string; grossMinor: number; promoDiscountMinor: number; lineDiscountMinor: number; orderDiscountMinor: number; discountMinor: number;
  promotionId: string | null; promotionName: string | null; taxMode: 'NONE' | 'EXCLUSIVE' | 'INCLUSIVE' | 'EXEMPT'; taxBps: number; taxMinor: number; netMinor: number; totalMinor: number; serials: string[]; imageId: string | null; tracking: string;
}
export interface Need { action: 'DISCOUNT' | 'PRICE_OVERRIDE'; text: string }
export interface Quote {
  lines: QuoteLine[]; totals: TotalsRec; taxName: string; shortages: { variantId: string; sku: string; available: number; requested: number }[]; needs: Need[];
  /** Digest of everything that affects what the customer pays. Approvals and sales are bound to it. */
  fingerprint: string;
}
export type ColumnType = 'text' | 'money' | 'qty' | 'int' | 'pct' | 'date' | 'time';
export interface Column { key: string; label: string; type: ColumnType; link?: 'sale' | 'item' | 'product' | 'shift' }
export type Row = Record<string, string | number | null>;
export interface Report { name: string; title: string; columns: Column[]; rows: Row[]; totals: Row | null; note: string }
export interface ColumnInfo { index: number; header: string; field: string; match: 'exact' | 'alias' | 'unknown' | 'ignored' | 'duplicate' }
export interface Issue { severity: 'error' | 'warning'; row: number; column: string; value: string; code: string; message: string; fix: string }
export interface PlanRow {
  n: number; kind: 'NEW' | 'UPDATE' | 'UNCHANGED' | 'ERROR'; productCode: string; productName: string; sku: string; barcode: string; options: Record<string, string>; variantId: string | null;
  price: number | null; priceBefore: number | null; cost: number | null; costBefore: number | null; opening: number; reorder: number | null; active: boolean | null; changes: string[];
}
export interface PlanProduct { code: string; id: string | null; name: string; category: string; brand: string; dims: string[]; patch: { name?: string; category?: string; brand?: string }; siblings: number }
export interface GeneratedRow { i: number; options: Record<string, string>; labels: string[]; comboKey: string; status: 'NEW' | 'EXISTING' | 'EXCLUDED'; sku: string; priceMinor: number; priceFrom: string; note: string }

export interface Me {
  user: { id: string; username: string; name: string; role: Role; prefs: Record<string, unknown>; mfa: boolean; hasPin: boolean; registerIds: string[]; locationIds: string[] };
  permissions: Permission[]; csrf: string; locked: boolean; register: { id: string; name: string; locationId: string; locationName: string } | null; shift: ShiftBrief | null; recentAuth: boolean;
  config: PublicConfig; pendingTax: boolean; /** The host throws its files away: a trial, not a shop. */ temporary: boolean;
  /** Where the records are kept. With a shared database, pages ask every few seconds what changed instead of keeping a connection open. */ store: 'files' | 'database';
  /** The last recorded entry when this was answered. */ sequence: number;
}
export type PublicConfig = Pick<SettingsRec, 'store' | 'storeCode' | 'currency' | 'timeZone' | 'receipt' | 'discounts' | 'returns' | 'shift' | 'scanner' | 'shortcuts' | 'units' | 'priceLists' | 'expenseCategories'> & { idleLockMinutes: number };
export interface ShiftBrief { id: string; number: string; status: 'OPEN' | 'COUNTING' | 'CLOSED'; operatorId: string; operatorName: string; openedAt: string; openingMinor: number; registerId: string; registerName: string }
export interface Page<T> { items: T[]; total: number; page: number; pageSize: number }
export interface CatalogCard { productId: string; code: string; name: string; category: string; brand: string; imageId: string | null; minPrice: number | null; maxPrice: number | null; stock: number; variants: number; matched: number; only: VariantBrief | null; unit: string; favorite: boolean }
export interface VariantBrief { id: string; productId: string; productName: string; sku: string; barcode: string | null; optionText: string; options: Record<string, string>; priceMinor: number; available: number; active: boolean; imageId: string | null; unit: string; scale: number; step: number; tracking: 'NONE' | 'SERIAL' | 'LOT'; bundle: boolean }
export interface PickerOption { attributeId: string; key: string; label: string; values: { id: string; label: string; swatch: string | null; count: number; inStock: number }[] }
export interface PickerState { product: { id: string; code: string; name: string; imageId: string | null }; options: PickerOption[]; matches: number; variants: VariantBrief[] }
export interface AdminProductRow { id: string; code: string; name: string; category: string; brand: string; imageId: string | null; active: boolean; draft: boolean; variants: number; activeVariants: number; minPrice: number | null; maxPrice: number | null; stock: number; low: number; version: number; favorite: boolean }
export interface AdminVariantRow { id: string; productId: string; productCode: string; productName: string; sku: string; barcodes: { code: string; type: 'INTERNAL' | 'SUPPLIER' | 'GTIN' }[]; options: Record<string, string>; optionText: string; priceMinor: number; priceSource: 'EXPLICIT' | 'INHERITED'; costMinor: number; stock: number; damaged: number; quarantine: number; stockValueMinor: number; stockVersion: number; reorderLevel: number; targetLevel: number; active: boolean; version: number; unit: string; scale: number; tracking: 'NONE' | 'SERIAL' | 'LOT'; imageId: string | null; bundle: boolean; listPrices: Record<string, number>; tiers: { minQty: number; priceMinor: number }[]; components: { variantId: string; qty: number; sku: string }[]; supplierRefs: { supplierId: string; sku: string; packSize: number }[] }
export interface ReceiptLine { id: string; variantId: string; sku: string; productName: string; optionText: string; qty: number; scale: number; unit: string; unitPriceMinor: number; grossMinor: number; discountMinor: number; taxMinor: number; netMinor: number; totalMinor: number; note: string; feeMinor: number; serials: string[]; promotionName: string | null; returned: number; tracking: string }
export interface ReceiptView {
  id: string; number: string; lookup: string; at: string; businessDate: string; offset: string; registerName: string; cashierName: string; customerName: string | null; lines: ReceiptLine[]; totals: TotalsRec; taxLines: { label: string; netMinor: number; taxMinor: number }[];
  cashReceivedMinor: number | null; changeMinor: number; store: Rec<'sales'>['storeSnapshot']; note: string; copies: number; exchangeId: string | null; exchange: { returnNumber: string; returnTotalMinor: number; differenceMinor: number } | null;
  returns: { id: string; number: string; at: string; totalMinor: number; reason: string; exchange: boolean; newSaleId: string | null }[]; locationId: string; windowExpired: boolean; returnableUntil: string;
}
export interface ReturnView { id: string; number: string; at: string; offset: string; saleNumber: string; saleId: string; cashierName: string; lines: { sku: string; productName: string; optionText: string; qty: number; scale: number; totalMinor: number; disposition: string }[]; totals: TotalsRec; reason: string; store: Rec<'sales'>['storeSnapshot']; copies: number; exchangeId: string | null }
export interface SaleRow { id: string; number: string; at: string; cashierName: string; customerName: string | null; totalMinor: number; items: number; returnedMinor: number; registerName: string }
export interface HoldRow { id: string; ref: string; nickname: string; ownerName: string; ownerId: string; createdAt: string; totalMinor: number; lines: number; status: string; claimedBy: string | null }
export interface ImportUpload { id: string; filename: string; sheets: { name: string; rows: number }[]; sheet: string; headerRow: number | null; columns: ColumnInfo[]; sample: { n: number; cells: string[] }[]; dataRows: number }
export interface ImportPreview { id: string; previewId: string; expiresAt: string; mode: ImportModeT; counts: { rows: number; productsCreated: number; productsUpdated: number; variantsCreated: number; variantsUpdated: number; unchanged: number; openingUnits: number; openingValueMinor: number; retailValueMinor: number; warnings: number; errors: number }; newCategories: string[]; newBrands: string[]; products: PlanProduct[]; prior: { id: string; at: string; filename: string; actorName: string; variantsCreated: number; openingUnits: number } | null }
export interface DashboardView {
  today: string; now: DashTotals; yesterday: DashTotals; lastWeek: DashTotals; series: { day: string; net: number; tickets: number }[]; low: number; out: number; stockValue: number; topItems: { id: string; label: string; net: number; qty: number }[];
  openShifts: { id: string; number: string; register: string; operator: string; openedAt: string; status: string }[]; drafts: number; recent: SaleRow[]; backup: { at: string | null; ok: boolean; message: string }; expiring: number;
}
export interface DashTotals { net: number; tickets: number; profit: number; returns: number; units: number }
