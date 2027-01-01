/*
 * The Windows program. It is the shop's own server and pages, the same ones a website runs, started for one PC:
 * the server listens to this PC alone, keeps everything in a folder of the person who is signed in to Windows,
 * and this window shows its pages. Nothing here knows about sales or stock.
 */
const { app, BrowserWindow, Menu, dialog, powerMonitor, safeStorage, session, shell, utilityProcess } = require('electron');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');

const NAME = 'Retail POS';
// Records stay on this PC. The usual folder of a program can travel with a Windows account to other PCs, where a second copy would do harm.
const HOME = process.env.POS_DESKTOP_HOME ? path.resolve(process.env.POS_DESKTOP_HOME) : path.join(process.env.LOCALAPPDATA || app.getPath('appData'), NAME);
fs.mkdirSync(HOME, { recursive: true }); app.setPath('userData', HOME); app.setName(NAME); app.setAppUserModelId('app.retailpos.windows');
// The program asks nobody but the shop's own website, and that only when it is told to.
app.commandLine.appendSwitch('disable-component-update'); noDictionary();
const SHOP = path.join(HOME, 'shop'); const SETTINGS = path.join(HOME, 'settings.json'); const LOG = path.join(HOME, 'program.log');
const PORTS = [47820, 47821, 47822, 47823, 47824];

/**
 * The browser inside fetches a spelling dictionary from the internet at every start, also with the spelling check off. An empty list of
 * languages does not stop it. So it gets a language called "none", whose dictionary is already here: a valid file without a single word.
 */
function noDictionary() {
  try {
    const dir = path.join(HOME, 'Dictionaries'); const file = path.join(dir, 'none-3-0.bdic'); const empty = Buffer.alloc(56); empty.write('BDic', 0, 'latin1'); empty.writeUInt16LE(1, 4); /* where the rules and the words begin */ empty.writeUInt32LE(32, 8); empty.writeUInt32LE(52, 12); for (const at of [32, 36, 40, 44]) empty.writeUInt32LE(48, at);
    if (!fs.existsSync(file)) { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file, empty); }
    const at = path.join(HOME, 'Preferences'); let now = {}; try { now = JSON.parse(fs.readFileSync(at, 'utf8')); } catch { /* the first start */ } const d = now.spellcheck?.dictionaries;
    if (d?.length !== 1 || d[0] !== 'none') fs.writeFileSync(at, JSON.stringify({ ...now, browser: { ...now.browser, enable_spellchecking: false }, spellcheck: { ...now.spellcheck, dictionaries: ['none'], dictionary: '' } }));
  } catch { /* the program works without this too */ }
}

const read = () => { try { return JSON.parse(fs.readFileSync(SETTINGS, 'utf8')); } catch { return {}; } };
const save = (change) => { const tmp = `${SETTINGS}.tmp`; fs.writeFileSync(tmp, JSON.stringify({ ...read(), ...change }, null, 1)); fs.renameSync(tmp, SETTINGS); };
const note = (text) => { try { if (fs.existsSync(LOG) && fs.statSync(LOG).size > 5_000_000) fs.renameSync(LOG, `${LOG}.old`); fs.appendFileSync(LOG, text.endsWith('\n') ? text : `${text}\n`); } catch { /* a full disk must not stop a sale */ } };

/** The key to the website is locked with the Windows account, so a copied folder is of no use on another PC. */
const keyIn = () => { const { key, plain } = read(); if (plain) return plain; if (!key) return ''; try { return safeStorage.decryptString(Buffer.from(key, 'base64')); } catch { note('The key for the website could not be unlocked with this Windows account.'); return ''; } };
const keyOut = (k) => { if (!k) return save({ key: undefined, plain: undefined }); if (safeStorage.isEncryptionAvailable()) save({ key: safeStorage.encryptString(k).toString('base64'), plain: undefined }); else save({ plain: k, key: undefined }); };

const free = (port) => new Promise((ok) => { const s = net.createServer(); s.once('error', () => ok(false)); s.listen(port, '127.0.0.1', () => s.close(() => ok(true))); });
async function pickPort() { const last = read().port; for (const p of [last, ...PORTS]) if (p && (await free(p))) return p; return 0; }

let win = null; let server = null; let base = ''; let leaving = false; let tries = 0; let tail = [];

async function startServer() {
  const root = app.getAppPath(); const port = await pickPort(); tail = [];
  const child = utilityProcess.fork(path.join(root, 'dist', 'api', 'server.mjs'), [], {
    serviceName: `${NAME} server`, stdio: 'pipe', cwd: HOME,
    env: { ...process.env, NODE_ENV: 'production', POS_DESKTOP: '1', POS_HOST: '127.0.0.1', POS_PORT: String(port), POS_ALLOW_HTTP: '1', POS_DATA_DIR: SHOP, POS_BACKUP_KEY_FILE: path.join(HOME, 'backup.key'), POS_WEB_DIR: path.join(root, 'dist', 'web'), POS_APP_VERSION: app.getVersion(), POS_LINK_KEY: keyIn() },
  });
  server = child;
  child.on('message', (m) => { if (m?.type === 'key') keyOut(m.key); if (m?.type === 'reset') void startAgain(); });
  await new Promise((ok, no) => {
    let buf = ''; const lines = (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); note(line); tail.push(line); if (tail.length > 20) tail.shift(); if (line.includes('"msg":"Listening"')) { base = `http://127.0.0.1:${JSON.parse(line).port}`; save({ port: JSON.parse(line).port }); ok(); } } };
    child.stdout.on('data', (d) => lines(String(d))); child.stderr.on('data', (d) => { note(String(d)); tail.push(String(d)); });
    child.once('exit', (code) => { if (server === child) server = null; no(Object.assign(new Error('The program could not open the shop.'), { exitCode: code })); if (base && !leaving && !child.expected) void crashed(code); });
  });
}
/** Ends the server properly: it finishes what it is saving and tells nobody else to wait. */
async function stopServer() { const child = server; if (!child) return; child.expected = true; const gone = new Promise((ok) => child.once('exit', ok)); child.postMessage({ type: 'stop' }); const late = setTimeout(() => child.kill(), 15_000); await gone; clearTimeout(late); }

