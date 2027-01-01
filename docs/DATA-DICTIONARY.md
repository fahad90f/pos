# Data dictionary

Dictionary version 1, matching `schema: 1` in every commit file. Generated from `packages/contracts/src/records.ts` by `npm run docs`; do not edit by hand. Every record is checked against these schemas before it is written and again when it is read back.

## Conventions

- **Money** is a whole number of minor units. In PKR, `159000` is Rs 1,590.00. Field names end in `Minor`.
- **Quantities** are whole numbers in the smallest step of the unit. A piece has scale 0. A kilogram has scale 3, so `1500` is 1.5 kg.
- **Percentages** are hundredths of a percent and end in `Bps`. `1000` is 10%.
- **Times** are UTC. `businessDate` is the trading day in the store's own time zone, which starts at midnight.
- **IDs** are random and never reused. Every register sale gets a readable number such as `MAIN-2026-000123`.

## Files

Everything lives in one private folder (`POS_DATA_DIR`).

| Path | Contents | Safe to delete? |
| --- | --- | --- |
| `commits/000001/000000000001.json` | One file per change, numbered without gaps, 1,000 per folder. First line: SHA-256 of the rest. | **Never.** This is the store. |
| `payloads/<batch>/<part>.json` | The records of large changes such as imports. The commit lists each part with its size and checksum. | **Never** |
| `private-media/<id>` | Product images and logos | **Never** |
| `snapshots/<number>/` | Checkpoints that make starting faster. The newest three are kept. | Only with the server stopped. They are rebuilt. |
| `backups/` | Encrypted backups made by the app | Yes, once a copy exists elsewhere |
| `staging/` | Uploads being checked | Only with the server stopped |
| `indexes/` | Reserved. Search indexes are kept in memory and rebuilt at each start. | Yes |
| `writer.lock` | Held by the running server | No |

The backup key is kept outside this folder (`POS_BACKUP_KEY_FILE`).

### In a database

With `TURSO_DATABASE_URL` set, the same contents go into five tables, and nothing is kept in the folder except uploads being checked.

| Table | Contents | Safe to delete? |
| --- | --- | --- |
| `pos_commits` | One row per change, with the same number, checksum and body as a commit file | **Never.** This is the store. |
| `pos_blobs` | Records of large changes, images, checkpoint parts, and uploads being checked | **Never** |
| `pos_checkpoints` | Which checkpoints are complete | Leave it to the app |
| `pos_attempts`, `pos_seen` | Failed sign-ins and the last activity of each session | Leave it to the app |

### A commit

| Field | Meaning |
| --- | --- |
| `schemaVersion` | Version of this dictionary |
| `seq` | Position in the history: 1, 2, 3 and so on |
| `prev` | Checksum of the commit before it, so a removed or altered file is noticed |
| `txId`, `requestId` | Which transaction and which request made it |
| `requestDigest` | Fingerprint of the request, used to tell a repeat from a different request |
| `at`, `businessDate`, `actorId`, `op` | When, on which trading day, by whom, doing what |
| `changes` | Every record written: table `t`, `id` and full record `r`. `r` is `null` for a removed record. |
| `payloads` | Parts of a large change, each with path, size and SHA-256 |

One commit holds a whole operation. A sale's receipt, stock movements, balances, drawer entry, counter, audit entry and stored answer are all in the same file, so either all of it exists or none of it does.

## How the figures are defined

| Figure | Definition |
| --- | --- |
| Gross sales | Unit prices times quantities, plus line fees, before discounts |
| Discounts | Offers, line discounts and the shared-out order discount |
| Returns | Value of goods taken back, counted on the day of the return, whatever day the sale was |
| Net sales | Gross sales less discounts and returns, without tax. For tax-inclusive prices the tax is taken out first. |
| Receipts | Posted sales. An exchange counts its new sale once. |
| Average receipt | Net sales of the day divided by its receipts |
| Cost of goods | Average cost at the moment of each sale, less the cost of returned goods |
| Gross profit | Net sales less cost of goods |
| Margin | Gross profit divided by net sales |
| Expenses | Recorded expenses less reversals. They are never taken out of gross profit. The profit estimate report subtracts them once, on its own line. |
| Expected cash | Opening cash + sales + paid in − refunds − paid out − drops − expenses paid from the drawer. Online payments are never part of it |
| Variance | Counted cash less expected cash |
| Stock value | Carrying value of what is on hand, at moving average cost |
| Low stock | Active items at or below their reorder level, including those with none |
| Out of stock | Active items with nothing to sell |

