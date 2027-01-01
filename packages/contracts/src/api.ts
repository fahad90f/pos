import type { Permission, Role } from './permissions.ts';
import type { OnlinePartRec, OnlineViaT, OnlineWayRec, ReceivableRec, Rec, SettingsRec, TotalsRec, ImportModeT } from './records.ts';

/** Response shapes shared by the server and the web app. */
export interface QuoteLine {
  lineId: string; variantId: string; productId: string; sku: string; productName: string; optionText: string; options: { key: string; label: string; value: string }[];
  qty: number; unit: string; scale: number; unitPriceMinor: number; price: { source: 'LIST' | 'EXPLICIT' | 'INHERITED' | 'TIER' | 'OVERRIDE'; detail: string; listMinor: number; version: number };
  feeMinor: number; note: string; grossMinor: number; promoDiscountMinor: number; lineDiscountMinor: number; orderDiscountMinor: number; discountMinor: number;
  promotionId: string | null; promotionName: string | null; taxMode: 'NONE' | 'EXCLUSIVE' | 'INCLUSIVE' | 'EXEMPT'; taxBps: number; taxMinor: number; netMinor: number; totalMinor: number; serials: string[]; imageId: string | null; tracking: string;
  /** What one box holds, when this line is sold by the box. */ boxQty?: number;
}
export interface Need { action: 'DISCOUNT' | 'PRICE_OVERRIDE' | 'CREDIT_LIMIT'; text: string }
export interface Quote {
  lines: QuoteLine[]; totals: TotalsRec; taxName: string; shortages: { variantId: string; sku: string; available: number; requested: number }[]; needs: Need[];
  /** What can be sold of each item in the cart, before this cart is taken off. */ stock: Record<string, number>;
  /** Digest of everything that affects what the customer pays. Approvals and sales are bound to it. */
  fingerprint: string;
}
export type ColumnType = 'text' | 'money' | 'qty' | 'int' | 'pct' | 'date' | 'time';
export interface Column { key: string; label: string; type: ColumnType; link?: 'sale' | 'item' | 'product' | 'shift' | 'customer' }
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
  /** The page runs inside the Windows program. */ desktop: boolean; /** This PC keeps a copy of a website's shop. */ linked: boolean;
  /** The last recorded entry when this was answered. */ sequence: number;
}
export type PublicConfig = Pick<SettingsRec, 'store' | 'storeCode' | 'currency' | 'timeZone' | 'receipt' | 'discounts' | 'returns' | 'shift' | 'scanner' | 'shortcuts' | 'units' | 'priceLists' | 'expenseCategories'> & { idleLockMinutes: number; credit: NonNullable<SettingsRec['credit']> };
export interface ShiftBrief { id: string; number: string; status: 'OPEN' | 'COUNTING' | 'CLOSED'; operatorId: string; operatorName: string; openedAt: string; openingMinor: number; registerId: string; registerName: string }
export interface Page<T> { items: T[]; total: number; page: number; pageSize: number }
export interface CatalogCard { productId: string; code: string; name: string; category: string; brand: string; imageId: string | null; minPrice: number | null; maxPrice: number | null; stock: number; variants: number; matched: number; only: VariantBrief | null; unit: string; favorite: boolean; /** Background, see TONES. */ tone: string; /** Set when this card stands for several products that are shown together. */ group: { products: number; names: string[] } | null }
export interface VariantBrief { id: string; productId: string; productName: string; sku: string; barcode: string | null; optionText: string; options: Record<string, string>; priceMinor: number; available: number; active: boolean; imageId: string | null; unit: string; scale: number; step: number; tracking: 'NONE' | 'SERIAL' | 'LOT'; bundle: boolean; /** What one full box holds, or null when it is not sold by the box. */ boxQty: number | null }
export interface PickerOption { attributeId: string; key: string; label: string; values: { id: string; label: string; swatch: string | null; count: number; inStock: number }[] }
export interface PickerState { product: { id: string; code: string; name: string; imageId: string | null }; options: PickerOption[]; matches: number; variants: VariantBrief[] }
export interface AdminProductRow { id: string; code: string; name: string; category: string; brand: string; imageId: string | null; active: boolean; draft: boolean; variants: number; activeVariants: number; minPrice: number | null; maxPrice: number | null; stock: number; low: number; version: number; favorite: boolean; tone: string; group: string; unit: string; /** Decimals of the stock, as in 2.500 kg. */ scale: number }
export interface AdminVariantRow { id: string; productId: string; productCode: string; productName: string; sku: string; barcodes: { code: string; type: 'INTERNAL' | 'SUPPLIER' | 'GTIN' }[]; options: Record<string, string>; optionText: string; priceMinor: number; priceSource: 'EXPLICIT' | 'INHERITED'; costMinor: number; stock: number; damaged: number; quarantine: number; stockValueMinor: number; stockVersion: number; reorderLevel: number; targetLevel: number; active: boolean; version: number; unit: string; scale: number; boxQty: number | null; tracking: 'NONE' | 'SERIAL' | 'LOT'; imageId: string | null; bundle: boolean; listPrices: Record<string, number>; tiers: { minQty: number; priceMinor: number }[]; components: { variantId: string; qty: number; sku: string }[]; supplierRefs: { supplierId: string; sku: string; packSize: number }[] }
export interface ReceiptLine { id: string; variantId: string; sku: string; productName: string; optionText: string; qty: number; scale: number; unit: string; unitPriceMinor: number; grossMinor: number; discountMinor: number; taxMinor: number; netMinor: number; totalMinor: number; note: string; feeMinor: number; serials: string[]; promotionName: string | null; returned: number; tracking: string; boxQty: number | null }
export interface ReceiptView {
  id: string; number: string; lookup: string; at: string; businessDate: string; offset: string; registerName: string; cashierName: string; customerName: string | null; lines: ReceiptLine[]; totals: TotalsRec; taxLines: { label: string; netMinor: number; taxMinor: number }[];
  cashReceivedMinor: number | null; changeMinor: number; /** The part put on the khata, with the balance before it. */ credit: { amountMinor: number; beforeMinor: number; dueOn: string; khataNo?: number | undefined } | null; /** What the customer still owed on the khata when none of this sale went on it. 0 when nothing, below zero when paid in advance. */ owedMinor: number; /** The part paid online. */ online: OnlinePartRec | null; customerId: string | null; store: Rec<'sales'>['storeSnapshot']; note: string; copies: number; exchangeId: string | null; exchange: { returnNumber: string; returnTotalMinor: number; differenceMinor: number; creditMinor: number; balanceMinor: number | null; /** The difference, when it was paid or (below zero) sent back online. */ online: OnlinePartRec | null } | null;
  returns: { id: string; number: string; at: string; totalMinor: number; reason: string; exchange: boolean; newSaleId: string | null }[]; locationId: string; windowExpired: boolean; returnableUntil: string;
}
export interface ReturnView { id: string; number: string; at: string; offset: string; saleNumber: string; saleId: string; cashierName: string; lines: { sku: string; productName: string; optionText: string; qty: number; scale: number; totalMinor: number; disposition: string }[]; totals: TotalsRec; reason: string; store: Rec<'sales'>['storeSnapshot']; copies: number; exchangeId: string | null; /** The part taken off the khata instead of given back in cash. */ credit: { amountMinor: number; beforeMinor: number } | null; /** Sent back online instead of in cash. */ online: OnlinePartRec | null; customerName: string | null }
export interface SaleRow { id: string; number: string; at: string; cashierName: string; customerName: string | null; totalMinor: number; creditMinor: number; onlineVia: OnlineViaT | null; items: number; returnedMinor: number; registerName: string }
export interface HoldRow { id: string; ref: string; nickname: string; ownerName: string; ownerId: string; createdAt: string; totalMinor: number; lines: number; status: string; claimedBy: string | null }
export interface ImportUpload { id: string; filename: string; sheets: { name: string; rows: number }[]; sheet: string; headerRow: number | null; columns: ColumnInfo[]; sample: { n: number; cells: string[] }[]; dataRows: number }
export interface ImportPreview { id: string; previewId: string; expiresAt: string; mode: ImportModeT; counts: { rows: number; productsCreated: number; productsUpdated: number; variantsCreated: number; variantsUpdated: number; unchanged: number; openingUnits: number; openingValueMinor: number; retailValueMinor: number; warnings: number; errors: number }; newCategories: string[]; newBrands: string[]; products: PlanProduct[]; prior: { id: string; at: string; filename: string; actorName: string; variantsCreated: number; openingUnits: number } | null }
export interface DashboardView {
  today: string; now: DashTotals; yesterday: DashTotals; lastWeek: DashTotals; series: { day: string; net: number; tickets: number }[]; low: number; out: number; stockValue: number; topItems: { id: string; label: string; net: number; qty: number }[];
  openShifts: { id: string; number: string; register: string; operator: string; openedAt: string; status: string }[]; drafts: number; recent: SaleRow[]; backup: { at: string | null; ok: boolean; message: string }; expiring: number;
  /** What customers owe the store. Null while nobody ever bought on khata and it is switched off. */ khata: KhataTotals | null;
}
/* ---------- Khata (customer credit) ---------- */
export interface CustomerBrief { id: string; name: string; phone: string; priceList: string | null; /** What they owe. Below zero they have paid in advance. */ balanceMinor: number; limitMinor: number; /** The khata that new goods go on. Above one after a new khata was started. */ khataNo: number }
export interface KhataTotals { owedMinor: number; overdueMinor: number; advanceMinor: number; owing: number; overdue: number }
export interface KhataRow extends CustomerBrief { overdueMinor: number; oldestDue: string | null; lastPaidAt: string | null; /** What they took of the product that was asked for, less returns. */ taken: KhataTaken | null }
export interface KhataTaken { qty: number; scale: number; unit: string; totalMinor: number; lastAt: string }
/** Goods on a khata entry. */
export interface KhataItem { name: string; optionText: string; qty: number; scale: number; unit: string; boxQty: number | null; totalMinor: number }
/** One item a customer took on khata, less what came back, with what the store still has of it. */
export interface KhataProduct extends Omit<KhataItem, 'boxQty'> { /** Empty for a product named on an amount entered by hand. */ variantId: string | null; sku: string; lastAt: string; inStock: number | null }
export interface KhataPartView { no: number; startedAt: string | null; byName: string; note: string; entries: number; /** Goods, old balances and corrections, less returns. */ takenMinor: number; /** What is still to pay of it. */ openMinor: number }
export interface KhataLine { id: string; number: string; at: string; type: ReceivableRec['type']; amountMinor: number; balanceMinor: number; dueOn: string | null; reason: string; actorName: string; receivedIn: 'DRAWER' | 'OTHER' | null; online: OnlineWayRec | null; saleId: string | null; /** Set on an entry that undoes another. */ reversalOf: string | null; /** What can be put right here: the amount, the goods, or nothing. */ edit: 'AMOUNT' | 'GOODS' | null; productId: string | null; /** The version before it was edited. */ was: { amountMinor: number; byName: string; at: string } | null; /** The first goods of the receipt or return. */ items: KhataItem[]; itemCount: number }
/** An entry that no longer counts, kept so everyone can see what changed. */
export interface KhataDeleted extends Pick<KhataLine, 'id' | 'number' | 'at' | 'type' | 'receivedIn' | 'online' | 'saleId' | 'amountMinor' | 'items' | 'itemCount'> { deletedAt: string; byName: string; reason: string; /** Another version was written in its place. */ edited: boolean }
export interface KhataBill { id: string; number: string; at: string; amountMinor: number; openMinor: number; dueOn: string | null; lateDays: number; saleId: string | null }
export interface KhataView {
  customer: CustomerBrief; overdueMinor: number; /** Every khata of this customer, oldest first. */ khatas: KhataPartView[]; /** The one shown. Lines, bills and products below belong to it. */ no: number; /** The balance it began with. */ beforeMinor: number;
  /** Newest first. */ lines: KhataLine[]; more: number; /** Entries that were deleted or edited, the latest first. They no longer count. */ deleted: KhataDeleted[]; bills: KhataBill[]; products: KhataProduct[]; moreProducts: number;
}
export interface KhataSlip { id: string; number: string; at: string; type: ReceivableRec['type']; amountMinor: number; beforeMinor: number; receivedIn: 'DRAWER' | 'OTHER' | null; online: OnlineWayRec | null; reason: string; actorName: string; customerName: string; productName: string; storeName: string; storeAddress: string; storePhone: string }
export interface DashTotals { net: number; tickets: number; profit: number; returns: number; units: number }