async function crashed(code) {
  note(`The server ended unexpectedly (${code}).`); base = ''; if (++tries <= 3) { try { await startServer(); await win?.loadURL(base); setTimeout(() => { tries = 0; }, 60_000).unref(); return; } catch { /* told below */ } } failed(new Error('It ended several times in a row.'));
}
function failed(e) {
  const why = tail.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter((l) => l?.level === 'error').map((l) => l.message || l.msg).at(-1); note(`Could not start: ${e.stack || e}`);
  const n = dialog.showMessageBoxSync({ type: 'error', title: NAME, message: 'The program could not open the shop.', detail: `${why || e.message}\n\nNothing was changed or deleted. Your records are in:\n${SHOP}`, buttons: ['Try again', 'Open the folder', 'Close'], defaultId: 0, cancelId: 2, noLink: true });
  if (n === 1) void shell.openPath(HOME); if (n === 0) app.relaunch(); leaving = true; app.exit(1);
}
/** Puts the shop on this PC aside and begins with an empty one. Nothing is deleted. */
async function startAgain() {
  try {
    await win?.loadURL('about:blank'); await stopServer(); const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15); if (fs.existsSync(SHOP)) fs.renameSync(SHOP, path.join(HOME, `shop-before-${stamp}`)); if (fs.existsSync(path.join(HOME, 'backup.key'))) fs.copyFileSync(path.join(HOME, 'backup.key'), path.join(HOME, `backup-before-${stamp}.key`));
    await session.defaultSession.clearStorageData(); await startServer(); await win?.loadURL(base);
  } catch (e) { failed(e); }
}

function open() {
  const { bounds, full } = read(); win = new BrowserWindow({ width: 1366, height: 800, minWidth: 420, minHeight: 500, ...bounds, title: NAME, backgroundColor: '#f3f5f4', show: false, icon: path.join(app.getAppPath(), 'icon.png'), autoHideMenuBar: true, webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false, devTools: !app.isPackaged } });
  win.once('ready-to-show', () => { if (full !== false) win.maximize(); win.show(); }); win.on('page-title-updated', (e) => e.preventDefault());
  win.on('close', () => { try { save({ bounds: win.getNormalBounds(), full: win.isMaximized() }); } catch { /* the window opens at its usual size next time */ } }); win.on('closed', () => { win = null; });
  const own = (url) => url.startsWith(`${base}/`) || url === base || url === 'about:blank';
  // Pages of the shop stay in this window. Anything else, such as a link a person clicks, opens in the normal browser.
  win.webContents.on('will-navigate', (e, url) => { if (!own(url)) { e.preventDefault(); if (/^https:\/\//.test(url)) void shell.openExternal(url); } });
  win.webContents.setWindowOpenHandler(({ url }) => { if (own(url) || url.startsWith('blob:')) return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true, webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false } } }; if (/^https:\/\//.test(url)) void shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('render-process-gone', () => { if (!leaving) win?.webContents.reload(); });
  return win.loadURL(base);
}
/** The folder holds the whole shop, so it opens only for an admin who is signed in here. A till login gets no way around the till. */
async function openRecords() {
  let me = null; try { const jar = await session.defaultSession.cookies.get({ url: base }); const r = await fetch(`${base}/api/v1/auth/me`, { headers: { cookie: jar.map((c) => `${c.name}=${c.value}`).join('; ') } }); if (r.ok) me = await r.json(); } catch { /* told below */ }
  if (me?.user?.role === 'ADMIN' && !me.locked) return void shell.openPath(HOME); note('The folder with the records was refused: no admin is signed in.');
  await dialog.showMessageBox(win, { type: 'info', title: NAME, message: 'Only an admin can open this folder.', detail: 'It holds the whole shop. Sign in as an admin and try again.', buttons: ['OK'] });
}
const menu = () => Menu.buildFromTemplate([
  { label: 'Program', submenu: [{ label: 'Open the folder with my records', click: () => void openRecords() }, { type: 'separator' }, { label: `Version ${app.getVersion()}`, enabled: false }, { type: 'separator' }, { role: 'quit', label: 'Close the program' }] },
  { label: 'Edit', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
  { label: 'View', submenu: [{ role: 'reload', label: 'Load the page again' }, { type: 'separator' }, { role: 'zoomIn', label: 'Larger' }, { role: 'zoomOut', label: 'Smaller' }, { role: 'resetZoom', label: 'Normal size' }, { type: 'separator' }, { role: 'togglefullscreen', label: 'Full screen' }] },
]);

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(async () => {
    Menu.setApplicationMenu(menu()); session.defaultSession.setSpellCheckerEnabled(false); session.defaultSession.setPermissionRequestHandler((_w, what, ok) => ok(what === 'clipboard-sanitized-write' || what === 'fullscreen')); session.defaultSession.setPermissionCheckHandler((_w, what) => what === 'clipboard-sanitized-write' || what === 'fullscreen');
    try { await startServer(); await open(); } catch (e) { return failed(e); }
    powerMonitor.on('resume', () => server?.postMessage({ type: 'wake' }));
  });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', (e) => { if (!server) return; e.preventDefault(); if (leaving) return; leaving = true; stopServer().finally(() => app.quit()); });
}