## Records

### settings

One record with the store details, receipt, tax, discount, return, shift, scanner, shortcut, security, catalog, price list, unit and backup settings.

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | `settings` | Permanent ID |
| `store` | { name, address, phone, email, logoMediaId, registrationFields, returnPolicy } |  |
| `storeCode` | string |  |
| `currency` | { code, decimals, symbol } |  |
| `timeZone` | string |  |
| `receipt` | { width, footer, showSku } |  |
| `tax` | { configured, versions } |  |
| `discounts` | { cashierMaxBps, maxCombinedBps, stackManualOnPromotion } |  |
| `returns` | { windowDays, requireApproval } |  |
| `shift` | { varianceApprovalMinor, denominations } |  |
| `scanner` | { prefix, suffix, submitKey, beep } |  |
| `shortcuts` | { search, quantity, customer, hold, complete } |  |
| `security` | { idleLockMinutes, sessionHours } |  |
| `catalog` | { skuPattern, generationConfirmAbove, largeChangeBps, expiryAlertDays, blockExpired } |  |
| `priceLists` | list of { id, name } |  |
| `units` | list of { code, label, scale, step } |  |
| `backups` | { intervalHours, keep } |  |
| `expenseCategories` | list of string |  |
| `credit` | { enabled, limitMinor, dueDays } |  |
| `version` | integer | Rises with every change; edits must name the version they saw |
| `createdAt` | string | When it was created (UTC) |
| `updatedAt` | string | Last change (UTC) |

### locations

Places that hold stock. `MAIN` always exists.

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | string | Permanent ID |
| `code` | string |  |
| `name` | string |  |
| `active` | boolean | Off hides it without deleting history |
| `version` | integer | Rises with every change; edits must name the version they saw |
| `createdAt` | string | When it was created (UTC) |
| `updatedAt` | string | Last change (UTC) |

### registers

Tills. Each belongs to one location.

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | string | Permanent ID |
| `code` | string |  |
| `name` | string |  |
| `locationId` | string | Refers to the location |
| `active` | boolean | Off hides it without deleting history |
| `version` | integer | Rises with every change; edits must name the version they saw |
| `createdAt` | string | When it was created (UTC) |
| `updatedAt` | string | Last change (UTC) |

### users

Staff accounts. Passwords, PINs and recovery codes are stored only as Argon2id hashes. The two-step secret (`mfa.secret`) has to be readable, so protect the data folder.

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | string | Permanent ID |
| `username` | string |  |
| `usernameNorm` | string | Folded copy used to keep names unique |
| `name` | string |  |
| `role` | `CASHIER`, `ADMIN` |  |
| `passwordHash` | string |  |
| `pinHash` | string or null |  |
| `active` | boolean | Off hides it without deleting history |
| `registerIds` | list of string | Refers to the register |
| `locationIds` | list of string | Refers to the location |
| `mfa` | { secret, recovery, lastStep } or empty |  |
| `prefs` | map |  |
| `version` | integer | Rises with every change; edits must name the version they saw |
| `createdAt` | string | When it was created (UTC) |
| `updatedAt` | string | Last change (UTC) |

### sessions

Open sign-ins. `id` is a SHA-256 digest of the cookie; the cookie value itself is never stored.

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | string | Permanent ID |
| `userId` | string | Refers to the user |
| `createdAt` | string | When it was created (UTC) |
| `expiresAt` | string |  |
| `csrf` | string |  |
| `locked` | boolean |  |
| `revokedAt` | string or empty |  |
| `registerId` | string or empty | Refers to the register |

### categories

Product categories.

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | string | Permanent ID |
| `name` | string |  |
| `norm` | string |  |
| `active` | boolean | Off hides it without deleting history |
| `version` | integer | Rises with every change; edits must name the version they saw |
| `createdAt` | string | When it was created (UTC) |
| `updatedAt` | string | Last change (UTC) |

### brands

