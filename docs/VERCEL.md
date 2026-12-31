# Vercel

You can run the shop on Vercel when its records are kept in a [Turso](https://turso.tech) database. Vercel itself deletes the files of a program when it stops, so without a database the server refuses to open a store there.

A small computer in the shop is still the better choice if your internet connection is not reliable: on Vercel, no internet means no sales in the browser. A PC with the [Windows program](WINDOWS.md) goes on selling and sends its sales later. See [SETUP.md](SETUP.md).

## Set it up

**1. Import the repository.** On Vercel choose **Add New, Project** and pick this repository. Vercel reads [`vercel.json`](../vercel.json) and shows two services, `web` and `api`. Keep them together in one project.

If the page says "Multiple applications detected" and lists `apps/api` as a Node app, it has guessed the layout instead of reading the file. Reload the page. Do not deploy that guess, because the server cannot run that way.

**2. Add the database.** In the project settings under **Environment Variables**, add these for **Production only**:

| Name | Value |
| --- | --- |
| `TURSO_DATABASE_URL` | The address of the database. It starts with `libsql://`. |
| `TURSO_AUTH_TOKEN` | An access token for it with permission to read and write, made on the Turso page of the database. Save it as a secret value. |
| `POS_SETUP_CODE` | Optional. A code of at least 16 characters that you make up, for creating the first admin. Remove it afterwards. |

Never put the token in a file of this project. Anyone who has it can read and change every record.

**3. Deploy.** Then open `https://<your site>/health/ready`. It must say `ready`.

**4. Create the first admin.** Open the site and enter your `POS_SETUP_CODE`. Without one, the server prints a code in the project's **Logs** each time the setup page is opened and no code is valid. It works for 60 minutes.

**5. Download a first backup** under **Backups**, as described [below](#backups).

## The two services

| Service | What it is | Public addresses |
| --- | --- | --- |
| `web` | The pages, built by Vite and served as files | Everything not listed below |
| `api` | The server, built from [`Dockerfile.vercel`](../Dockerfile.vercel) | `/api/…` and `/health/…` |

There are no bindings. Only the browser calls the API, on the same address as the pages, so neither service calls the other.

- Both roots are the repository folder, because both services use the shared code in `packages/`.
- `api` is a container, because it is one program that answers all addresses and keeps the current records in memory.
- `web` sends the same security headers as the server does. A test compares the two.

## How it differs from your own server

| | Your own server | Vercel with Turso |
| --- | --- | --- |
| Records | Files on its disk | Tables in the database, with the same checksums and history |
| Copies of the server | Exactly one | As many as Vercel starts. The database gives each entry its number once, so the last unit is still sold once. |
| Changes made by someone else | On screen at once | Within 10 seconds; 30 seconds when nobody has touched the page for five minutes |
| Backups | Automatic, in a folder | You download them |
| Largest file to import or upload | 25 MB | 4.5 MB, a limit of Vercel |
| First page after a quiet time | At once | After a few seconds, while the server starts |

If the database does not answer, nothing is sold and the page says so. It continues by itself when the database is back.

## Region

Every step at the till travels from the shop to the server and back. Vercel starts new projects in Washington, D.C. (`iad1`). A Turso database in `aws-us-east-1` is in the same place, so those two work well together, but both are far from a shop in Asia or Europe.

For a faster till, create the Turso database in the region nearest to the shop, and set the same region for the Vercel project under **Settings, Functions**. This is easiest before you enter anything. Later, move the records with a backup.

## Backups

Under **Backups**, choose a password and press **Make and download**. The server builds the file, restores it once as a test and then sends it. Do this at least once a week. The dashboard reminds you when the last one is older than that.

Keep the file and its password in different places. The password is stored nowhere, and without it nobody can open the file.

Turso can also take a database back to an earlier moment. How far back depends on your plan there. The app notices this and shows the earlier state.

To restore a backup, use any computer with Node and this project. Create a **new, empty** database and set the two variables to it. The command asks for the password:

```bash
npm ci
```

```bash
TURSO_DATABASE_URL=libsql://… TURSO_AUTH_TOKEN=… npm run restore -- FILE.rposbak --to-database
```

It must end with "the same as the backup". Then put the new address and token into the Vercel project and deploy again. A backup can also be restored into a folder for your own server; see [OPERATIONS.md](OPERATIONS.md#restore).

## Use and cost

Vercel charges for requests and working time, and its free plan pauses the site when a limit is reached. For this reason pages on Vercel ask for changes every ten seconds instead of keeping a connection open. A page that is hidden or locked asks nothing. One till that is open twelve hours a day asks about 130,000 times a month.

Look at **Usage** on both Vercel and Turso in the first week. A paused site cannot sell.

## Preview sites

Vercel also builds a site for every other branch. Such a site does not open the shop's database, even if it is given the address. To try things on a preview, give the Preview environment another database and set `POS_PREVIEW_DATABASE=1` for Preview only.

## A trial without a database

```
POS_ALLOW_TEMPORARY_STORE=1
```

With this variable and no database, the server opens a store in temporary files. Everything is erased when Vercel stops the program, and every screen says so. Use made-up data only.

## Try it on your own computer

You need Docker and the Vercel command line tool. Put the variables in a file named `.env` first. With `--local`, Vercel does not read `.env.local`. Do not use the shop's database for this.

```bash
npx vercel dev --local
```

## What was tested

| | |
| --- | --- |
| **Tested** | All server and browser checks on a store in a database that stands in for Turso. A short trial on a real Turso database: setup, an import of 10,000 items, two copies of the server selling the last unit at once, a photo, a backup, a restore and a sudden stop. The container built from `Dockerfile.vercel`, stopped and started again on the same database. |
| **Not tested** | These checks did not run against a deployment on Vercel. How long a start takes there and what a month costs is shown in the Vercel dashboard. |

The figures are in the [test report](TEST-REPORT.md).
