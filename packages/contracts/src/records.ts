import { z } from 'zod';
import { ROLES } from './permissions.ts';

/** Versioned runtime schemas for every record that is written to the journal. */
export const SCHEMA_VERSION = 1;

const id = z.string().min(1).max(200);
const int = z.number().int();
const money = z.number().int();
const nonNeg = z.number().int().nonnegative();
const iso = z.string().min(20).max(30);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const text = (max: number) => z.string().max(max);

const mutable = { version: z.number().int().positive(), createdAt: iso, updatedAt: iso };
/** Who / when / where stamp copied onto every posted document. */
const posted = { at: iso, businessDate: day, offset: z.string(), actorId: id, actorName: z.string() };

export const TaxVersion = z.object({
  id, name: text(80), mode: z.enum(['NONE', 'EXCLUSIVE', 'INCLUSIVE']), rateBps: nonNeg.max(10000), effectiveFrom: day,
});
export const Unit = z.object({ code: z.string(), label: z.string(), scale: nonNeg.max(4), step: z.number().int().positive() });
export const Promotion = z.object({
  id, name: text(120), active: z.boolean(), priority: int, startsAt: iso.nullable(), endsAt: iso.nullable(),
  kind: z.enum(['PERCENT', 'FIXED', 'PRICE']), valueBpsOrMinor: nonNeg, minQty: z.number().int().positive(),
  coupon: z.string().nullable(), scope: z.enum(['ALL', 'PRODUCT', 'VARIANT', 'CATEGORY', 'BRAND']), scopeIds: z.array(id).max(5000), ...mutable,
});

export const Settings = z.object({
  id: z.literal('settings'),
  store: z.object({
    name: text(120), address: text(300), phone: text(60), email: text(120), logoMediaId: z.string().nullable(),
    registrationFields: z.array(z.object({ label: text(60), value: text(120) })).max(6), returnPolicy: text(500),
  }),
  storeCode: z.string().regex(/^[A-Z0-9]{2,10}$/),
  currency: z.object({ code: z.string().length(3), decimals: nonNeg.max(4), symbol: text(8) }),
  timeZone: z.string(),
  receipt: z.object({ width: z.enum(['58', '80', 'A4']), footer: text(300), showSku: z.boolean() }),
  tax: z.object({ configured: z.boolean(), versions: z.array(TaxVersion).max(50) }),
  discounts: z.object({ cashierMaxBps: nonNeg.max(10000), maxCombinedBps: nonNeg.max(10000), stackManualOnPromotion: z.boolean() }),
  returns: z.object({ windowDays: nonNeg.max(3650), requireApproval: z.boolean() }),
  shift: z.object({ varianceApprovalMinor: nonNeg, denominations: z.array(z.number().int().positive()).max(20) }),
  scanner: z.object({ prefix: text(10), suffix: text(10), submitKey: z.enum(['Enter', 'Tab']), beep: z.boolean() }),
  shortcuts: z.object({ search: z.string(), quantity: z.string(), customer: z.string(), hold: z.string(), complete: z.string() }),
  security: z.object({ idleLockMinutes: z.number().int().min(1).max(720), sessionHours: z.number().int().min(1).max(168) }),
  catalog: z.object({ skuPattern: text(120), generationConfirmAbove: z.number().int().positive(), largeChangeBps: nonNeg, expiryAlertDays: nonNeg, blockExpired: z.boolean() }),
  priceLists: z.array(z.object({ id, name: text(60) })).max(10),
  units: z.array(Unit).min(1).max(30),
  backups: z.object({ intervalHours: nonNeg.max(168), keep: z.number().int().min(1).max(365) }),
  expenseCategories: z.array(text(60)).max(50),
  /** Selling on khata (customer credit). Absent in stores made before it existed, which counts as switched off. */
  credit: z.object({ enabled: z.boolean(), limitMinor: nonNeg, dueDays: nonNeg.max(365) }).optional(),
  ...mutable,
});