Product brands.

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | string | Permanent ID |
| `name` | string |  |
| `norm` | string |  |
| `active` | boolean | Off hides it without deleting history |
| `version` | integer | Rises with every change; edits must name the version they saw |
| `createdAt` | string | When it was created (UTC) |
| `updatedAt` | string | Last change (UTC) |

### attributes

Options that tell items apart, such as color or size, with their values and swatches. New options need no code change.

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | string | Permanent ID |
| `key` | string |  |
| `label` | string |  |
| `values` | list of { id, code, label, norm, swatch } |  |
| `version` | integer | Rises with every change; edits must name the version they saw |
| `createdAt` | string | When it was created (UTC) |
| `updatedAt` | string | Last change (UTC) |

### products

Product families. `code` is the parent code in the import file.

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | string | Permanent ID |
| `code` | string |  |
| `codeNorm` | string | Folded copy used to keep names unique |
| `name` | string |  |
| `description` | string |  |
| `categoryId` | string or empty | Refers to the category |
| `brandId` | string or empty | Refers to the brand |
| `attributeIds` | list of string | Refers to the attribute |
| `unit` | string |  |
| `tracking` | `NONE`, `SERIAL`, `LOT` |  |
| `taxClass` | `STANDARD`, `EXEMPT` |  |
| `kind` | `STANDARD`, `BUNDLE` |  |
| `active` | boolean | Off hides it without deleting history |
| `draft` | boolean |  |
| `favorite` | boolean |  |
| `imageIds` | list of string | Refers to the image |
| `basePriceMinor` | integer | Money in minor units (paisa) |
| `baseCostMinor` | integer | Money in minor units (paisa) |
| `surcharges` | map |  |
| `boxQty` | integer or empty |  |
| `group` | string or empty |  |
| `tone` | string or empty |  |
| `version` | integer | Rises with every change; edits must name the version they saw |
| `createdAt` | string | When it was created (UTC) |
| `updatedAt` | string | Last change (UTC) |

### variants

Sellable items. `comboKey` makes each combination of options unique inside a product. `priceSource` says whether the price is the item’s own or follows base price plus surcharges. `retired` holds old SKUs that still scan.

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | string | Permanent ID |
| `productId` | string | Refers to the product |
| `sku` | string |  |
| `skuNorm` | string | Folded copy used to keep names unique |
| `barcodes` | list of { code, type } |  |
| `retired` | list of string |  |
| `options` | map |  |
| `comboKey` | string |  |
| `priceMinor` | integer | Money in minor units (paisa) |
| `priceSource` | `EXPLICIT`, `INHERITED` |  |
| `costMinor` | integer | Money in minor units (paisa) |
| `active` | boolean | Off hides it without deleting history |
| `tiers` | list of { minQty, priceMinor } |  |
| `listPrices` | map |  |
| `components` | list of { variantId, qty } |  |
| `supplierRefs` | list of { supplierId, sku, packSize } |  |
| `seq` | integer |  |
| `version` | integer | Rises with every change; edits must name the version they saw |
| `createdAt` | string | When it was created (UTC) |
| `updatedAt` | string | Last change (UTC) |

### promotions

Automatic offers and coupons.

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | string | Permanent ID |
| `name` | string |  |
| `active` | boolean | Off hides it without deleting history |
| `priority` | integer |  |
| `startsAt` | string or empty |  |
| `endsAt` | string or empty |  |
| `kind` | `PERCENT`, `FIXED`, `PRICE` |  |
| `valueBpsOrMinor` | integer | Money in minor units (paisa) |
| `minQty` | integer |  |
| `coupon` | string or null |  |
| `scope` | `ALL`, `PRODUCT`, `VARIANT`, `CATEGORY`, `BRAND` |  |
| `scopeIds` | list of string | Refers to the scope |
| `version` | integer | Rises with every change; edits must name the version they saw |
| `createdAt` | string | When it was created (UTC) |
| `updatedAt` | string | Last change (UTC) |

### balances

