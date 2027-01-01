# Decisions

Short notes on what was chosen and why.

## Payments: cash, online and khata

The first request ended with "No need for payment, skip for that, it's used only for me". This is how it was applied:

- **Every sale is settled in full** when Complete is pressed, in cash or, since these were asked for, online or on the customer's khata. One sale can be split over them. There is no pending sale.
- "Cash received" is optional. It works out the change and is printed on the receipt.
- **Online means the customer sent the money themselves**, with EasyPaisa, JazzCash or a bank transfer. The app notes the way, the amount and the transaction ID. It is not connected to any of them, so it cannot tell whether the money arrived. The person at the till checks that first.
- **Only cash counts in the drawer.** Online money has its own totals on the shift report and its own report, so the evening count stays right.
- The transaction ID is optional. A till that refuses a sale because a message is late would only teach people to type anything.
- If someone pays by card on a separate machine, record it as *Bank transfer*.
- Not built: card payments, payment gateways and their reconciliation, store credit notes, loyalty points, and payments to suppliers.
- Because nothing waits for a payment, stock is not reserved. The server checks stock at the moment the sale is saved, so the last unit can be sold only once.
- No card numbers, account numbers or PINs are asked for or stored anywhere.

How khata works:

- **It is off until the owner switches it on**, and needs a named customer. The usual limit starts at 0.
- **The balance is the sum of the entries.** It is never typed in or stored on the customer, so it cannot drift. *Ledger reconciliation* checks it against the receipts.
- **A payment is not a sale.** Revenue is counted once, when the goods leave.
- **Payments settle the oldest bill first.** That decides which bills are late.
- **Returns lower the khata first**, so nobody gets cash for goods they have not paid for.
- **Goods given from the khata page are an ordinary sale** by "Back office", without a shift and wholly on khata. So stock, revenue, tax and receipts need no second set of rules.
- **The balance on a slip is saved with the sale**, so a reprint shows what was owed that day, not today.
- **A second khata is a new page, not a second debt.** The balance, the limit and the due dates belong to the customer. Payments clear the oldest bill first, whichever khata it is on.
- **Delete and Edit never remove a record.** Delete writes the opposite entry; for goods that is a return of everything that was left. Edit does the same and then writes the right version, which takes the old date, due date and place in the khata. Neither is counted twice, and the wrong version stays readable.

In the acceptance list, A12 does not apply, nor does the store-credit part of A24. In the financial examples, the one with an external payment does not apply.

## Other choices

| Topic | Choice | Why |
| --- | --- | --- |
| Return without a receipt | Not offered on the till. Find the sale by item, date or customer instead. If it cannot be found, an admin records *Paid out* and a stock adjustment, each with a reason. | A refund that is not tied to a sale is the easiest one to abuse |
| Tax | Off until the owner chooses. Rates are added with a start date, never edited. | The app must not guess a rate, and old receipts must stay correct |
| Fiscal numbers | None. Registration details print exactly as typed. | No connection to a tax authority exists, so none is claimed |
| Two roles | Cashier and admin | One shop. The permission list behind them is finer, so roles can be added. |
| Offline | In the browser the till keeps the cart and waits while the server cannot be reached. The [Windows program](WINDOWS.md) has its own copy of the shop and goes on selling. | A browser is a poor place for the only copy of a sale. The program keeps it in the same checked files as a server does. |
| Two copies of the shop | A PC records first and exchanges later. Sales, khata and stock movements of both sides are kept, balances are added up, typed fields are joined with the later change winning, and the owner gets a note about anything doubtful. | Refusing a sale that has already happened at the counter would only hide it. The same last piece can be sold twice; then the stock says so. |
| When a PC exchanges | Only when an admin asks, unless an admin lets it happen by itself | The owner wants a till that does nothing on the internet by itself. Until then its sales are on that PC alone, so the program asks for backups. |
| Register of a PC | Each PC has one of its own, with its own receipt numbers and drawer | Two sides without a connection can never give out the same number or count the same drawer |
| Approvals and sign-in limits | Kept in memory on your own server. With a database they are kept there until they expire. | They are short. A restart clears them, which only means asking again. With a database, the next request may reach another copy of the server. |
| Hosts that delete files, such as Vercel | The server opens a store there only in a database, or as a trial that the owner allows. Every screen of a trial carries a warning. | An empty store would look normal and lose every sale at the next stop |
| News on open pages | Your own server sends it at once. With a database, pages ask every ten seconds. | Vercel bills for as long as a connection is open, and pauses a free site that uses too much |
| A sale without an answer | The till first settles the request on the server, then offers to send the sale again | On a slow connection the first request could still arrive after the second |
| Received units that were rejected | Recorded on the delivery, never in stock | Only goods you accept have value |
| Boxes | A box is a number of pieces, not an item of its own | One stock figure. Opening a box to sell one piece needs no extra step. |
| Groups at the till | A word on the product. Products with the same word share a box; they stay products of their own, with their own price, colors and stock. | Nothing has to be moved or joined, and taking the word away undoes it |
| New colors on an order | They become items when the order is saved, with no stock until the delivery is received | The order and the product use the same list, and stock still changes only when goods arrive |
| Bundles | Selling a bundle takes its parts out of stock | Stock lives in one place only |
| Deleting a customer | Personal details are removed, receipts stay | Sales history must add up |

## Architecture

- **JSON files, one process.** Every change is one new numbered file with a checksum that also covers the previous one. A file counts only once it is complete and flushed to disk. Nothing is ever overwritten. The current state is kept in memory and rebuilt at start from the newest checkpoint and the files after it.
- **An operating-system lock** stops a second server from opening the same folder.
- **One queue for writes.** Imports and other large jobs do their work beside the queue and join it only to check and commit. They step aside while a sale is being saved.
- **If anything is missing or damaged, the store stays closed** and names the file. It never starts empty.
- **Files or a database.** Storage sits behind its own package (`packages/storage-json`). With `TURSO_DATABASE_URL` set, the same numbered, checksummed entries go into a Turso (libSQL) table. The business rules do not know the difference.
- **Several servers on one database.** Before each request a server reads what others have recorded. Each new entry takes the next number, and the database gives a number out once. A server that comes second reads the new entry and decides again, so two tills cannot sell the same unit.
- **An unclear answer is never guessed.** If the database does not confirm a save, the till says so and asks again under the same key.
- **Windows PCs.** The program starts the same server on the PC, for that PC only. Its entries go to the website with the place they came from, and the place moves in the same commit as the records. A request that is sent twice or whose answer is lost therefore changes nothing. The PC then takes the website's records and does its own unsent changes again on top.
- **Limits of this design**: all current records are in memory. On your own disk there is one server at a time, with no automatic failover.
- **What it cannot protect against**: someone with administrator rights on the server can replace the files and the checksums. Keep encrypted copies out of their reach if that matters to you.
- **Receipt PDFs** use a built-in Western font plus Noto Naskh for Urdu and Arabic. Letters of other scripts print as "?" in the PDF. Printing from the browser uses the fonts of the computer and shows them all.