export const Location = z.object({ id, code: z.string(), name: text(80), active: z.boolean(), ...mutable });
export const Register = z.object({ id, code: z.string(), name: text(80), locationId: id, active: z.boolean(), ...mutable });
export const User = z.object({
  id, username: text(60), usernameNorm: z.string(), name: text(80), role: z.enum(ROLES), passwordHash: z.string(), pinHash: z.string().nullable(),
  active: z.boolean(), registerIds: z.array(id), locationIds: z.array(id),
  mfa: z.object({ secret: z.string(), recovery: z.array(z.string()), lastStep: int }).nullable(),
  prefs: z.record(z.string(), z.unknown()), ...mutable,
});
export const Session = z.object({
  id, userId: id, createdAt: iso, expiresAt: iso, csrf: z.string(), locked: z.boolean(), revokedAt: iso.nullable(), registerId: id.nullable(),
});

export const Category = z.object({ id, name: text(80), norm: z.string(), active: z.boolean(), ...mutable });
export const Brand = Category;
export const AttributeValue = z.object({ id, code: text(24), label: text(80), norm: z.string(), swatch: z.string().nullable() });
export const Attribute = z.object({ id, key: z.string(), label: text(60), values: z.array(AttributeValue), ...mutable });
export const Product = z.object({
  id, code: text(64), codeNorm: z.string(), name: text(200), description: text(2000), categoryId: id.nullable(), brandId: id.nullable(),
  attributeIds: z.array(id).max(12), unit: z.string(), tracking: z.enum(['NONE', 'SERIAL', 'LOT']), taxClass: z.enum(['STANDARD', 'EXEMPT']),
  kind: z.enum(['STANDARD', 'BUNDLE']), active: z.boolean(), draft: z.boolean(), favorite: z.boolean(), imageIds: z.array(id).max(12),
  basePriceMinor: nonNeg, baseCostMinor: nonNeg, surcharges: z.record(z.string(), money),
  /** How much one full box holds, scaled like any quantity. Stock and prices stay per piece. */
  boxQty: z.number().int().min(2).max(100_000_000).nullable().optional(),
  /** Products with the same group share one box at the till, which opens to show them. */ group: z.string().max(60).nullable().optional(),
  /** Background of its box, one of TONES. Without it the background follows from its place in the catalog. */ tone: z.string().max(20).nullable().optional(), ...mutable,
});
export const Barcode = z.object({ code: z.string().min(1).max(80), type: z.enum(['INTERNAL', 'SUPPLIER', 'GTIN']) });
export const Variant = z.object({
  id, productId: id, sku: text(80), skuNorm: z.string(), barcodes: z.array(Barcode).max(20), retired: z.array(z.string()),
  options: z.record(z.string(), z.string()), comboKey: z.string(),
  priceMinor: nonNeg, priceSource: z.enum(['EXPLICIT', 'INHERITED']), costMinor: nonNeg, active: z.boolean(),
  tiers: z.array(z.object({ minQty: z.number().int().positive(), priceMinor: nonNeg })).max(10),
  listPrices: z.record(z.string(), nonNeg),
  components: z.array(z.object({ variantId: id, qty: z.number().int().positive() })).max(50),
  supplierRefs: z.array(z.object({ supplierId: id, sku: text(80), packSize: z.number().int().positive() })).max(10),
  seq: int, ...mutable,
});