Current stock per item and location: quantity `q` and carrying value `v` for each state. `stockVersion` rises with every movement and protects counts.

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | string | Permanent ID |
| `variantId` | string | Refers to the variant |
| `locationId` | string | Refers to the location |
| `sellable` | { q, v } |  |
| `damaged` | { q, v } |  |
| `quarantine` | { q, v } |  |
| `reorderLevel` | integer |  |
| `targetLevel` | integer |  |
| `stockVersion` | integer |  |
| `version` | integer | Rises with every change; edits must name the version they saw |
| `updatedAt` | string | Last change (UTC) |

### movements

The stock ledger. Balances always equal the sum of the movements. **Never changed or removed once written.**

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | string | Permanent ID |
| `variantId` | string | Refers to the variant |
| `locationId` | string | Refers to the location |
| `state` | `sellable`, `damaged`, `quarantine` |  |
| `qty` | integer | Quantity in the smallest step of the unit |
| `valueMinor` | integer | Money in minor units (paisa) |
| `type` | `OPENING`, `SALE`, `RETURN`, `ADJUST`, `WRITE_OFF`, `COUNT`, `RECEIPT`, `SUPPLIER_RETURN`, `TRANSFER_OUT`, `TRANSFER_IN`, `RECLASSIFY`, `IMPORT_UNDO`, `KIT` |  |
| `docType` | string | The document that caused it |
| `docId` | string | The document that caused it |
| `docNo` | string | The document that caused it |
| `lineId` | string or null | Refers to the line |
| `reason` | string | Why, as typed by the person |
| `serials` | list of string |  |
| `lotId` | string | Refers to the lot |
| `at` | string | When it was posted (UTC) |
| `businessDate` | string | Trading day in the store’s time zone |
| `offset` | string | UTC offset of the store at that moment |
| `actorId` | string | Who did it |
| `actorName` | string | Their name at that moment |

### serials

Units tracked by serial number.

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | string | Permanent ID |
| `variantId` | string | Refers to the variant |
| `serial` | string |  |
| `status` | `IN_STOCK`, `SOLD`, `DAMAGED`, `QUARANTINE`, `IN_TRANSIT`, `REMOVED` | Current step; see STATES.md |
| `locationId` | string or empty | Refers to the location |
| `saleId` | string or empty | Refers to the sale |
| `updatedAt` | string | Last change (UTC) |

### lots

Batches with an expiry date.

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | string | Permanent ID |
| `variantId` | string | Refers to the variant |
| `locationId` | string | Refers to the location |
| `lotCode` | string |  |
| `expiry` | string or empty |  |
| `qty` | integer | Quantity in the smallest step of the unit |
| `updatedAt` | string | Last change (UTC) |

### sales

Issued receipts. Names, prices, tax, costs and store details are copied in, so later changes never alter a receipt. **Never changed or removed once written.**

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | string | Permanent ID |
| `number` | string | Number people see on paper |
| `lookup` | string | Random code in the receipt’s QR code |
| `locationId` | string | Refers to the location |
| `registerId` | string | Refers to the register |
| `registerName` | string | Name of the register at that moment |
| `shiftId` | string | Refers to the shift |
| `customerId` | string or null | Refers to the customer |
| `customerName` | string or null | Name of the customer at that moment |
| `lines` | list of { id, variantId, productId, sku, productName, optionText, options, categoryId, brandId, categoryName, brandName, qty, unit, scale, unitPriceMinor, price, feeMinor, note, grossMinor, promoDiscountMinor, lineDiscountMinor, orderDiscountMinor, discountMinor, promotionId, promotionName, taxMode, taxBps, taxMinor, netMinor, totalMinor, costMinor, serials, lots, components, boxQty } | Its items |
| `totals` | { grossMinor, discountMinor, netMinor, taxMinor, totalMinor } | Gross, discount, net, tax and total |
| `cashReceivedMinor` | integer or empty | Money in minor units (paisa) |
| `changeMinor` | integer | Money in minor units (paisa) |
| `couponCode` | string or null |  |
| `note` | string |  |
| `exchangeId` | string or null | Refers to the exchange |
| `storeSnapshot` | { name, address, phone, email, logoMediaId, registrationFields, returnPolicy, footer, currency, decimals, taxName } |  |
| `approvals` | list of { id, action, approverId, approverName, reason } | Admin approvals used |
| `overrideReason` | string or null |  |
| `credit` | { amountMinor, beforeMinor, dueOn, khataNo } |  |
| `owedMinor` | integer | Money in minor units (paisa) |
| `online` | { via, ref, amountMinor } |  |
| `at` | string | When it was posted (UTC) |
| `businessDate` | string | Trading day in the store’s time zone |
| `offset` | string | UTC offset of the store at that moment |
| `actorId` | string | Who did it |
| `actorName` | string | Their name at that moment |

