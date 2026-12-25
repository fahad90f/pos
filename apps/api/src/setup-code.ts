import { randomInt } from 'node:crypto';
import { digestOf } from './app.ts';
import type { Auth } from './auth.ts';

const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
/** One-use installation code. Only its digest is kept, it expires, and it stops working once an admin exists. */
export function issueSetupCode(auth: Auth, minutes = 60): string {
  const code = Array.from({ length: 3 }, () => Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join('')).join('-'); auth.setupSecret = { hash: digestOf(code), until: Date.now() + minutes * 60_000 }; return code;
}
