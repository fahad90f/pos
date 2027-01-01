# Test report

1 January 2027, version 1.1.2.

| Check | Result |
| --- | --- |
| Server and rules, `npm test` | **202 of 202 passed** in 20 files |
| Browser, `npm run test:e2e` | **155 of 155 passed** |
| The same with every store in a database | 189 of 189 and 155 of 155 passed. 13 tests that damage files on a disk do not apply. |
| Windows program | The installer and the PC's server were tried with Wine, the window only on Linux. **Never on a real Windows PC.** See [below](#windows-program) |
| A real Turso database | Tried once by hand with temporary tables, worked. See [below](#turso-trial) |
| Load, `npm run bench` | All targets met, no errors, no confirmed sale lost |
| Types, lint, known vulnerabilities | Clean, clean, none |
| Docker installation, restart, restore, move to a second machine | Done once by hand, worked |
| Vercel | Both services worked with `vercel dev --local`, before the database was added. The container was tried again with a database. The owner has deployed it since; start time and cost there were not measured. See [VERCEL.md](VERCEL.md) |

**Not ready for real money yet.** The software checks pass, but nobody has tried a real printer, a real scanner or your tax setting. Those are in the [launch checklist](LAUNCH-CHECKLIST.md).

## What was real and what was simulated

| | |
| --- | --- |
| **Real** | The built server as its own process, real HTTP requests, files on a real disk, forced kills (`SIGKILL`), a disk that was really full, a real browser (Chromium), Docker with HTTPS |
| **Simulated** | Turso, in the automatic tests: a stand-in that answers the same requests with SQLite and can lose or delay them. The scanner: characters typed as fast as a scanner sends them. The printer: pages measured as PDF, nothing printed on paper. Tablet and phone: browser windows of that size with touch. Windows: Wine on Linux. |
| **Not run** | See [Not tested](#not-tested) |

Every test group uses its own empty store. Balances, receipts and the drawer are read back from the server, and most groups read them again after a restart.

## Acceptance list

Tests are in `tests/acceptance` (server) and `tests/e2e/parts` (browser).

| ID | Subject | Result | Evidence |
| --- | --- | --- | --- |
| A01 | A cashier tries admin pages, cost and other locations | Pass | `security`: every admin address, more than 90, answers "forbidden". No cost, margin or supplier in what a cashier receives. `till-login`: a login made with **Add a till login** on a Windows PC sells, and finds no way to the back office, the website or the records. |
| A02 | An item without options, one with six | Pass | `catalog`: both found by code after a restart |
| A03 | Navy L does not exist, Navy XL is sold out | Pass | `catalog`: told apart, neither can be sold. `items`: impossible choices cannot be picked. |
| A04 | 10,000 combinations with an exclusion | Pass | `catalog`: 400 left out, 9,600 made, the second time 0 |
| A05 | Five kinds of mistakes in one file | Pass | `imports`: all listed by row, nothing written, correction file offered |
| A06 | Price-only update | Pass | `imports`: everything else unchanged, opening stock refused |
| A07 | Double click, restart, same file again | Pass | `imports`: one batch, one set of stock entries. A price changed after the preview asks for a new check. |
| A08 | Two registers, last unit | Pass | `selling`: one sale, one clear conflict |
| A09 | Same sale sent twice | Pass | `selling`: same receipt. The same key with other contents is refused. |
| A10 | Held cart, then price or stock changes | Pass | `selling`: new total or a warning when it comes back |
| A11 | Discounts, both kinds of tax, part return | Pass | `selling`: the worked examples match to the paisa. The last piece takes the remainder. |
| A12 | External payment lost, late or repeated | **Does not apply** | The app is not connected to any payment service. Online payments are noted by hand. |
| A13 | Printer fails, two reprints | Pass | `trial`, `offline`: one sale, two recorded copies |
| A14 | Damaged return, then too many | Pass | `selling`: damaged unit not sellable, extra return refused |
| A15 | Receive 6 of 10, reject 1, send again | Pass | `stock`: 5 in stock once, 1 rejected, 4 still on order |
| A16 | Count while someone sells | Pass | `stock`: noticed, nothing overwritten |
| A17 | Short drawer, lock, close | Pass | `trial`: 12.00 short as in the example, password needed, no sale on a closed shift. `cashier`: the same steps on screen. |
| A18 | Old receipt after new name, price, logo and rate | Pass | `trial`: unchanged |
| A19 | Killed before saving, after saving, before the answer | Pass | `durability`: a sale and a 10,000-row import at each of the three moments. Whole or absent every time. Sending again gives one result. |
| A20 | Full disk, denied write, damaged checkpoint, missing records, second server | Pass | `durability`: no false success. The store stays closed and names the file, or continues from an older checkpoint. The second server is refused. |
| A21 | Restore into an empty folder | Pass | `backup`: same counts, balances, receipts and totals. Old sign-ins no longer work. |
| A22 | Damaged and dangerous files | Pass | `imports`: disguised, macro, linked, encrypted and oversized files refused. Leading zeros kept. The error file is safe to open. |
| A23 | Reused approval, cashier switched off | Pass | `security`: refused; stopped at the next request |
| A24 | Reports against ledgers | Pass, in part | `selling`, `stock`, `backup`, `khata`: cash, khata, sales paid partly on khata, refunds, split lines and expenses agree. Card payments and store credit do not apply. |
| Added | Khata: limits, approval, payments, returns, merging, undoing | Pass | `khata` on the server and on screen. A payment never counts as a sale. |
| Added | Khata: goods without the till, a second khata, products taken, editing and deleting | Pass | `khata-books` on the server, `khata` on screen. Stock, the drawer and the balance follow an edited or deleted entry, also after a restart and a merge. |
| Added | Groups at the till, colors of boxes, adding colors | Pass | `groups` on the server and on screen: what a group shows, searching, categories, keyboard, phone. Each box color was checked against the text on it (4.5:1 or more). |
| Added | The khata balance on the slip of a cash sale, stock on every cart line | Pass | `khata` on the server and on screen. A reprint after a payment still says what was owed on the day of the sale. |
| Added | Paid online: whole, in part, with khata, returns, exchanges, khata payments | Pass | `online` on the server and on screen. The drawer never changes, the shift and the report show the same totals, and the ledger agrees after a restart. |
| Added | Boxes and types with their own price | Pass | `boxes`, `khata`: a box and twelve pieces come out of one stock and cost the same |
| Added | One order with many colors | Pass | `stock`, `orders`: 3,360 pieces split by color, new colors included. Stock changes only on receiving, for exactly those items. |
| Added | Stock of every color in one list | Pass | `quantities`: 640 colors saved together; a lower number is confirmed first |
| Added | A store written by the version before | Pass, by hand | Opened by this version, an old order split by color and received, a sale on khata, restarted, all checks agree. The older version refuses a store with khata entries and leaves it intact. A store with a second khata and edited goods was opened and saved by the version just before them: same balance, same stock, all checks agree. |
| A25 | Move and return serial numbers | Pass | `stock`: quantity and value agree in both places, no serial sold twice |
| A26 | Keyboard, touch, zoom, sizes, paper, lost connection | Pass, simulated devices | `cashier`, `items`, `phone`, `tablet`, `desktop`, `large`, `zoom`, `print`, `offline`, `timing` |

### The two trial files

- **Workbook** (`trial`): the untouched file is refused and nothing is written. The seven examples give 3 products, 7 items, 45 units, cost 42,610.00, retail 70,450.00 and one sold-out item. The barcode sale gives 410.00 change. The exchange collects 100.00 and leaves Black M at 12 and Black L at 7. Both documents print again after a restart.
- **10,000 items** (`trial`): 45,000 units, cost 49,800,000.00, retail 98,762,500.00, 1,000 sold out, 3,000 at or below the reorder level, prices from 1,500.00 to 2,820.00. The four listed barcodes find the right items. The same after a restart.

### The whole path on screen

`npm run test:e2e -- journey` does everything a person would do in the browser: set up, import, barcode sale, exchange, count and close the shift. Then the server is killed without warning. It served again after 0.7 seconds, with every receipt, balance and shift as before.

### Accessibility and layout

61 screens were checked at six sizes, from 390 × 844 to 1920 × 1080 and at 200% zoom. No page scrolls sideways. The automated part of WCAG 2.2 A and AA finds nothing. Automated rules find only some problems; nobody has tried the app with a screen reader yet.

## Speed

### On the server

Five registers and one back office on a store with **110,000 items** (10,000 of them in one product), 50,000 past sales and 233,886 stock movements.

95% of answers were faster than, in milliseconds:

| | Target | Busy shop | As fast as possible | During three imports | During a backup |
| --- | ---: | ---: | ---: | ---: | ---: |
| Exact scan | 100 | 7 | 15 | 86 | 21 |
| Search or filter, first page | 250 | 25 | 27 | 134 | 39 |
| Complete sale, on disk | 500 | 23 | 116 | 92 | 15 |
| Dashboard and reports | | 173 | 142 | 247 | 195 |

*Busy shop*: every register makes a sale each second. *As fast as possible*: no pauses, to find the limit.

<details>
<summary>All figures: half, 99% and slowest, in milliseconds</summary>

| | | Count | p50 | p95 | p99 | Slowest |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| **Busy shop**, 15 s | Scan | 177 | 1.5 | 7.4 | 135.8 | 151.4 |
| 75 sales, 26 requests a second | Search | 39 | 16.9 | 25.3 | 28.9 | 28.9 |
| | Filter in the 10,000-item product | 35 | 15.4 | 18.6 | 18.9 | 18.9 |
| | Cart total | 75 | 2.0 | 4.2 | 94.5 | 94.5 |
| | Sale | 75 | 5.2 | 22.8 | 27.9 | 27.9 |
| **As fast as possible**, 15 s | Scan | 2,295 | 0.9 | 14.5 | 23.6 | 151.5 |
| 901 sales, 319 requests a second | Search | 455 | 14.7 | 27.4 | 34.2 | 107.0 |
| | Filter | 315 | 12.5 | 22.3 | 35.5 | 151.0 |
| | Cart total | 901 | 1.5 | 12.3 | 30.9 | 138.8 |
| | Sale | 901 | 53.4 | 116.4 | 193.3 | 484.9 |
| **During three imports**, 9 s | Scan | 94 | 6.7 | 86.2 | 200.2 | 200.2 |
| 39 sales | Search | 19 | 21.7 | 133.5 | 133.5 | 133.5 |
| | Filter | 9 | 16.2 | 31.8 | 31.8 | 31.8 |
| | Sale | 39 | 13.2 | 91.9 | 130.6 | 130.6 |
| **During a backup**, 13 s | Scan | 132 | 1.3 | 21.0 | 138.0 | 153.2 |
| 60 sales | Search | 26 | 19.2 | 38.6 | 47.0 | 47.0 |
| | Sale | 60 | 5.6 | 15.1 | 26.7 | 26.7 |

There were no errors and no stock conflicts in any of them. With so few samples, the 99% figures are close to the slowest single answer.

</details>

| | Measured |
| --- | --- |
| Import of 10,000 rows | 0.5 to 0.6 s to check, 1.0 to 1.6 s to save |
| Longest wait for a cashier's sale during an import | 0.13 s; 0.27 s in an earlier run the same day |
| Start | 3.7 s; 4.4 s after a kill; 6.1 s without a checkpoint |
| Memory | 0.8 GB after start, 1.3 GB at most; 1.5 GB in the earlier run |
| Waiting for the writer | half 27 ms, 95% 71 ms, longest 431 ms |
| Saving one change | half 6 ms, 95% 43 ms, longest 340 ms |
| Backup | 39 MB in 10 s while selling |
| After a kill under load | 1,222 confirmed sales, 0 missing, all ledgers agree |

### In the browser

| | Half within | 95% within | Samples |
| --- | ---: | ---: | ---: |
| Scan until the item is in the cart | 13 ms | 16 ms | 60 |
| Search word until results, with the typing pause | 203 ms | 207 ms | 10 |
| Complete until the finished sale | 12 ms | 23 ms | 15 |

The list of 10,000 items shows its first rows after 0.15 s and keeps only 21 rows in the page.

### Measured limits

- **Machine**: Intel Xeon 2.10 GHz, 4 cores, 16 GB memory, Linux 6.18, ext4, Node 22.24.0. A virtual machine in a data centre.
- **Its disk is much faster than most.** It confirms a write in 0.1 ms. An ordinary SSD takes roughly 1 to 10 ms, so a sale will take that much longer. A hard disk is not recommended.
- **Network**: test and server ran on the same machine. Add the delay of your network.
- **Highest rate**: 59 sales a second with five registers. More registers, or more than 110,000 items, were not tried.
- **Recommendation**: 2 GB of free memory and an SSD. A shop with a few thousand items needs far less.

Run `npm run bench` on your own server to get its figures. It uses its own folder and never touches the store.

## Turso trial

Run once from this test machine against a real, empty Turso database in US East, in temporary tables that were removed afterwards. Each request to the database took about 0.05 s.

| | Measured |
| --- | --- |
| One sale | 0.11 to 0.15 s |
| Start with an empty store, with 10,000 items | 1.0 s, 1.5 s |
| Import of 10,000 items, checked and saved | 3.3 s |
| Backup of 10,000 items, tested and downloaded | 2.3 s |
| Restore of that backup into new tables, read back and compared | 4.2 s |
| A page asking for changes | 0.06 s |

Two servers sold the last unit at the same moment: one sale, one clear conflict. The same sale sent to both under one key gave one receipt. After a sudden stop every sale was there and all balances agreed.

Add the way from your shop to the server and back to each figure. From Asia to US East, expect roughly another quarter of a second per step. That is an estimate; it was not measured.

**The container for Vercel**, built from `Dockerfile.vercel` and run with the stand-in: it answers half a second after it starts, refuses to work without a database or as a preview site, and a new container finds the store and the open sign-in of the one before it.

What the automatic tests cover for the database (`database`, 26 tests): answers that are lost, late or refused while a sale is saved, two servers changing the same thing, altered or missing rows, a database that was emptied or taken back to an earlier moment, backup and restore, and sign-in limits shared between servers.

## Windows program

| What | How it was tried | Result |
| --- | --- | --- |
| Both copies stay the same | `windows`, 18 tests: selling without internet, lost requests and answers, forced kills, the last piece sold twice, khata on both sides, price changes on both sides, pictures, passwords, disconnecting. Three runs of 150 random actions on both sides over a bad connection end with two equal copies that add up. | Pass |
| Working on its own | `windows-alone`, 6 tests: every request that reaches the website is written down. Without being asked there is **not one**, neither while selling, nor after a restart, nor with the website in reach. Asked once, both copies are equal, and then it is quiet again. A copy from version 1.0.0 gets the fields that version did not know. | Pass |
| The harder cases | `windows-hard`, 5 tests: a shop of 14,000 items copied while it keeps selling, one import of 6,000 items sent in parts with lost answers and a kill in between, two PCs and the website, an old copy put back on the PC or on the website | Pass |
| The 18 tests and the 6 about working on its own, with the server of the PC as a Windows program | Node 24 for Windows under Wine, with the packages of the installer | Pass |
| The installer | Under Wine: install, install again over it, remove. The records stay. Wine's stand-in for PowerShell had to be taken out, because it answers yes to every question. | Pass |
| The whole program: window, connecting, selling, closing, starting again | `npm run test:windows`, 14 checks, with the program built for Linux. The browser inside the program writes down every address it asks for: only this PC and the shop's own website are among them. | Pass |
| The window under Wine | It opens and its server starts, but Wine cannot carry the network connections of the browser inside, so its pages stay empty | Not tested |
| The screens | `windows` in the browser checks, 9 checks | Pass |

## Docker trial

Built and run with the files in this repository, except that the test image also trusted the certificate of the test network. These worked:

- first setup with the installation code, import and sale over HTTPS
- opening the shop by name and by IP address with Caddy's own certificate
- a second server on the same store is refused
- the app comes back by itself 0.9 s after a crash, and stops cleanly
- backup copied to a folder outside the container
- restore into a new folder, switching to it and back
- moving to a second installation with only the backup file and the key
- a rescue admin created from the command line
- a receipt in Urdu

## Not tested

| Item | Who can test it |
| --- | --- |
| The Windows program on a real Windows PC, and printing from it | Owner, following the [guide](WINDOWS.md) |
| Receipt and label printers, paper cut, cash drawer, real scanner | Owner, with the devices |
| Whether receipts and tax settings meet your local rules | Accountant |
| Start time and monthly cost on Vercel | Owner, from the Vercel dashboard |
| A public certificate from Let's Encrypt | Whoever sets up the public name |
| The systemd service in `deploy/`: checked for errors, never installed | Whoever installs without Docker |
| Safari and Firefox, a real tablet or phone | Owner |
| A power cut on a real disk. Killing the program and stopping it at exact moments were tested; pulling the plug was not. | Owner, before opening |
| Weeks of continuous running | Practice days |
| A security test by an outside specialist | If the shop is reachable from the internet |

## Known limits

- With files, one server at a time and no automatic failover.
- In the browser, no sales while the server cannot be reached. The Windows program goes on.
- The Windows program is not signed, so Windows warns when it is installed, and it does not update itself.
- Two sides without a connection can sell the same last piece. The stock then shows less than zero, with a note.
- No connection to EasyPaisa, JazzCash, a bank or a card machine, and no reporting to a tax authority.
- PDF receipts show "?" for letters other than Western, Urdu and Arabic. Printing from the browser shows all of them.
- The app never deletes old files in the second backup folder.

The reasons are in [DECISIONS.md](DECISIONS.md).

## Run it yourself

```bash
npm ci
```

```bash
npm run lint && npm run typecheck && npm run build && npm test
```

```bash
npx playwright install chromium && npm run test:e2e
```

```bash
npm run bench
```
