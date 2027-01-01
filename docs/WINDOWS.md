# The Windows program

The same till and back office as the website, installed on a Windows PC. It keeps a full copy of the shop on that PC and works completely offline: it fetches nothing from the website and sends nothing to it, unless somebody presses the button for it. An admin can also let the two exchange by themselves.

It needs Windows 10 or 11 (64-bit) and about 500 MB of free disk space.

## Install

1. Download [Retail-POS-Setup-1.1.1.exe](https://github.com/fahad90f/pos/raw/claude/dreamy-johnson-1986ue/downloads/Retail-POS-Setup-1.1.1.exe) (123 MB) and open it on the PC. It installs for the person signed in to Windows and needs no administrator.
2. Windows may show a blue window, *Windows protected your PC*, because the program is not signed with a paid certificate. Choose **More info**, then **Run anyway**. Do this only with a file you got from your own source.
3. The program opens, and there is an icon on the desktop.

## Connect it to your website

1. On the website, open the back office, choose **Windows PCs**, then **Connect a PC**. A code appears. It works once, for 15 minutes.
2. In the program choose **Connect to my online shop**. Type the address of your website, the code, and a name for the PC, such as "Counter PC".
3. Leave **Exchange with the website by itself** unticked to work offline. The shop is copied once, which needs internet. Sign in with the same username and password as on the website.
4. Open a shift on the PC as usual. Each PC has a register of its own, and its receipts carry its own letters, for example `MAIN-W1-2026-000001`, so two receipts never get the same number.

Without a website, choose **Use only on this PC** instead. Then there is nothing to exchange, and you must make backups yourself.

## Every day

Nothing is different from the website. The sign at the top of the till says **Works offline**.

### Bring the PC and the website together

Sign in as an admin. Press the sign, or open **Windows PCs** in the back office, then **Exchange with the website once**. The PC sends what was done on it and fetches what is new on the website, such as new products and prices. Then it is on its own again. Do this whenever you like: every evening, once a week, or never.

Until then:

- What was sold on the PC is **only on the PC**. The website does not show it. Press the sign to see how many entries that is.
- New products and prices from the website are not on the PC.
- **Make backups.** If the PC breaks, what was not sent is lost with it. In the back office open **Backups**, download a copy and keep it on another disk.

### Let them exchange by themselves

In **Windows PCs** choose **By itself**. Whenever there is internet, the PC then sends and fetches without being asked, and the sign tells how it stands:

| Sign | Meaning |
| --- | --- |
| On the website | Everything on this PC is on the website too |
| Sending 3 | Three entries are on their way |
| No internet, 3 waiting | Keep selling. They are saved on the PC and are sent when the internet is back. |
| Not linked | The PC and the website have stopped exchanging. Press the sign to see why. Selling still works. |

News from the website arrives within about 15 seconds, or a minute when nobody has used either side for a while. Press the sign, then **Check the website now**, to do it at once. To work offline again, choose **Only when I ask it to**.

## When both sides did something

Nothing is lost and nothing is counted twice:

- **Sales, returns, khata entries, payments, stock changes** of both sides are all kept, and the balances add up.
- **The same piece sold on both sides** before they exchanged: both sales stay, and the stock shows one too many sold, for example −1. The PC cannot know what the website sells at that moment.
- **The same field changed on both sides**, such as one price: the later change stays. Different fields of one product or customer are joined.
- **The same new code for two different products**: one of them gets a different code. A barcode that already belongs to another item is left off.

Whatever needs a decision is listed under **Windows PCs**, *Please check*, on the website and on the PC.

A shift belongs to where it was opened. Count and close the PC's drawer on the PC.

## Good to know

- **Protect the PC.** It holds the whole shop: prices, costs, customers, khata and staff accounts with their scrambled passwords. The records are not encrypted. Use a Windows password, and BitLocker if you have it.
- **A lost, sold or broken PC**: on the website, **Windows PCs**, **Disconnect**. It can send and receive nothing any more. What it had not sent yet is only on that PC.
- **A new PC or a new Windows**: install, then connect it with a new code. Do not copy the program's folder to another PC, and do not put an old copy of it back. The program notices an old copy and stops exchanging, so that nothing gets mixed up.
- **Start again** on a PC: **Windows PCs**, **Disconnect this PC**. The copy that was there is put aside in its own folder, not deleted.
- **Clock**: the program warns when the PC's clock is more than five minutes off. Receipts use it.
- **Updates**: open the newer installer. The records stay. After an update from version 1.0.0 the PC works on its own; the first exchange you ask for fetches the whole shop once more. When the website was updated and the sign says that the program is older, install the newest one.
- **Removing the program** in the Windows settings leaves the records on the PC.
- **Where the records are**: in the program, press `Alt`, then **Program**, **Open the folder with my records**. Only an admin who is signed in can open it there. That is `%LOCALAPPDATA%\Retail POS`, with a `program.log` for problems.

## Build it

On Windows, or on Linux with Wine:

```bash
npm ci && npm run build
```

```bash
npm run build:windows
```

The installer is written to `dist/windows`. The one offered for download is kept in `downloads` with Git LFS. The first run downloads Electron.

To try the program on Linux, build it for this machine and let the test drive it:

```bash
npm run build:windows -- --here && npm run test:windows
```

`desktop/main.cjs` is the shell around the shop's own server and pages. How two copies are joined is described at the top of `packages/domain/src/merge.ts`; the exchange itself is in `apps/api/src/services/link.ts` (PC) and `devices.ts` (website).
