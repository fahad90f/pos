# Pricing

Money is counted in whole paisa from start to finish. Nothing is added up in floating-point numbers.

## Order of the rules

| Step | Rule |
| --- | --- |
| 1 | **Price list** of the customer, if the item has a price on that list |
| 2 | Otherwise the **item price**: its own price, or the product's base price plus the surcharges of its options |
| 3 | **Quantity price** for the number of that item in the whole cart, if it is lower than the price so far |
| 4 | **Price typed by hand**. It replaces the price above and turns offers off for that line. It needs an admin and a reason. |
| 5 | **Automatic offer or coupon**. One per line: highest priority first, then the one worth more. |
| 6 | **Line discount** |
| 7 | **Order discount**, shared over the lines by their remaining value |
| 8 | **Tax** on what is left |

- Offers start and end at exact times in the store's time zone. The end time itself is already outside the offer.
- An offer and a manual discount do not add up. The customer gets whichever is larger. **Settings, Selling** can allow both.
- An item without a price is never sold as free. It needs an admin.
- A **box** is only a way to count. Twelve pieces cost the same as one box of twelve, and the quantity price looks at the pieces.

## Discount limits

A cashier can give up to 10% on their own (**Settings, Selling**). The limit looks at all discounts on one item together, so splitting it over several lines or several small discounts does not get round it. Above the limit an admin approves that exact cart. If the cart changes, the approval no longer fits.

## Rounding

- Every line is rounded once, to the paisa, with halves rounded up.
- Tax is worked out per line after discounts, then added up.
- **Tax on top**: tax = amount × rate.
- **Tax included**: tax = amount × rate ÷ (100% + rate). The customer pays the same amount.
- A shared discount is split in proportion. Left-over paisa go to the lines with the largest remainder, then by line ID, so the result is always the same.
- When part of a sale comes back, the refund is what is due for everything returned so far, less what was already refunded. The last piece therefore takes any rounding with it, and a full return gives back exactly what was paid.

## Examples

The first group is checked by the automated tests on every run. **The tax rates only exercise the arithmetic. They are not advice on your tax.**

| Case | Result |
| --- | --- |
| Two Black M at 1,590.00, 10% line discount, no tax | Gross 3,180.00, discount 318.00, total 2,862.00, cost 1,900.00, gross profit 962.00 |
| One of those two comes back | Refund 1,431.00, cost taken back 950.00 |
| 100.00 with 10% tax on top | Tax 10.00, total 110.00 |
| 110.00 with 10% tax included | Net 100.00, tax 10.00, total 110.00 |
| 1.00 discount over three equal lines | 0.34, 0.33, 0.33 |

One item that costs 1,000.00, or 900.00 on the Wholesale list, or 850.00 from five pieces, with an automatic 10% offer and 10% tax on top:

| Cart | Unit price | Gross | Offer | Order discount | Net | Tax | Total |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1, walk-in | 1,000.00 | 1,000.00 | 100.00 | | 900.00 | 90.00 | 990.00 |
| 1, wholesale customer | 900.00 | 900.00 | 90.00 | | 810.00 | 81.00 | 891.00 |
| 5, wholesale customer | 850.00 | 4,250.00 | 425.00 | | 3,825.00 | 382.50 | 4,207.50 |
| 5, wholesale customer, 100.00 off the order | 850.00 | 4,250.00 | 425.00 | 100.00 | 3,725.00 | 372.50 | 4,097.50 |

## Cost and profit

- Stock is valued at **moving average cost**, per item and location. A delivery adds its price plus its share of the freight.
- A sale takes out the average cost of that moment and stores it with the receipt line. Later cost changes never alter past profit.
- The last unit takes the whole remaining value, so an item with no stock is worth exactly zero.
- A return brings back the cost that left with the sale.
- The *cost* you type on an item is used as a suggestion for orders and for opening stock. It does not change the value of stock you already have.