### returns

Return notes linked to the lines of the original sale. **Never changed or removed once written.**

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | string | Permanent ID |
| `number` | string | Number people see on paper |
| `saleId` | string | Refers to the sale |
| `saleNumber` | string |  |
| `locationId` | string | Refers to the location |
| `registerId` | string | Refers to the register |
| `shiftId` | string | Refers to the shift |
| `lines` | list of { id, saleLineId, variantId, sku, productName, optionText, qty, scale, disposition, grossMinor, discountMinor, netMinor, taxMinor, totalMinor, costMinor, serials } | Its items |
| `totals` | { grossMinor, discountMinor, netMinor, taxMinor, totalMinor } | Gross, discount, net, tax and total |
| `reason` | string | Why, as typed by the person |
| `exchangeId` | string or null | Refers to the exchange |
| `approvals` | list of { id, action, approverId, approverName, reason } | Admin approvals used |
| `customerId` | string or null | Refers to the customer |
| `credit` | { amountMinor, beforeMinor } |  |
| `online` | { via, ref, amountMinor } |  |
| `at` | string | When it was posted (UTC) |
| `businessDate` | string | Trading day in the store’s time zone |
| `offset` | string | UTC offset of the store at that moment |
| `actorId` | string | Who did it |
| `actorName` | string | Their name at that moment |

### exchanges

Links a return and its replacement sale. Only the difference is settled: through the drawer, online or on the khata. **Never changed or removed once written.**

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | string | Permanent ID |
| `saleId` | string | Refers to the sale |
| `returnId` | string | Refers to the return |
| `newSaleId` | string | Refers to the new sale |
| `returnTotalMinor` | integer | Money in minor units (paisa) |
| `newTotalMinor` | integer | Money in minor units (paisa) |
| `differenceMinor` | integer | Money in minor units (paisa) |
| `creditMinor` | integer | Money in minor units (paisa) |
| `online` | { via, ref, amountMinor } |  |
| `at` | string | When it was posted (UTC) |
| `businessDate` | string | Trading day in the store’s time zone |
| `offset` | string | UTC offset of the store at that moment |
| `actorId` | string | Who did it |
| `actorName` | string | Their name at that moment |

### prints

One entry for each time a receipt was printed. Copy numbers come from here. **Never changed or removed once written.**

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | string | Permanent ID |
| `docType` | `SALE`, `RETURN` | The document that caused it |
| `docId` | string | The document that caused it |
| `n` | integer |  |
| `at` | string | When it was posted (UTC) |
| `actorId` | string | Who did it |

### holds

Parked carts. They do not reserve stock.

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | string | Permanent ID |
| `ref` | string |  |
| `nickname` | string |  |
| `ownerId` | string | Refers to the owner |
| `ownerName` | string | Name of the owner at that moment |
| `registerId` | string | Refers to the register |
| `locationId` | string | Refers to the location |
| `cart` | { lines, customerId, coupon, orderDiscount, reason, note } |  |
| `totalMinor` | integer | Money in minor units (paisa) |
| `status` | `HELD`, `CLAIMED`, `SOLD`, `DISCARDED` | Current step; see STATES.md |
| `claimedBy` | string or null |  |
| `version` | integer | Rises with every change; edits must name the version they saw |
| `createdAt` | string | When it was created (UTC) |
| `updatedAt` | string | Last change (UTC) |

### shifts

