import { randomInt } from 'node:crypto';
import { digestOf } from './app.ts';
import type { Auth } from './auth.ts';

const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
/** One-use installation code. Only its digest is kept, it expires, and it stops working once an admin exists. */
export async function issueSetupCode(auth: Auth, minutes = 60): Promise<string> {
  const code = Array.from({ length: 3 }, () => Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join('')).join('-'); const hash = digestOf(code); const until = Date.now() + minutes * 60_000;
  await auth.app.db?.putBlob('shared', `setup/${hash}`, Buffer.from('1'), { expires: until }); auth.setupSecret = { hash, until }; return code;
}
/** Show a code in the server's log while there is no admin yet. On a host that starts and stops the server by itself, a new one follows when the last has expired. */
export async function showSetupCode(auth: Auth) {
  const { app } = auth; if (!app.ready || !auth.needsSetup || (auth.setupSecret && auth.setupSecret.until > Date.now() + 60_000)) return;
  if (app.cfg.setupCode && app.cfg.setupCode.length >= 16) { app.log('info', 'First run: open the site and enter the installation code set in POS_SETUP_CODE'); return; }
  if (app.cfg.setupCode) app.log('warn', 'POS_SETUP_CODE is ignored: it must have at least 16 characters');
  process.stdout.write(`\n  First run: open the site and enter this installation code (valid for 60 minutes, one use):\n\n      ${await issueSetupCode(auth)}\n\n`);
}
