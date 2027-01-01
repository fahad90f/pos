# Operations

Running, backing up, restoring and updating the store. The commands are for Docker Compose, run in the project folder. For a machine without Docker see [the end](#without-docker). A shop on Vercel has its own page: [VERCEL.md](VERCEL.md).

## Daily

| Task | Command |
| --- | --- |
| Is it running? | `docker compose ps` (the app must say *healthy*) |
| Read the log | `docker compose logs --tail 100 app` |
| Stop, start | `docker compose stop`, `docker compose up -d` |
| Check every record | `docker compose exec app node dist/api/cli.mjs verify` |

The app starts again by itself after a crash or a power cut. Stopping it finishes the work in progress first. Never copy or edit files in the data folder by hand while it runs, and never run two copies on one store. The second one refuses to start.

## Backups

- An encrypted backup is made every 24 hours, and the newest 14 are kept. Change both in **Settings, Backups**.
- Each one is also copied to the folder in `POS_BACKUP_DIR`. **Put that folder on another disk**, or copy it to another place daily. The app never deletes anything there, so clear out old files yourself now and then.
- If a backup or its copy fails, the dashboard says so. The app tries a failed backup again after 15 minutes.
- **Keep the key file somewhere else.** Without it no backup can be opened, not even by you:

```bash
docker compose cp app:/keys/backup.key ./backup.key
```

- Test one regularly: **Backups, Test restore**. It rebuilds the whole store from the file in a temporary folder, checks all balances and throws the copy away.
- Before an update or a very large import, press **Back up now**.
- From the command line, while the shop is open. This one goes only to the folder you name:

```bash
docker compose exec app node dist/api/cli.mjs backup --to /backups
```

## Restore

The live store is never overwritten. You restore into a new folder, check it and then switch to it.

**1. Stop the app.** Nobody can sell until step 4.

```bash
docker compose stop app
```

**2. Restore into a new folder.** Use the file name from your backup folder and a folder name that does not exist yet.

```bash
docker compose run --rm --no-deps app node dist/api/cli.mjs restore /backups/FILE.rposbak --to /data/restored-1
```

It must end with `problems none`. Compare the printed number of sales, units and stock value with what you expect. If it reports anything else, do not use it; try an older backup.

**3. Switch to it.** In `.env`, set:

```
POS_STORE=/data/restored-1
```

**4. Start and check.** Everyone has to sign in again.

```bash
docker compose up -d
```

Open the dashboard and the last receipts. **Sales made after the backup are not in it.** Enter them again from the paper receipts, and compare the open drawer with its count.

**Going back:** set `POS_STORE` to the earlier value and run `docker compose up -d`. The old store is untouched. Delete it only when you are sure.

### A backup that was downloaded with a password

This is the kind that a store on Vercel makes. The steps are the same. The command asks for the password instead of using the key file. To put any backup into a new database, see [VERCEL.md](VERCEL.md#backups).

### On a new machine

1. Install as in [SETUP.md](SETUP.md) up to writing `.env`, but **do not start it yet**. Put the backup file into the backup folder and `backup.key` into the project folder.
2. Build the app:

```bash
docker compose build app
```

3. Hand over the key:

```bash
docker compose run --rm --no-deps -T app sh -c "umask 077 && cat > /keys/backup.key" < backup.key
```

4. Follow steps 2 to 4 above. Then remove `backup.key` from the project folder.

## When the store does not open

The page "The store is closed for safety" means a saved file is missing or damaged. The page and the log name the file.

1. Do not delete anything and do not start with an empty folder.
2. Copy the whole data folder to another disk as evidence.
3. If a disk or file system problem is behind it, fix that first.
4. Restore the newest good backup as above.

Three other pages look similar, but no data is damaged:

| Page | Meaning |
| --- | --- |
| "This host cannot keep your sales" | The server runs on a host that deletes files and has no database. See [VERCEL.md](VERCEL.md). |
| "The database cannot be reached" | Turso does not answer, or refuses the access token. The app tries again by itself. |
| "This is a preview site" | You opened a test address of Vercel. Use the shop's own address. |

If a store **in a database** is closed for safety, do not delete anything in Turso. Take the database back to an earlier moment there, or load the newest backup into a new, empty database. The app looks again every 30 seconds.

A damaged checkpoint alone is no problem. The app falls back to an older one or to the full history, and writes a line in the log.

## Other problems

| Problem | What to do |
| --- | --- |
| "Another process already owns…" | A copy is still running. Stop it with `docker compose down`, then start again. |
| "The server disk is full" | Nothing was saved. Free space or enlarge the disk. Selling continues by itself. Do not delete anything in `commits`, `payloads` or `private-media`. |
| Writer halted | The disk did not confirm a write. Restart the app: it finds out from the disk whether the last change was saved. If it happens again, replace the disk. |
| Forgotten admin password | Another admin can set a new one under **Staff**. With no other admin, create a rescue admin (below), then remove it again. |
| Lost phone for two-step sign-in | Use a recovery code, or let another admin reset the password and tick "Also turn off two-step sign-in" |
| Internet is down | A server in the shop and a PC with the [Windows program](WINDOWS.md) are not affected. In a browser, with a rented server or Vercel, write sales down and enter them later. |
| A sale from a Windows PC is missing on the website | The PC works offline until somebody asks. On the PC, press **Works offline**, then **Exchange with the website once**. |
| A Windows PC says "Not linked" | Press the sign to read why. Most often an admin disconnected it, or an old copy of the shop was put back on one side. Connect it again with a new code; see [WINDOWS.md](WINDOWS.md). |

Rescue admin. The password is asked for twice and not shown:

```bash
docker compose stop app
```

```bash
docker compose run --rm --no-deps app node dist/api/cli.mjs create-admin --username rescue --name "Rescue admin"
```

```bash
docker compose up -d
```

## Updates

1. Press **Back up now** and copy the file elsewhere.
2. Put the new version of the project in place, keeping `.env`.
3. Rebuild and start:

```bash
docker compose up -d --build
```

4. Check the dashboard and one receipt.

To go back, put the old version in place and rebuild. If the new version has already written records in a newer format, the old one refuses to open them; then restore the backup from step 1.

**Khata is such a format.** After the first khata entry, do not go back to a version from before khata, on your own server or with *Instant Rollback* on Vercel. The old version cannot read the store. Nothing is lost: put the newer version back and it opens again.

**The same goes for a second khata and for edited entries.** A version from before them opens the store, but drops the khata number and the link between an edited entry and the first one as soon as it saves that customer. The khata balance on the slip of a cash sale is lost in the same way, and so is the note that a sale was paid online: it would look like cash that is missing from the drawer. Every balance and the stock stay right. Do not go back past them all the same.

**After the first Windows PC was connected**, a version from before that cannot read the store any more. Nothing is lost: put the newer version back and it opens again.

**Restoring an old backup of the website** takes it back behind what the PCs know. They notice, stop exchanging and say so. Connect each of them again. What a PC had recorded since the backup is only on that PC, in the folder it puts aside.

## Monitoring

- `GET /health/live` answers while the program runs. `GET /health/ready` answers 200 only when the store can take sales. It also gives the free disk space and `lowDisk`. Point any uptime monitor at `https://<your site>/health/ready`.
- The log is one JSON object per line. Docker keeps ten files of 10 MB. Look for `"level":"error"`. Search words and scanned codes are not logged.
- **Backups, Server** shows disk space, memory, and how long saving takes.

## Size and growth

| | Measured |
| --- | --- |
| Memory with 110,000 items and 50,000 past sales | about 0.8 GB after start, up to 1.5 GB under load |
| Start | 3.7 seconds; 4.4 seconds after a sudden stop |
| Disk per sale | 4 KB for one item, 8 KB for three. At 200 sales a day that is about half a gigabyte a year. |
| Backup of that store | 39 MB in 10 seconds, while selling continued |

All details are in the [test report](TEST-REPORT.md).

## Security notes

- Open only ports 80 and 443. The app itself is reachable only through the proxy.
- The app runs as an ordinary user in a read-only container. The data folder can be read only by that user.
- A connected Windows PC holds a full copy of the shop, including the staff accounts. Connect only your own PCs and disconnect them when they leave the shop. Its key to the website is locked with the Windows account.
- Records in the data folder are not encrypted; backups are. If the machine could be stolen, use disk encryption.
- Someone with administrator rights on the server can change the files. The checksums reveal damage, not a determined administrator. Keep copies of the backups out of their reach.

## Without Docker

```bash
sudo useradd --system --home /var/lib/retail-pos --shell /usr/sbin/nologin retail-pos
```

Put the project in `/opt/retail-pos`, then in that folder:

```bash
npm ci && npm run build && npm prune --omit=dev
```

Write `/etc/retail-pos.env`:

```
POS_DATA_DIR=/var/lib/retail-pos/store
POS_BACKUP_KEY_FILE=/var/lib/retail-pos/backup.key
POS_PUBLIC_ORIGIN=https://till.example.com
POS_TRUST_PROXY=1
```

Install `deploy/retail-pos.service` in `/etc/systemd/system/`. If `which node` shows another path than `/usr/bin/node`, change it there. To copy backups to a second disk, set `POS_BACKUP_COPY_DIR` and add that folder to `ReadWritePaths` in the service file.

```bash
sudo systemctl enable --now retail-pos
```

The log, including the installation code, is in `journalctl -u retail-pos`. Put an HTTPS proxy in front of port 8080 on the same machine. `deploy/Caddyfile` works for Caddy if you replace `app:8080` with `127.0.0.1:8080`.

Restore works the same way with `node dist/api/cli.mjs restore`, run as the `retail-pos` user with the same settings, followed by a new `POS_DATA_DIR` in `/etc/retail-pos.env`.
