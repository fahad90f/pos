# Vercel

**Use Vercel for a trial, not for the shop.** Vercel deletes the files of a program when it stops, and it stops an idle program after about five minutes. This system keeps every sale in files, so a store there would lose its sales. For real use, follow [SETUP.md](SETUP.md).

To make that mistake impossible, the server refuses to open a store on Vercel. The page then says "This host cannot keep your sales". You can allow a trial, and every screen then carries a warning.

## The two services

Both are defined in [`vercel.json`](../vercel.json).

| Service | What it is | Public addresses |
| --- | --- | --- |
| `web` | The pages, built by Vite and served as files | Everything not listed below |
| `api` | The server, built from [`Dockerfile.vercel`](../Dockerfile.vercel) | `/api/…` and `/health/…` |

There are no bindings. Only the browser calls the API, on the same address as the pages, so neither service calls the other.

Three points differ from what Vercel detects by itself:

- Both roots are the repository folder, because both services use the shared code in `packages/`.
- `api` is a container. The server needs the `flock` program and runs all the time, which Vercel's plain Node functions do not offer.
- `web` sends the same security headers as the server does. A test compares the two.

## Allow a trial

In the Vercel project, add this environment variable and deploy again:

```
POS_ALLOW_TEMPORARY_STORE=1
```

The installation code for the first admin is in the runtime logs of `api`. Enter made-up data only, and expect the following:

- Everything is erased when Vercel stops the program: after about five idle minutes, and at every deployment. A new installation code is then printed.
- Under load Vercel may start a second copy. It has its own empty store, so people can be signed out or see different data.
- Files over 4.5 MB are refused. The shop server accepts 25 MB.
- The live connection is cut every few minutes and comes back by itself.

## Try it on your own computer

You need Docker and the Vercel command line tool. For a trial store, put `POS_ALLOW_TEMPORARY_STORE=1` in a file named `.env` first. With `--local`, Vercel does not read `.env.local`.

```bash
npm ci
```

```bash
npx vercel dev --local
```

The pages are the built ones, so changes to the code appear after a restart. For daily development `npm run dev` is quicker.

## What was tested

With `vercel dev --local`: the refusal, and in a trial the setup, a spreadsheet import, a photo upload, the live connection and a sale. `vercel build` was run for `web`. It could not be run for `api`, because that needs a Vercel account. **Nothing has been deployed to Vercel yet.**