export const StockBucket = z.object({ q: int, v: money });
export const STOCK_STATES = ['sellable', 'damaged', 'quarantine'] as const;
export const Balance = z.object({
  id, variantId: id, locationId: id, sellable: StockBucket, damaged: StockBucket, quarantine: StockBucket,
  reorderLevel: nonNeg, targetLevel: nonNeg, stockVersion: nonNeg, version: z.number().int().positive(), updatedAt: iso,
});
export const Movement = z.object({
  id, variantId: id, locationId: id, state: z.enum(STOCK_STATES), qty: int, valueMinor: money,
  type: z.enum(['OPENING', 'SALE', 'RETURN', 'ADJUST', 'WRITE_OFF', 'COUNT', 'RECEIPT', 'SUPPLIER_RETURN', 'TRANSFER_OUT', 'TRANSFER_IN', 'RECLASSIFY', 'IMPORT_UNDO', 'KIT']),
  docType: z.string(), docId: id, docNo: z.string(), lineId: z.string().nullable(), reason: text(300), serials: z.array(z.string()).optional(), lotId: z.string().optional(), ...posted,
});
export const Serial = z.object({
  id, variantId: id, serial: text(80), status: z.enum(['IN_STOCK', 'SOLD', 'DAMAGED', 'QUARANTINE', 'IN_TRANSIT', 'REMOVED']), locationId: id.nullable(), saleId: id.nullable(), updatedAt: iso,
});
export const Lot = z.object({ id, variantId: id, locationId: id, lotCode: text(60), expiry: day.nullable(), qty: nonNeg, updatedAt: iso });

