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
