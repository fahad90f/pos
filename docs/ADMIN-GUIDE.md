# Admin guide

The back office is at `/admin`. Cashiers cannot open it, and costs are never sent to their screens.

![Dashboard with today's sales, low stock and the last backup](images/dashboard.png)

## Products

A **product** holds what its items share: name, category, brand and images. An **item** is what you sell: one combination of options with its own SKU, barcode, price, cost and stock. Stock always belongs to an item, never to a product.

| Task | Where |
| --- | --- |
| Add one product | **Products, Add a product**. Without options it gets one item, ready to sell. |
| Add many items at once | On the same page paste rows from a spreadsheet. For all combinations of the options, press **Generate** on the product's page. Rules leave out combinations you do not make. You see everything before it is created. |
| Add colors to a product | Open the product, **Add colors**. Type one color per row, or paste a list of names. Choose what the color looks like, and its stock. Leave the price empty to use the product's price. A product that had no colors asks for the color of what you already have. |
| Add many items with color codes | Open the product, **Add items**. Type the rows or paste them from Excel: color, color code, opening stock. Each list takes 1,000 rows, and the codes are made for you. |
| Several products in one box at the till | Open each product, **Details**, and give them the same **Group**, such as *Yards* for Thread 3000 yards and Thread 5000 yards. The till shows one box for the group. A click opens it and shows the products inside. Searching still finds each product directly. |
| The color of a product's box | Every product gets one by itself. To choose another, open the product, **Details, Color of the box**. |
| A product sold by the box | Fill in **Pieces in a box** when you add it, or later under **Details**. The till then offers *Piece* and *Box*. A box costs its pieces at the piece price. For a cheaper box, add a quantity price to the item. |
| Kinds at different prices, such as polyester and viscose | **Add a product, Types with their own price**. Each type has its price and stock, and every color you add is made in each type. For a product you already have, open **Options, Add or remove an option** and add *Type*. |
| Change prices one by one | The product's **Variants** tab. Type in the grid, review, save. |
| Change many prices | Select items, or all that match a filter, then **Change selected**. You see before and after. |
| Different price for some customers | **Settings, Selling** for the list names, the item's **Quantity and list prices** tab for the prices, then set the list on the customer |
| Weekend offer or coupon | **Offers**. Never create a second item for an offer. |
| Another barcode for the same item | Add it to the item. Every code finds the same stock. |
| Stop selling something | **Archive**. History, codes and returns keep working. |
| Print labels | **Products, More, Print labels**, or select items and press **Labels**. Choose the label size and print at 100% scale. |

![The items of one product, with the grid for editing prices](images/variants.png)

An **option** is the kind of difference: Color, Size, Weight, Type. The colors themselves are **items**, not options. Choose *Color* once, then enter each color as a row with its own price and stock.

A price of your own on an item stays when the product's base price changes. An item without one follows the base price and the surcharges of its options.

## Imports

**Imports, New import** takes Excel (`.xlsx`), CSV or pasted rows. The app matches your column names; check them and correct the rest. Save the mapping if you will use it again.

| What the file may do | Blank cells | `opening_qty` |
| --- | --- | --- |
| **Add new items** | Use the product's values or stay empty | Becomes starting stock |
| **Update existing items** | Keep what is there | Refused, so an old file can never reset your stock |
| **Add new and update existing** | Both of the above | Only for new items |
| **Update prices only** | Keep what is there. SKU and price are enough. | Refused |

![The check before an import: what is new, what changes and what to look at](images/import.png)

- **All or nothing.** One error stops the whole file. Download the rows with problems, fix them and upload that file.
- The same file cannot be imported twice by accident.
- **Undo** works as long as none of the imported stock was sold or changed.
- Write long barcodes as text in Excel. If you see `8.96E+12`, the digits are already lost.

## Stock

| Task | Where |
| --- | --- |
| Enter the stock of every color of one product | **Stock, By product**. Choose the product and type what you have next to each color. *Boxes* counts in full boxes. *Same quantity for many* fills the whole list or the part you searched for. **Add new items** adds a color that is missing, with its price and stock. |
| Correct a quantity, write off, mark as damaged | **Stock, Adjust**, always with a reason |
| Count the shop | **Stock, Counts**. You can keep selling. If an item moved while you counted it, the app asks you to count it again. |
| Count on paper or in Excel | Download the count sheet, fill in `counted_qty`, then **Upload a filled sheet**. Blank rows stay as they are. |
| Order goods | **Purchasing, Orders**. See [below](#an-order-with-many-colors). |
| See what to order | **Stock, Reorder suggestions** |
| Move stock between locations | Add a second location in **Registers**, then **Stock, Transfers** |

### An order with many colors

1. **Purchasing, New order**, then **Add a product with its colors** and choose the product, for example *Thread 3000 yards*. If the store never sold it, choose **It is a new product**.
2. Type the total you ordered, for example 3,360. Then type the quantity of each color or type. The line at the bottom shows how much is left until it matches.
3. A color that is not in the list goes under **New color**, by hand or pasted from Excel. It is added to the product when you save the order.
4. **Put on the order**, then **Save draft**. *Change quantities* opens the list again.
5. When the goods arrive, press **The goods are here** (or **Receive a delivery** if the order was already placed) and check the quantities. **Only now does the stock change**, and each color gets its own. Rejected units never enter stock.

![Quantities per color, with what is left of the total](images/order.png)

## Khata

Khata is off until you switch it on under **Settings, Khata**. There you also set the usual limit for one customer and the days to pay.

| Task | Where |
| --- | --- |
| Sell on khata | At the till: choose the customer, then **Khata** on the payment screen. All of it, or part now and the rest later. |
| Give goods on khata without the till | Open the customer, **Add products**. Find each product and color, in pieces or boxes. Stock goes down when you save. |
| Start another khata for the same customer | Open the customer, **New khata**. The next goods go on khata 2, and what they owe stays one total. **Join with khata 1** takes it back. |
| See which products someone took | **Products taken** on their page, with what is in stock now. Every entry also lists its products. |
| See who took one product | **Khata, Who took a product?**, or **Reports, Khata: products taken** |
| Give one customer their own limit | **Customers**, open the person, **Edit**. An empty field means the usual limit, 0 means no khata. |
| Enter what someone owes from your old book | Open the customer, **Old balance**. You can name the product it was for. Stock does not change. |
| Receive money | **Khata**, or the customer's page, **Receive payment**. Cash goes into the drawer of your open shift. **Online** is for EasyPaisa, JazzCash and bank transfers, with the transaction ID; it stays out of the drawer. **Another way** is for anything else, with a note. |
| Fix a wrong entry | **Edit** next to it: the amount of a payment or an old balance, or the products and quantities of goods. Stock and the balance follow by themselves. |
| Remove a wrong entry | **Delete** next to it. Goods go back to stock. |
| Remove a whole khata | **Delete this khata** below the entries. The customer stays. |
| Give the customer their account on paper | **Print khata** on their page |
| See who is late | **Khata, Late**, or **Reports, Khata: who owes what** |

![The entries of a khata, with Edit and Delete](images/khata.png)

- Only an admin can edit or delete, or start another khata. A cashier can add goods and receive payments.
- What was edited or deleted stays under **Deleted and edited entries**, with who did it and when. It no longer counts.
- If the wrong entry was cash in a drawer, open a shift first. The screen says how much to take out or put in.
- Editing goods works the prices out again at today's price. If part was paid at once, that money stays on the khata as received.
- Goods that were part of an exchange can only be changed with a return at the till.
- A payment clears the oldest khata first, and is written on the newest one.
- Every slip with a customer's name also says what they owe on the khata, even when the goods were paid in cash. Without a chosen customer the till cannot know, so choose the customer first.
- Above the limit a cashier needs an admin's approval, for that exact cart.
- A sale on khata counts as a sale on the day of the sale. The payment later lowers what the customer owes and is **not** counted as a sale again.
- When goods come back, the khata is lowered first. Only the rest is paid out.
- Someone who still owes money cannot be erased.

## People

- **Staff**: each person gets their own account and registers. Switching an account off signs that person out at once. The last admin cannot be switched off.
- **Add a till login** (on the Staff page) makes an account that opens the till and nothing else: it sells, holds carts, reprints receipts, uses khata and runs its own shift. It cannot open the back office, see costs, profit, reports, staff or settings, exchange a Windows PC with the website, or open the folder with the records from the program's menu.
- **Show**, at the end of every password and PIN field, shows what was typed, for example after *The username or password is not correct*. Capitals and spaces count. The field hides again when it is sent. If someone forgot their password, **Password and sessions** gives them a new one.
- **Your own account** (your name at the bottom left): change the password, set a quick PIN for unlocking, and turn on **two-step sign-in**. Keep the recovery codes on paper.
- **Customers**: merge duplicates, or remove personal details on request. Receipts stay.

## Money

- **Registers** shows every shift with its expected and counted cash.
- **Reports, Online payments** lists everything that came in by EasyPaisa, JazzCash or bank transfer, with its transaction ID and a total for each. Compare it with your account every evening: the app cannot see whether the money really arrived.
- **Expenses** paid from the drawer lower the expected cash once. Correct a mistake with **Reverse**.
- **Reports**: sales by day, hour, item, option, cashier and more, tax, discounts, stock value, slow items and others. Every report can be exported. **Ledger reconciliation** compares receipts, drawer, stock and khata and should only say "Matches".
- **Profit after recorded expenses** is an estimate from what you entered, not a set of accounts.

The exact meaning of each figure is in the [data dictionary](DATA-DICTIONARY.md#how-the-figures-are-defined).

## Windows PCs

Install the program on a PC to sell without internet; [WINDOWS.md](WINDOWS.md) explains how. In **Windows PCs**:

- **Connect a PC** makes the code that the program asks for.
- In the program, **When this PC talks to the website** is *Only when I ask it to* at first: the PC works offline, and its sales reach the website when an admin presses **Exchange with the website once**. *By itself* does this whenever there is internet.
- On the website, the list shows when each PC was last connected and when it last sent something.
- **Please check** lists what both sides did before they exchanged and needs a decision, such as a last piece that was sold twice.
- **Disconnect** a PC at once when it is lost or sold.

## Every week

1. Look at the dashboard for a backup warning, low stock and open shifts from earlier days. A Windows PC that works offline needs a downloaded backup of its own.
2. In **Backups**, run **Test restore** on the newest file. If the shop runs on Vercel, press **Make and download** instead and keep the file and its password in different places.
3. Look through **Audit** for approvals, price changes and drawer entries you do not recognise.