export const AppliedPrice = z.object({ source: z.enum(['LIST', 'EXPLICIT', 'INHERITED', 'TIER', 'OVERRIDE']), detail: z.string(), listMinor: nonNeg, version: int });
export const SaleLine = z.object({
  id, variantId: id, productId: id, sku: z.string(), productName: z.string(), optionText: z.string(), options: z.array(z.object({ key: z.string(), label: z.string(), value: z.string() })),
  categoryId: z.string().nullable(), brandId: z.string().nullable(), categoryName: z.string(), brandName: z.string(), qty: z.number().int().positive(), unit: z.string(), scale: nonNeg,
  unitPriceMinor: nonNeg, price: AppliedPrice, feeMinor: nonNeg, note: text(200), grossMinor: nonNeg,
  promoDiscountMinor: nonNeg, lineDiscountMinor: nonNeg, orderDiscountMinor: nonNeg, discountMinor: nonNeg,
  promotionId: z.string().nullable(), promotionName: z.string().nullable(),
  taxMode: z.enum(['NONE', 'EXCLUSIVE', 'INCLUSIVE', 'EXEMPT']), taxBps: nonNeg, taxMinor: nonNeg, netMinor: nonNeg, totalMinor: nonNeg,
  costMinor: nonNeg, serials: z.array(z.string()), lots: z.array(z.object({ lotId: id, lotCode: z.string(), qty: z.number().int().positive() })),
  components: z.array(z.object({ variantId: id, qty: z.number().int().positive(), costMinor: nonNeg })),
  /** Set when the line was sold by the box: what one box held that day. `qty` still counts pieces. */
  boxQty: z.number().int().positive().optional(),
});
export const Totals = z.object({ grossMinor: money, discountMinor: money, netMinor: money, taxMinor: money, totalMinor: money });
/** The part of a document that went on or off the customer's khata, and what they owed just before it. */
export const CreditPart = z.object({ amountMinor: z.number().int().positive(), beforeMinor: money });
/** Ways to pay straight into the store's own wallet or bank account. The app only notes them down; it never moves the money. */
export const ONLINE_VIA = ['EASYPAISA', 'JAZZCASH', 'BANK'] as const;
export type OnlineViaT = (typeof ONLINE_VIA)[number];
/** How it was sent, with the transaction ID when it was typed in. */
export const OnlineWay = z.object({ via: z.enum(ONLINE_VIA), ref: text(60) });
export const OnlinePart = OnlineWay.extend({ amountMinor: z.number().int().positive() });
export const ApprovalUse = z.object({ id, action: z.string(), approverId: id, approverName: z.string(), reason: text(300) });
export const Sale = z.object({
  id, number: z.string(), lookup: z.string(), locationId: id, registerId: id, registerName: z.string(), shiftId: id,
  customerId: z.string().nullable(), customerName: z.string().nullable(), lines: z.array(SaleLine).min(1).max(500), totals: Totals,
  cashReceivedMinor: nonNeg.nullable(), changeMinor: nonNeg, couponCode: z.string().nullable(), note: text(300), exchangeId: z.string().nullable(),
  storeSnapshot: z.object({ name: z.string(), address: z.string(), phone: z.string(), email: z.string(), logoMediaId: z.string().nullable(), registrationFields: z.array(z.object({ label: z.string(), value: z.string() })), returnPolicy: z.string(), footer: z.string(), currency: z.string(), decimals: nonNeg, taxName: z.string() }),
  approvals: z.array(ApprovalUse), overrideReason: z.string().nullable(), credit: CreditPart.extend({ dueOn: day, /** Which khata of the customer it went on. Absent means the first. */ khataNo: z.number().int().min(2).optional() }).optional(),
  /** What the customer owed on the khata when none of this sale went on it, for the slip. Below zero is paid in advance. Absent when there was nothing. */ owedMinor: money.optional(),
  /** The part paid online. Cash is what is left after this and the khata. */ online: OnlinePart.optional(), ...posted,
});
export const DISPOSITIONS = ['sellable', 'damaged', 'quarantine'] as const;
export const ReturnLine = z.object({
  id, saleLineId: id, variantId: id, sku: z.string(), productName: z.string(), optionText: z.string(), qty: z.number().int().positive(), scale: nonNeg,
  disposition: z.enum(DISPOSITIONS), grossMinor: nonNeg, discountMinor: nonNeg, netMinor: nonNeg, taxMinor: nonNeg, totalMinor: nonNeg, costMinor: nonNeg, serials: z.array(z.string()),
});
export const Return = z.object({
  id, number: z.string(), saleId: id, saleNumber: z.string(), locationId: id, registerId: id, shiftId: id, lines: z.array(ReturnLine).min(1), totals: Totals,
  reason: text(300), exchangeId: z.string().nullable(), approvals: z.array(ApprovalUse), customerId: z.string().nullable(), credit: CreditPart.optional(), /** Sent back online instead of given back in cash. */ online: OnlinePart.optional(), ...posted,
});
export const Exchange = z.object({ id, saleId: id, returnId: id, newSaleId: id, returnTotalMinor: nonNeg, newTotalMinor: nonNeg, differenceMinor: money, /** The part of the difference that went on (or, below zero, off) the khata instead of through the drawer. */ creditMinor: money.optional(), /** The rest, when it was paid or (below zero) sent back online. */ online: OnlineWay.extend({ amountMinor: money }).optional(), ...posted });
export const PrintLog = z.object({ id, docType: z.enum(['SALE', 'RETURN']), docId: id, n: z.number().int().positive(), at: iso, actorId: id });
export const CartLine = z.object({
  lineId: z.string().min(1).max(64), variantId: id, qty: z.number().int().positive().max(100_000_000), note: text(200).default(''), feeMinor: nonNeg.max(100_000_000).default(0),
  discount: z.object({ type: z.enum(['PERCENT', 'FIXED']), value: nonNeg }).nullable().default(null), overrideMinor: nonNeg.nullable().default(null), serials: z.array(text(80)).default([]),
  /** Sold by the full box. The quantity still counts pieces. */ box: z.boolean().default(false),
});
export const Cart = z.object({
  lines: z.array(CartLine).min(1).max(500), customerId: z.string().nullable().default(null), coupon: text(40).nullable().default(null),
  orderDiscount: z.object({ type: z.enum(['PERCENT', 'FIXED']), value: nonNeg }).nullable().default(null), reason: text(300).default(''), note: text(300).default(''),
});
export const Hold = z.object({
  id, ref: z.string(), nickname: text(60), ownerId: id, ownerName: z.string(), registerId: id, locationId: id, cart: Cart, totalMinor: nonNeg,
  status: z.enum(['HELD', 'CLAIMED', 'SOLD', 'DISCARDED']), claimedBy: z.string().nullable(), ...mutable,
});
export const Shift = z.object({
  id, number: z.string(), registerId: id, registerName: z.string(), locationId: id, businessDate: day, openedById: id, openedByName: z.string(), operatorId: id, operatorName: z.string(),
  openingMinor: nonNeg, status: z.enum(['OPEN', 'COUNTING', 'CLOSED']), countedMinor: nonNeg.nullable(), countLines: z.array(z.object({ denominationMinor: z.number().int().positive(), count: nonNeg })),
  expectedMinor: money.nullable(), varianceMinor: money.nullable(), closedAt: iso.nullable(), closedById: z.string().nullable(), closedByName: z.string().nullable(), note: text(300),
  approvals: z.array(ApprovalUse), report: z.record(z.string(), z.unknown()).nullable(), ...mutable,
});
export const DrawerEntry = z.object({
  id, shiftId: id, type: z.enum(['OPENING', 'SALE', 'REFUND', 'EXCHANGE', 'PAID_IN', 'PAID_OUT', 'DROP', 'EXPENSE', 'COLLECTION']), amountMinor: money, docId: z.string().nullable(), docNo: z.string(), reason: text(300), ...posted,
});
export const Expense = z.object({
  id, number: z.string(), category: text(60), payee: text(120), date: day, amountMinor: money, paidFrom: z.enum(['DRAWER', 'OTHER']), shiftId: z.string().nullable(), note: text(300), reversalOf: z.string().nullable(), locationId: id, ...posted,
});
export const Customer = z.object({
  id, name: text(120), phone: text(40), email: text(120), address: text(300), notes: text(500), priceListId: z.string().nullable(), marketingConsent: z.boolean(), active: z.boolean(), mergedInto: z.string().nullable(),
  /** The most this customer may owe. Empty follows the store's usual limit. */ creditLimitMinor: nonNeg.nullable().optional(),
  /** Every khata started after the first one, oldest first. An entry belongs to the last khata started before it. */ khatas: z.array(z.object({ no: z.number().int().min(2), startedAt: iso, byName: z.string(), note: text(200) })).max(500).optional(), ...mutable,
});
/** One line of a customer's khata. Above zero the customer owes more, below zero less. Never changed; a mistake gets a linked reversal. */
export const ReceivableEntry = z.object({
  id, number: z.string(), customerId: id, type: z.enum(['OPENING', 'SALE', 'RETURN', 'PAYMENT', 'ADJUST']), amountMinor: money, beforeMinor: money,
  docType: z.enum(['SALE', 'RETURN', 'KHATA']), docId: id, saleId: z.string().nullable(), dueOn: day.nullable(),
  receivedIn: z.enum(['DRAWER', 'OTHER']).nullable(), /** Set on a payment that came in online. */ online: OnlineWay.optional(), shiftId: z.string().nullable(), reason: text(300), reversalOf: z.string().nullable(),
  /** What an amount entered by hand was for. Goods on a receipt are on the receipt itself. */ productId: id.nullable().optional(), productName: text(200).optional(),
  /** The entry this one was written in place of, when a mistake was edited. */ correctionOf: id.optional(), ...posted,
});
export const Supplier = z.object({ id, name: text(120), norm: z.string(), contact: text(120), phone: text(40), email: text(120), address: text(300), terms: text(200), leadDays: nonNeg.max(365), active: z.boolean(), ...mutable });
export const PurchaseLine = z.object({ id, variantId: id, qty: z.number().int().positive(), accepted: nonNeg, rejected: nonNeg, unitCostMinor: nonNeg });
export const PurchaseOrder = z.object({
  id, number: z.string(), supplierId: id, locationId: id, status: z.enum(['DRAFT', 'ORDERED', 'PARTIAL', 'RECEIVED', 'CLOSED', 'CANCELLED']), lines: z.array(PurchaseLine).max(2000), note: text(500), expectedOn: day.nullable(), ...mutable,
});
export const GoodsReceipt = z.object({
  id, number: z.string(), poId: id, poNumber: z.string(), supplierId: id, supplierDoc: text(80), locationId: id, freightMinor: nonNeg,
  lines: z.array(z.object({ poLineId: id, variantId: id, accepted: nonNeg, rejected: nonNeg, rejectReason: text(200), unitCostMinor: nonNeg, landedMinor: nonNeg, serials: z.array(z.string()), lotCode: z.string(), expiry: day.nullable() })), ...posted,
});
export const SupplierReturn = z.object({ id, number: z.string(), supplierId: id, locationId: id, lines: z.array(z.object({ variantId: id, qty: z.number().int().positive(), state: z.enum(STOCK_STATES), valueMinor: nonNeg, serials: z.array(z.string()) })), reason: text(300), ...posted });
export const Transfer = z.object({
  id, number: z.string(), fromId: id, toId: id, status: z.enum(['IN_TRANSIT', 'PARTIAL', 'RECEIVED']), note: text(300), sentBy: z.string(),
  lines: z.array(z.object({ id, variantId: id, qty: z.number().int().positive(), received: nonNeg, valueMinor: nonNeg, receivedValueMinor: nonNeg, serials: z.array(z.string()), receivedSerials: z.array(z.string()), lots: z.array(z.object({ lotCode: z.string(), expiry: day.nullable(), qty: z.number().int().positive() })) })), ...mutable,
});
export const StockCount = z.object({
  id, number: z.string(), locationId: id, status: z.enum(['OPEN', 'POSTED', 'CANCELLED']), blind: z.boolean(), note: text(300), createdBy: z.string(),
  lines: z.array(z.object({ variantId: id, expectedQty: int, expectedVersion: nonNeg, counted: nonNeg.nullable(), reason: text(200) })).max(20000), postedAt: iso.nullable(), ...mutable,
});
export const ImportMode = z.enum(['CREATE', 'UPDATE', 'UPSERT', 'PRICES']);
export const ImportBatch = z.object({
  id, filename: text(200), fileDigest: z.string(), normDigest: z.string(), mode: ImportMode, locationId: id, mapping: z.record(z.string(), z.string()), sheet: z.string(),
  counts: z.object({ rows: nonNeg, productsCreated: nonNeg, productsUpdated: nonNeg, variantsCreated: nonNeg, variantsUpdated: nonNeg, unchanged: nonNeg, openingUnits: nonNeg, openingValueMinor: nonNeg, warnings: nonNeg }),
  status: z.enum(['COMMITTED', 'UNDONE']), undoneAt: iso.nullable(), ...posted,
});
export const ImportUndo = z.object({
  id, products: z.array(z.object({ id, created: z.boolean(), afterVersion: int, before: z.unknown() })),
  variants: z.array(z.object({ id, created: z.boolean(), afterVersion: int, stockVersion: int, openingQty: nonNeg, before: z.unknown() })),
});
export const ImportMapping = z.object({ id, name: text(80), columns: z.record(z.string(), z.string()), decimal: z.enum(['dot', 'comma']), idPrefix: z.string(), ...mutable });
export const Media = z.object({ id, mime: z.string(), width: int, height: int, bytes: int, sha256: z.string(), createdAt: iso });
export const Audit = z.object({
  id, at: iso, actorId: z.string(), actorName: z.string(), action: z.string(), target: z.string(), targetLabel: z.string(), outcome: z.enum(['OK', 'DENIED', 'FAILED']), requestId: z.string(), details: z.record(z.string(), z.unknown()),
});
export const Counter = z.object({ id, value: nonNeg });
export const Idempotency = z.object({ id, digest: z.string(), userId: z.string(), op: z.string(), at: iso, result: z.unknown() });

