# Decisions

Short notes on what was chosen and why.

## Left out: payments

The request ended with "No need for payment, skip for that, it's used only for me". This is how it was applied:

- **Every sale is settled in full** when Complete is pressed. There is no unpaid, part-paid or pending sale.
- "Cash received" is optional. It works out the change and is printed on the receipt.
- **All settled sales count as cash in the drawer.** If someone pays by card or bank transfer outside the app, record it as *Drop to safe* with a note, or the shift will show a shortage.
- Not built: card, bank and wallet methods, split payment, payment gateways and their reconciliation, store credit, customer credit and collections, loyalty points, and payments to suppliers.
- Because nothing waits for a payment, stock is not reserved. The server checks stock at the moment the sale is saved, so the last unit can be sold only once.
- No card numbers or banking details are asked for or stored anywhere.

In the acceptance list, A12 does not apply, nor do the mixed-payment and credit parts of A24. In the financial examples, the one with an external payment does not apply.

## Other choices

| Topic | Choice | Why |
| --- | --- | --- |
| Return without a receipt | Not offered on the till. Find the sale by item, date or customer instead. If it cannot be found, an admin records *Paid out* and a stock adjustment, each with a reason. | A refund that is not tied to a sale is the easiest one to abuse |
| Tax | Off until the owner chooses. Rates are added with a start date, never edited. | The app must not guess a rate, and old receipts must stay correct |
| Fiscal numbers | None. Registration details print exactly as typed. | No connection to a tax authority exists, so none is claimed |
| Two roles | Cashier and admin | One shop. The permission list behind them is finer, so roles can be added. |
| Offline | The till keeps the cart and waits. It does not sell while the server cannot be reached. | Two tills selling offline could sell the same unit. Run the server in the shop to be safe from internet outages. |
| Approvals and sign-in limits | Kept in memory | They are short. A restart clears them, which only means asking again. |
| Hosts that delete files, such as Vercel | The server refuses to open a store there unless the owner allows a trial. Every screen of a trial carries a warning. | An empty store would look normal and lose every sale at the next stop |
| Received units that were rejected | Recorded on the delivery, never in stock | Only goods you accept have value |
| Bundles | Selling a bundle takes its parts out of stock | Stock lives in one place only |
| Deleting a customer | Personal details are removed, receipts stay | Sales history must add up |

## Architecture

- **JSON files, one process.** Every change is one new numbered file with a checksum that also covers the previous one. A file counts only once it is complete and flushed to disk. Nothing is ever overwritten. The current state is kept in memory and rebuilt at start from the newest checkpoint and the files after it.
- **An operating-system lock** stops a second server from opening the same folder.
- **One queue for writes.** Imports and other large jobs do their work beside the queue and join it only to check and commit. They step aside while a sale is being saved.
- **If anything is missing or damaged, the store stays closed** and names the file. It never starts empty.
- **Limits of this design**: one server at a time, all current records in memory, no automatic failover. Storage sits behind its own package (`packages/storage-json`), so a database could replace it later without touching the business rules.
- **What it cannot protect against**: someone with administrator rights on the server can replace the files and the checksums. Keep encrypted copies out of their reach if that matters to you.
- **Receipt PDFs** use a built-in Western font plus Noto Naskh for Urdu and Arabic. Letters of other scripts print as "?" in the PDF. Printing from the browser uses the fonts of the computer and shows them all.
