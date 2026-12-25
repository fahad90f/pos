import { Worker } from 'node:worker_threads';
import { AppError } from '@pos/contracts';
import type { FastifyReply } from 'fastify';
import type { ParsedSheet, SheetSpec, Task } from '../io-worker.ts';

export const LIMITS = { upload: 25 * 1024 * 1024, unpacked: 150 * 1024 * 1024, rows: 50_000, cols: 100, cell: 4000, seconds: 90 };
const url = import.meta.url.endsWith('.ts') ? new URL('../io-worker.ts', import.meta.url) : new URL('./io-worker.mjs', import.meta.url);
let running = 0; const waiting: (() => void)[] = [];
async function run<T>(task: Task): Promise<T> {
  if (running >= 2) await new Promise<void>((r) => waiting.push(r)); running++;
  try {
    return await new Promise<T>((ok, no) => {
      const w = new Worker(url, { workerData: task, resourceLimits: { maxOldGenerationSizeMb: 1536 } }); const timer = setTimeout(() => { void w.terminate(); no(new AppError(422, 'FILE_TOO_SLOW', 'This file took too long to read. Split it into smaller files.')); }, LIMITS.seconds * 1000);
      w.once('message', (m: { ok: boolean; r?: T; refused?: boolean; message?: string }) => { clearTimeout(timer); void w.terminate(); if (m.ok) ok(m.r as T); else no(new AppError(422, 'FILE_REFUSED', m.refused ? m.message! : 'This file could not be read. Open it in a spreadsheet program, save it again and retry.')); });
      w.once('error', (e: NodeJS.ErrnoException) => { clearTimeout(timer); no(e.code === 'ERR_WORKER_OUT_OF_MEMORY' ? new AppError(422, 'FILE_TOO_LARGE', 'This file needs too much memory to read. Split it into smaller files.') : e); });
    });
  } finally { running--; waiting.shift()?.(); }
}
export const parseFile = (bytes: Buffer, name: string, paste = false) => run<ParsedSheet[]>({ task: 'parse', bytes, name, paste, limits: LIMITS });
export const toXlsx = async (sheets: SheetSpec[]) => Buffer.from(await run<Uint8Array>({ task: 'xlsx', sheets }));
export const toCsv = async (sheet: SheetSpec) => Buffer.from(await run<Uint8Array>({ task: 'csv', sheet }));
export const toTemplate = async (headers: string[], examples: string[][]) => Buffer.from(await run<Uint8Array>({ task: 'template', headers, examples }));
export function sendFile(reply: FastifyReply, data: Buffer, name: string) { return reply.header('content-type', name.endsWith('.csv') ? 'text/csv; charset=utf-8' : name.endsWith('.xlsx') ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'application/octet-stream').header('content-disposition', `attachment; filename="${name.replace(/[^\w. -]/g, '_')}"`).header('x-content-type-options', 'nosniff').send(data); }
