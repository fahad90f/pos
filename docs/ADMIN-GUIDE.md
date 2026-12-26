# Admin guide

The back office is at `/admin`. Cashiers cannot open it, and costs are never sent to their screens.

![Dashboard with today's sales, low stock and the last backup](images/dashboard.png)

## Products

A **product** holds what its items share: name, category, brand and images. An **item** is what you sell: one combination of options with its own SKU, barcode, price, cost and stock. Stock always belongs to an item, never to a product.

| Task | Where |
| --- | --- |
| Add one product | **Products, Add a product**. Without options it gets one item, ready to sell. |
| Add many items at once | On the same page paste rows from a spreadsheet. For all combinations of the options, press **Generate** on the product's page. Rules leave out combinations you do not make. You see everything before it is created. |
| Add colors to a product later | Open the product, **Add items**. Type the rows or paste them from Excel: color, color code, opening stock. Leave the price empty to use the product's price, or fill it in for a special one such as multi shade. Each list takes 1,000 rows, and the codes are made for you. |
| Change prices one by one | The product's **Variants** tab. Type in the grid, review, save. |
| Change many prices | Select items, or all that match a filter, then **Change selected**. You see before and after. |
| Different price for some customers | **Settings, Selling** for the list names, the item's **Quantity and list prices** tab for the prices, then set the list on the customer |
| Weekend offer or coupon | **Offers**. Never create a second item for an offer. |
| Another barcode for the same item | Add it to the item. Every code finds the same stock. |
| Stop selling something | **Archive**. History, codes and returns keep working. |
| Print labels | **Products, More, Print labels**, or select items and press **Labels**. Choose the label size and print at 100% scale. |

![The items of one product, with the grid for editing prices](images/variants.png)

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
| Correct a quantity, write off, mark as damaged | **Stock, Adjust**, always with a reason |
| Count the shop | **Stock, Counts**. You can keep selling. If an item moved while you counted it, the app asks you to count it again. |
| Count on paper or in Excel | Download the count sheet, fill in `counted_qty`, then **Upload a filled sheet**. Blank rows stay as they are. |
| Order goods | **Purchasing, Orders**. Create, place, then **Receive** what arrived. Rejected units never enter stock. |
| See what to order | **Stock, Reorder suggestions** |
| Move stock between locations | Add a second location in **Registers**, then **Stock, Transfers** |

## People

- **Staff**: each person gets their own account and registers. Switching an account off signs that person out at once. The last admin cannot be switched off.
- **Your own account** (your name at the bottom left): change the password, set a quick PIN for unlocking, and turn on **two-step sign-in**. Keep the recovery codes on paper.
- **Customers**: merge duplicates, or remove personal details on request. Receipts stay.

## Money

- **Registers** shows every shift with its expected and counted cash.
- **Expenses** paid from the drawer lower the expected cash once. Correct a mistake with **Reverse**.
- **Reports**: sales by day, hour, item, option, cashier and more, tax, discounts, stock value, slow items and others. Every report can be exported. **Ledger reconciliation** compares receipts, drawer and stock and should only say "Matches".
- **Profit after recorded expenses** is an estimate from what you entered, not a set of accounts.

The exact meaning of each figure is in the [data dictionary](DATA-DICTIONARY.md#how-the-figures-are-defined).

## Every week

1. Look at the dashboard for a backup warning, low stock and open shifts from earlier days.
2. In **Backups**, run **Test restore** on the newest file. If the shop runs on Vercel, press **Make and download** instead and keep the file and its password in different places.
3. Look through **Audit** for approvals, price changes and drawer entries you do not recognise.