Register shifts from opening cash to the counted close.

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | string | Permanent ID |
| `number` | string | Number people see on paper |
| `registerId` | string | Refers to the register |
| `registerName` | string | Name of the register at that moment |
| `locationId` | string | Refers to the location |
| `businessDate` | string | Trading day in the store’s time zone |
| `openedById` | string | Refers to the opened by |
| `openedByName` | string | Name of the opened by at that moment |
| `operatorId` | string | Refers to the operator |
| `operatorName` | string | Name of the operator at that moment |
| `openingMinor` | integer | Money in minor units (paisa) |
| `status` | `OPEN`, `COUNTING`, `CLOSED` | Current step; see STATES.md |
| `countedMinor` | integer or empty | Money in minor units (paisa) |
| `countLines` | list of { denominationMinor, count } |  |
| `expectedMinor` | integer or empty | Money in minor units (paisa) |
| `varianceMinor` | integer or empty | Money in minor units (paisa) |
| `closedAt` | string or empty |  |
| `closedById` | string or null | Refers to the closed by |
| `closedByName` | string or null | Name of the closed by at that moment |
| `note` | string |  |
| `approvals` | list of { id, action, approverId, approverName, reason } | Admin approvals used |
| `report` | map or empty |  |
| `version` | integer | Rises with every change; edits must name the version they saw |
| `createdAt` | string | When it was created (UTC) |
| `updatedAt` | string | Last change (UTC) |

### drawer

Every change of drawer cash. Expected cash is their sum. **Never changed or removed once written.**

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | string | Permanent ID |
| `shiftId` | string | Refers to the shift |
| `type` | `OPENING`, `SALE`, `REFUND`, `EXCHANGE`, `PAID_IN`, `PAID_OUT`, `DROP`, `EXPENSE`, `COLLECTION` |  |
| `amountMinor` | integer | Money in minor units (paisa) |
| `docId` | string or null | The document that caused it |
| `docNo` | string | The document that caused it |
| `reason` | string | Why, as typed by the person |
| `at` | string | When it was posted (UTC) |
| `businessDate` | string | Trading day in the store’s time zone |
| `offset` | string | UTC offset of the store at that moment |
| `actorId` | string | Who did it |
| `actorName` | string | Their name at that moment |

### expenses

Business expenses. Corrected with a linked reversal, never edited. **Never changed or removed once written.**

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | string | Permanent ID |
| `number` | string | Number people see on paper |
| `category` | string |  |
| `payee` | string |  |
| `date` | string |  |
| `amountMinor` | integer | Money in minor units (paisa) |
| `paidFrom` | `DRAWER`, `OTHER` |  |
| `shiftId` | string or null | Refers to the shift |
| `note` | string |  |
| `reversalOf` | string or null |  |
| `locationId` | string | Refers to the location |
| `at` | string | When it was posted (UTC) |
| `businessDate` | string | Trading day in the store’s time zone |
| `offset` | string | UTC offset of the store at that moment |
| `actorId` | string | Who did it |
| `actorName` | string | Their name at that moment |

### customers

Customer records. Anonymizing keeps receipts and removes personal details.

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | string | Permanent ID |
| `name` | string |  |
| `phone` | string |  |
| `email` | string |  |
| `address` | string |  |
| `notes` | string |  |
| `priceListId` | string or null | Refers to the price list |
| `marketingConsent` | boolean |  |
| `active` | boolean | Off hides it without deleting history |
| `mergedInto` | string or null |  |
| `creditLimitMinor` | integer or empty | Money in minor units (paisa) |
| `khatas` | list of { no, startedAt, byName, note } |  |
| `version` | integer | Rises with every change; edits must name the version they saw |
| `createdAt` | string | When it was created (UTC) |
| `updatedAt` | string | Last change (UTC) |

### receivables

The khata: every change to what a customer owes, with the document it came from. A balance is their sum. Corrected with a linked reversal, never edited. **Never changed or removed once written.**

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | string | Permanent ID |
| `number` | string | Number people see on paper |
| `customerId` | string | Refers to the customer |
| `type` | `OPENING`, `SALE`, `RETURN`, `PAYMENT`, `ADJUST` |  |
| `amountMinor` | integer | Money in minor units (paisa) |
| `beforeMinor` | integer | Money in minor units (paisa) |
| `docType` | `SALE`, `RETURN`, `KHATA` | The document that caused it |
| `docId` | string | The document that caused it |
| `saleId` | string or null | Refers to the sale |
| `dueOn` | string or empty |  |
| `receivedIn` | `DRAWER`, `OTHER` or empty |  |
| `online` | { via, ref } |  |
| `shiftId` | string or null | Refers to the shift |
| `reason` | string | Why, as typed by the person |
| `reversalOf` | string or null |  |
| `productId` | string or empty | Refers to the product |
| `productName` | string | Name of the product at that moment |
| `correctionOf` | string |  |
| `at` | string | When it was posted (UTC) |
| `businessDate` | string | Trading day in the store’s time zone |
| `offset` | string | UTC offset of the store at that moment |
| `actorId` | string | Who did it |
| `actorName` | string | Their name at that moment |

