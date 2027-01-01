# Retail POS

A till and back office for one shop: products with any number of options, spreadsheet import, barcode selling, returns and exchanges, customer credit (khata), stock, purchasing, shifts and reports. It runs in the browser from your own machine, with the records in private JSON files, or on Vercel with the records in a Turso database. A [Windows program](docs/WINDOWS.md) of the same till keeps its own copy of the shop, works completely offline, and exchanges with the website when you ask it to.

**The app does not move money.** Every sale is settled in full when you press Complete: in cash, on the customer's khata, or paid online with EasyPaisa, JazzCash or a bank transfer, which the app only notes down. "Cash received" is an optional change calculator. The reasons and effects are in [docs/DECISIONS.md](docs/DECISIONS.md).

![The till with three items in the cart](docs/images/till.png)

## Try it

You need Node 22.22 or newer on Linux.

```bash
npm ci
```

```bash
npm run build
```

```bash
npm run seed:demo -- --dir ./data/demo
```

The last command prints the exact line to start the demo and a random password. Demo data always gets its own folder. It refuses to touch a live store.

## Start your own store

For the shop, follow [docs/SETUP.md](docs/SETUP.md). It takes you from an empty machine to the first sale. In short:

1. Copy `.env.example` to `.env` and set `POS_SITE`.
2. Run `docker compose up -d --build`.
3. Open the site and enter the one-time installation code from `docker compose logs app`.
4. Choose "no tax" or enter your tax rate, then import your products.

To look around on one computer without Docker or HTTPS:

```bash
POS_ALLOW_HTTP=1 npm start
```

Then open <http://localhost:8080>. The installation code is printed in the terminal.

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Development server with live reload |
| `npm run build` | Production build into `dist/` |
| `npm start` | Run the production build |
| `npm run typecheck`, `npm run lint` | Strict type check, linter |
| `npm test` | Rules and acceptance tests on a real server (about 40 seconds). With `POS_TEST_STORE=database` in front, every store is kept in a database. |
| `npm run test:e2e` | Browser checks (about 90 seconds). Needs Chromium with Playwright. |
| `npm run build:windows` | The Windows installer. `--here` builds the program for this machine, and `npm run test:windows` tries it. |
| `npm run bench` | Load test with 110,000 items and 50,000 past sales (about 2 minutes) |
| `npm run seed:demo -- --dir <folder>` | Demo store. Add `--big` for 10,000 variants of one product. |
| `npm run admin:create -- --username <name>` | First admin, or a rescue admin, from the command line |
| `npm run backup` | Encrypted backup |
| `npm run restore -- <file> --to <new folder>` | Restore into a new folder and check it |
| `npm run verify` | Check every file, the history chain and all stock balances |
| `npm run templates`, `npm run docs` | Rebuild the import templates and the reference documents |

On a machine without the development packages, use `node dist/api/cli.mjs backup`, `restore`, `verify` or `create-admin`.

## Documents

| For the shop | |
| --- | --- |
| [Setup walkthrough](docs/SETUP.md) | From an empty machine to the first sale |
| [Cashier guide](docs/CASHIER-GUIDE.md) | Two pages for the till |
| [Admin guide](docs/ADMIN-GUIDE.md) | Products, imports, stock, staff, reports |
| [Operations](docs/OPERATIONS.md) | Backup, restore, updates, outages, monitoring |
| [Windows program](docs/WINDOWS.md) | Installing it, connecting it to the website, working without internet |
| [Vercel](docs/VERCEL.md) | Running on Vercel with a Turso database |
| [Launch checklist](docs/LAUNCH-CHECKLIST.md) | What to confirm before real sales |

| For developers | |
| --- | --- |
| [Decisions](docs/DECISIONS.md) | What was chosen, left out and why |
| [Pricing](docs/PRICING.md) | Order of rules, rounding and worked examples |
| [States](docs/STATES.md) | How each record moves from step to step |
| [Data dictionary](docs/DATA-DICTIONARY.md) | Files, records and definitions of the figures |
| [API](docs/API.md), [openapi.json](docs/openapi.json) | Every operation, error and permission |
| [Test report](docs/TEST-REPORT.md) | Results per acceptance test, measured speed and limits |

Sample receipts are in [docs/samples](docs/samples). Import templates are in [templates](templates).

## Layout

```
apps/web              React app: till, back office, sign-in
apps/api              Server, routes, backups, command line
packages/contracts    Record schemas, money, permissions, API types
packages/domain       Business rules: pricing, stock, selling, imports, reports
packages/storage-json Files or database: commits, checkpoints, recovery, backups
desktop               Windows program around the same server and pages
tests                 Rules, acceptance, browser checks, load test
deploy                HTTPS proxy and systemd files
```
