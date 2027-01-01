# Launch checklist

Everything the software can check by itself has been checked; see the [test report](TEST-REPORT.md). What is left needs you, your equipment or your accountant. **Do not take real money until every line under "Must" is ticked.**

## Must

| ☐ | Check | Who |
| --- | --- | --- |
| ☐ | **Tax**: your accountant confirmed "no tax", or the rate, whether prices include it, and the start date | Owner, accountant |
| ☐ | **Receipt**: name, address, phone and any registration text are what the law in your area asks for. The app prints registration text as typed and does not check it. | Owner, accountant |
| ☐ | If your business must report sales to a tax authority through certified software: this app does **not** do that. Settle it before you start. | Owner, accountant |
| ☐ | **Receipt printer**: print a real receipt at 100% scale with no margins. Nothing is cut off, the paper cut is right and the code on it scans. | Owner, printer |
| ☐ | **Scanner**: scan 20 different items, some of them quickly one after another. Each adds the right item once. | Owner, scanner |
| ☐ | **Labels**: print a page on the real label stock and scan every label | Owner, label printer |
| ☐ | **Products**: item count, units and stock value after the import match your own list. Ten items checked by hand on the shelf. | Owner |
| ☐ | **Backup**: "Test restore" in the app says the backup can be restored. On Vercel: one backup is downloaded, and someone is named who does it every week. | Owner |
| ☐ | **Second copy**: a backup file is on another disk, and the key file or backup password is kept in a different place from the backups | Owner |
| ☐ | **Restore drill**: one full restore on this machine with the steps in [OPERATIONS.md](OPERATIONS.md#restore), or on Vercel into a second, empty [database](VERCEL.md#backups) | Owner |
| ☐ | **HTTPS**: every till opens the site without a certificate warning | Owner |
| ☐ | **Accounts**: one per person, no shared passwords, two-step sign-in on for admins, a second admin or the rescue steps known | Owner |
| ☐ | **Permissions**: signed in as a cashier, the back office does not open and no cost is visible | Owner |
| ☐ | **Practice day**: ten sales, one return, one exchange, one paid out, close the shift. The counted cash matches. Then **Reports, Ledger reconciliation** says "Matches" on every line. | Owner, cashier |
| ☐ | Practice sales are removed: start again with a fresh store (on Vercel, a new empty database) for real sales, and import the products once more | Owner |
| ☐ | **On Vercel only**: the till is fast enough from the shop, and **Usage** at Vercel and Turso after a practice day is well within your plans | Owner |

## Should

| ☐ | Check |
| --- | --- |
| ☐ | A paper pad and price list are ready for a power or server failure, and everyone knows sales are entered afterwards |
| ☐ | Server on a battery backup (UPS) |
| ☐ | An uptime monitor watches `/health/ready` |
| ☐ | The size of your shop is within the [measured limits](TEST-REPORT.md#measured-limits) |
| ☐ | Discount limit, return period and the largest cash difference in **Settings** suit you |
| ☐ | Everyone at the till chooses **Online** for EasyPaisa, JazzCash and bank transfers, and looks in your account before finishing the sale |
| ☐ | With the Windows program: print one receipt from it, pull the network cable, make a sale, plug it in again, press **Exchange with the website once** and find the sale on the website |
| ☐ | With the Windows program: the PC has a Windows password, and a backup of it is on another disk |

## Does not apply

Checking card terminals, payment gateways and refunds to cards: this version does not move any money itself. See [DECISIONS.md](DECISIONS.md#payments-cash-online-and-khata).
