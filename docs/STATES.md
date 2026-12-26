# States

How each record moves from step to step. The server enforces these rules. The person, the time and the reason are saved with every step.

| Record | Normal path | Other endings |
| --- | --- | --- |
| Import | Uploaded → checked → committed | Errors: nothing is written, fix the file and upload again. The preview expires, or prices changed meanwhile: check again. Committed → undone, only while none of its stock was used. |
| Held cart | `HELD` → `CLAIMED` → `SOLD` | `DISCARDED`. Resuming re-checks prices and stock. |
| Sale | Cart → total (quote) → posted | Price, offer, tax or stock changed: back to the cart with the new total. No answer from the server: the till looks the request up before anything can be sent again. |
| Return, exchange | Worked out → approved → posted | Refused: stock and cash stay as they were |
| Shift | `OPEN` → `COUNTING` → `CLOSED` | Keep selling: `COUNTING` → `OPEN`. A closed shift never reopens. |
| Approval | Given → used once | Expires after 5 minutes, after a restart, or when the cart changes |
| Purchase order | `DRAFT` → `ORDERED` → `PARTIAL` → `RECEIVED` | `CANCELLED` before anything arrives. `CLOSED` when the rest will not come. |
| Transfer | `IN_TRANSIT` → `PARTIAL` → `RECEIVED` | |
| Stock count | `OPEN` → `POSTED` | `CANCELLED`. Items that moved during the count must be counted again. |
| Khata entry | Posted | Deleted by a second, linked entry; for goods that is a return. Edited by deleting it and writing the right version in its place. Goods from an exchange are only changed with a return. |
| Khata of one customer | In use, full | A new one can be started once the last has an entry. It can be joined with the one before. Deleting a whole khata deletes each of its entries. |
| Serial number | `IN_STOCK` → `SOLD` | `DAMAGED`, `QUARANTINE`, `IN_TRANSIT`, `REMOVED`. A returned unit goes back to one of these. |
| Product | Draft → on sale → archived | An archived product can be put back on sale. Its codes stay reserved. |
| Sign-in | Open → locked → open | Ended by signing out, by time, by a new password, or when the account is switched off |

Sales, returns, exchanges, khata entries, drawer entries, stock movements, deliveries, expenses and audit entries are **never changed or deleted**. A mistake is corrected with a new, linked entry.

## Store

| State | What it means | What people see |
| --- | --- | --- |
| Ready | Everything works | The app |
| Starting | Records are being read, a few seconds | "The server is starting" |
| Writer halted | The disk did not confirm a write, so its result is unknown | Reading works, saving is refused. A restart settles it from what is on the disk. |
| Disk full | Too little space to save safely | Saving is refused with that reason. It continues by itself once there is space. |
| Recovery incident | A saved file is missing or damaged | A page with the file name and what to do. Nothing is deleted and no empty store is created. |