### suppliers

Suppliers.

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | string | Permanent ID |
| `name` | string |  |
| `norm` | string |  |
| `contact` | string |  |
| `phone` | string |  |
| `email` | string |  |
| `address` | string |  |
| `terms` | string |  |
| `leadDays` | integer |  |
| `active` | boolean | Off hides it without deleting history |
| `version` | integer | Rises with every change; edits must name the version they saw |
| `createdAt` | string | When it was created (UTC) |
| `updatedAt` | string | Last change (UTC) |

### purchaseOrders

Orders to suppliers with accepted and rejected quantities per line.

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | string | Permanent ID |
| `number` | string | Number people see on paper |
| `supplierId` | string | Refers to the supplier |
| `locationId` | string | Refers to the location |
| `status` | `DRAFT`, `ORDERED`, `PARTIAL`, `RECEIVED`, `CLOSED`, `CANCELLED` | Current step; see STATES.md |
| `lines` | list of { id, variantId, qty, accepted, rejected, unitCostMinor } | Its items |
| `note` | string |  |
| `expectedOn` | string or empty |  |
| `version` | integer | Rises with every change; edits must name the version they saw |
| `createdAt` | string | When it was created (UTC) |
| `updatedAt` | string | Last change (UTC) |

### goodsReceipts

Deliveries. Freight is shared over the accepted units and becomes part of their cost. **Never changed or removed once written.**

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | string | Permanent ID |
| `number` | string | Number people see on paper |
| `poId` | string | Refers to the po |
| `poNumber` | string |  |
| `supplierId` | string | Refers to the supplier |
| `supplierDoc` | string |  |
| `locationId` | string | Refers to the location |
| `freightMinor` | integer | Money in minor units (paisa) |
| `lines` | list of { poLineId, variantId, accepted, rejected, rejectReason, unitCostMinor, landedMinor, serials, lotCode, expiry } | Its items |
| `at` | string | When it was posted (UTC) |
| `businessDate` | string | Trading day in the store’s time zone |
| `offset` | string | UTC offset of the store at that moment |
| `actorId` | string | Who did it |
| `actorName` | string | Their name at that moment |

### supplierReturns

Stock sent back to a supplier. **Never changed or removed once written.**

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | string | Permanent ID |
| `number` | string | Number people see on paper |
| `supplierId` | string | Refers to the supplier |
| `locationId` | string | Refers to the location |
| `lines` | list of { variantId, qty, state, valueMinor, serials } | Its items |
| `reason` | string | Why, as typed by the person |
| `at` | string | When it was posted (UTC) |
| `businessDate` | string | Trading day in the store’s time zone |
| `offset` | string | UTC offset of the store at that moment |
| `actorId` | string | Who did it |
| `actorName` | string | Their name at that moment |

### transfers

Stock moving between locations. It is in transit until received.

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | string | Permanent ID |
| `number` | string | Number people see on paper |
| `fromId` | string | Refers to the from |
| `toId` | string | Refers to the to |
| `status` | `IN_TRANSIT`, `PARTIAL`, `RECEIVED` | Current step; see STATES.md |
| `note` | string |  |
| `sentBy` | string |  |
| `lines` | list of { id, variantId, qty, received, valueMinor, receivedValueMinor, serials, receivedSerials, lots } | Its items |
| `version` | integer | Rises with every change; edits must name the version they saw |
| `createdAt` | string | When it was created (UTC) |
| `updatedAt` | string | Last change (UTC) |

### counts

Stock counts with the stock version seen when each item was counted.

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | string | Permanent ID |
| `number` | string | Number people see on paper |
| `locationId` | string | Refers to the location |
| `status` | `OPEN`, `POSTED`, `CANCELLED` | Current step; see STATES.md |
| `blind` | boolean |  |
| `note` | string |  |
| `createdBy` | string |  |
| `lines` | list of { variantId, expectedQty, expectedVersion, counted, reason } | Its items |
| `postedAt` | string or empty |  |
| `version` | integer | Rises with every change; edits must name the version they saw |
| `createdAt` | string | When it was created (UTC) |
| `updatedAt` | string | Last change (UTC) |