/** A place in a PC's own list of entries: every entry up to `seq`, and `part` changes of the one after it. `sum` is the checksum of entry `seq`. */
export const Place = z.object({ seq: nonNeg, part: nonNeg, sum: z.string().max(64) });
/** A PC that keeps its own copy of this shop, sells without internet and sends what it recorded. It proves who it is with a key, of which only a digest is kept here. */
export const Device = z.object({ id, name: text(60), code: z.string().regex(/^W\d{1,4}$/), keyHash: z.string(), registerId: id, active: z.boolean(), /** What it has sent so far. */ taken: Place, sentAt: iso.nullable(), seenAt: iso, app: text(40), ...mutable });
/** Kept only on such a PC: which shop it belongs to, and how far the two copies agree. The key itself is never in here. */
export const Link = z.object({ id: z.literal('link'), site: text(300), deviceId: id, code: z.string().regex(/^W\d{1,4}$/), name: text(60), registerId: id, /** The last entry of the shop that is known here, with its checksum. */ seq: nonNeg, sum: z.string().max(64), taken: Place, at: iso,
  /** Whether the two exchange by themselves. Otherwise only when somebody asks for it. */ auto: z.boolean().optional(),
  /** Which fields the program knew when it last took over everything. A newer program asks for everything once, because an older one left out what it did not know. */ shape: z.number().int().optional() });

