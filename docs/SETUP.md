# Setup walkthrough

From an empty Linux machine to the first sale. Allow half an hour, plus the time to fill in your product list.

## 1. Where to run it

Use one Linux machine with a local disk. 2 GB of memory is enough for about 100,000 items; half that is fine for a few thousand.

- **A small computer in the shop** keeps the till working when the internet is down. This is the better choice for one shop.
- **A rented server** can be reached from anywhere, but a till in the browser stops when the internet does. A PC with the [Windows program](WINDOWS.md) goes on selling.
- **One Windows PC alone** needs no server at all: install the program and choose *Use only on this PC*.

Do not put the data on a network share or in a synced folder such as Dropbox. Services such as Vercel delete a program's files when it stops. There the records need a database, and the setup is different: see [VERCEL.md](VERCEL.md).

## 2. Install

Install Docker with its Compose plugin, copy this project to the machine, then in the project folder:

```bash
cp .env.example .env
```

Edit `.env`:

| You are using | `POS_SITE` | `POS_TLS` |
| --- | --- | --- |
| A public name that points to the machine | `till.example.com` | leave empty |
| The shop network by name | `pos.lan` | `"tls internal"` |
| The shop network by address | `192.168.1.10` | `"tls internal"` |

Give the backup folder to the app's user. Better still, set `POS_BACKUP_DIR` in `.env` to a folder on a second disk and use that path here:

```bash
mkdir -p backups && sudo chown 1000:1000 backups
```

Start it:

```bash
docker compose up -d --build
```

Running without Docker is described in [OPERATIONS.md](OPERATIONS.md#without-docker).

### Shop network only: trust the certificate

With `tls internal`, browsers warn until each till trusts the shop's own certificate. Save it once:

```bash
docker compose cp proxy:/data/caddy/pki/authorities/local/root.crt ./shop-root.crt
```

Install `shop-root.crt` on each till as a trusted root certificate, then restart its browser. Give the server a fixed address in your router. For a name such as `pos.lan`, add it to the router's local names or to each till's hosts file.

## 3. Create the first admin

Read the installation code. It works once and for 60 minutes. Restarting the app prints a new one.

```bash
docker compose logs app
```

Open the site, enter the code, your name, a username, a password of at least 10 characters and the store name.

**Choose the tax setting carefully.** The app never guesses a rate. Pick "no tax", or enter the rate your accountant has confirmed and say whether your prices already include it. Nothing can be sold before this choice.

## 4. Secure the backups

1. Open **Backups** and press **Back up now**.
2. Press **Test restore** next to the new file. It must report no problems.
3. Copy the key file. Without it no backup can be opened:

```bash
docker compose cp app:/keys/backup.key ./backup.key
```

Keep that copy away from the backups, for example on a USB stick in a safe, then delete it from the server folder.

## 5. Fill in the store

- **Settings, Store**: address, phone, logo, return policy.
- **Settings, Receipts**: paper width (80 mm unless you change it) and footer.
- **Settings, Scanner**: If your scanner adds characters before or after the code, enter them there. Then check a few items with **Price check** on the till, which adds nothing to a cart.
- **Staff**: an account for each person. Cashiers cannot see costs, reports or the back office.
- **Registers**: rename Register 1 or add more.

## 6. Bring in the products

1. Open **Imports** and download the Excel template. The *Examples* sheet shows how to fill it in.
2. Use one row per sellable item. Items of one product share the same `product_code`. Put each option in its own column, such as `option:color` or `option:size`. Any other option works the same way, for example `option:width`.
3. Put the starting stock in `opening_qty`. It counts only for items that are new.
4. Upload the file, check the columns, read the preview, then import. A file with any error changes nothing, and you can download the rows that need fixing.

Then compare the totals on the last screen with your own list: items, units and stock value.

## 7. First sale

1. Open the till, choose the register and enter the starting cash.
2. Scan an item, press **Pay**, type the cash you got if you want the change worked out, then **Complete sale**.
3. Print the receipt on the real printer. Check the width, the cut and that the code on it scans.
4. Return that sale so the stock is right again.

Before the first real customer, go through the [launch checklist](LAUNCH-CHECKLIST.md).