### imports

Committed import batches with the file digest that blocks a second run.

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | string | Permanent ID |
| `filename` | string |  |
| `fileDigest` | string |  |
| `normDigest` | string |  |
| `mode` | `CREATE`, `UPDATE`, `UPSERT`, `PRICES` | How it was applied |
| `locationId` | string | Refers to the location |
| `mapping` | map |  |
| `sheet` | string |  |
| `counts` | { rows, productsCreated, productsUpdated, variantsCreated, variantsUpdated, unchanged, openingUnits, openingValueMinor, warnings } |  |
| `status` | `COMMITTED`, `UNDONE` | Current step; see STATES.md |
| `undoneAt` | string or empty |  |
| `at` | string | When it was posted (UTC) |
| `businessDate` | string | Trading day in the store’s time zone |
| `offset` | string | UTC offset of the store at that moment |
| `actorId` | string | Who did it |
| `actorName` | string | Their name at that moment |

### importUndo

What is needed to reverse an import safely.

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | string | Permanent ID |
| `products` | list of { id, created, afterVersion, before } |  |
| `variants` | list of { id, created, afterVersion, stockVersion, openingQty, before } |  |

### importMappings

Saved column mappings.

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | string | Permanent ID |
| `name` | string |  |
| `columns` | map |  |
| `decimal` | `dot`, `comma` |  |
| `idPrefix` | string |  |
| `version` | integer | Rises with every change; edits must name the version they saw |
| `createdAt` | string | When it was created (UTC) |
| `updatedAt` | string | Last change (UTC) |

### media

Re-encoded product images and logos. The files are in `private-media/`. **Never changed or removed once written.**

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | string | Permanent ID |
| `mime` | string |  |
| `width` | integer |  |
| `height` | integer |  |
| `bytes` | integer |  |
| `sha256` | string |  |
| `createdAt` | string | When it was created (UTC) |

### audit

Who did what and when. Secrets are never included. **Never changed or removed once written.**

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | string | Permanent ID |
| `at` | string | When it was posted (UTC) |
| `actorId` | string | Who did it |
| `actorName` | string | Their name at that moment |
| `action` | string |  |
| `target` | string |  |
| `targetLabel` | string |  |
| `outcome` | `OK`, `DENIED`, `FAILED` |  |
| `requestId` | string | Refers to the request |
| `details` | map |  |

### counters

Last number used for receipts, returns and other documents.

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | string | Permanent ID |
| `value` | integer |  |

### idempotency

The result stored for each request key, so a repeated request returns the first result. **Never changed or removed once written.**

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | string | Permanent ID |
| `digest` | string |  |
| `userId` | string | Refers to the user |
| `op` | string |  |
| `at` | string | When it was posted (UTC) |
| `result` | any |  |

### devices

Windows PCs that keep their own copy of this shop. Only a digest of each PC’s key is stored. `taken` says how much of what the PC recorded has arrived.

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | string | Permanent ID |
| `name` | string |  |
| `code` | string |  |
| `keyHash` | string |  |
| `registerId` | string | Refers to the register |
| `active` | boolean | Off hides it without deleting history |
| `taken` | { seq, part, sum } |  |
| `sentAt` | string or empty |  |
| `seenAt` | string |  |
| `app` | string |  |
| `version` | integer | Rises with every change; edits must name the version they saw |
| `createdAt` | string | When it was created (UTC) |
| `updatedAt` | string | Last change (UTC) |

### link

Only on such a PC: the shop it belongs to and how far the two copies agree.

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | `link` | Permanent ID |
| `site` | string |  |
| `deviceId` | string | Refers to the device |
| `code` | string |  |
| `name` | string |  |
| `registerId` | string | Refers to the register |
| `seq` | integer |  |
| `sum` | string |  |
| `taken` | { seq, part, sum } |  |
| `at` | string | When it was posted (UTC) |
| `auto` | boolean |  |
| `shape` | integer |  |