export const TABLES = {
  settings: Settings, locations: Location, registers: Register, users: User, sessions: Session, categories: Category, brands: Brand, attributes: Attribute,
  products: Product, variants: Variant, promotions: Promotion, balances: Balance, movements: Movement, serials: Serial, lots: Lot, sales: Sale, returns: Return, exchanges: Exchange,
  prints: PrintLog, holds: Hold, shifts: Shift, drawer: DrawerEntry, expenses: Expense, customers: Customer, receivables: ReceivableEntry, suppliers: Supplier, purchaseOrders: PurchaseOrder,
  goodsReceipts: GoodsReceipt, supplierReturns: SupplierReturn, transfers: Transfer, counts: StockCount, imports: ImportBatch, importUndo: ImportUndo, importMappings: ImportMapping,
  media: Media, audit: Audit, counters: Counter, idempotency: Idempotency, devices: Device, link: Link,
} as const;
export type TableName = keyof typeof TABLES;
export type Rec<T extends TableName> = z.infer<(typeof TABLES)[T]>;
/** Records that can never be changed or removed once written. */
export const APPEND_ONLY: ReadonlySet<TableName> = new Set<TableName>(['movements', 'sales', 'returns', 'exchanges', 'prints', 'drawer', 'expenses', 'receivables', 'goodsReceipts', 'supplierReturns', 'audit', 'idempotency', 'media']);

