/**
 * The server does its work on one thread, so a long job must not hold up the tills. It works in turns of a few
 * milliseconds, and between turns it steps aside for as long as something urgent, such as a sale, is being saved.
 */
let urgent = 0; let since = 0; let n = 0; const TURN_MS = 8; const LONGEST_WAIT_MS = 250;
export async function urgently<T>(work: () => Promise<T>): Promise<T> { urgent++; try { return await work(); } finally { urgent--; } }
/** End this turn. The wait is limited, so a long job still finishes when the tills never pause. */
export async function breathe() { await new Promise<void>((r) => setImmediate(r)); for (const t = performance.now(); urgent > 0 && performance.now() - t < LONGEST_WAIT_MS; ) await new Promise((r) => setTimeout(r, 1)); since = performance.now(); }
/** Ask once per step of a long loop: has this turn lasted long enough? */
export const turnOver = () => (++n & 15) === 0 && performance.now() - since > TURN_MS;