/** Records that belong to one copy of the shop alone and are never sent to another: who is signed in, running numbers, request keys, and the link itself. */
export const OWN_TABLES: ReadonlySet<TableName> = new Set<TableName>(['sessions', 'counters', 'idempotency', 'devices', 'link']);

export type SettingsRec = Rec<'settings'>;
export type UserRec = Rec<'users'>;
export type ProductRec = Rec<'products'>;
export type VariantRec = Rec<'variants'>;
export type AttributeRec = Rec<'attributes'>;
export type BalanceRec = Rec<'balances'>;
export type SaleRec = Rec<'sales'>;
export type SaleLineRec = z.infer<typeof SaleLine>;
export type OnlineWayRec = z.infer<typeof OnlineWay>;
export type OnlinePartRec = z.infer<typeof OnlinePart>;
export type ReturnRec = Rec<'returns'>;
export type ReceivableRec = Rec<'receivables'>;
export type ShiftRec = Rec<'shifts'>;
export type DeviceRec = Rec<'devices'>;
export type LinkRec = Rec<'link'>;
export type PlaceRec = z.infer<typeof Place>;
export type StockState = (typeof STOCK_STATES)[number];
export type CartInput = z.input<typeof Cart>;
export type CartRec = z.infer<typeof Cart>;
export type TotalsRec = z.infer<typeof Totals>;
export type TaxVersionRec = z.infer<typeof TaxVersion>;
export type PromotionRec = Rec<'promotions'>;
export type ImportModeT = z.infer<typeof ImportMode>;
export type ApprovalUseRec = z.infer<typeof ApprovalUse>;
