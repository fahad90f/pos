import { parse } from 'csv-parse/sync';
import { stringify } from 'csv-stringify/sync';
import ExcelJS from 'exceljs';
import { parentPort, workerData } from 'node:worker_threads';
import { inflateRawSync } from 'node:zlib';

/*
 * Spreadsheet reading and writing. Runs in a worker thread with its own memory limit and time limit, so a hostile
 * or huge file can fail without touching the till. It only turns bytes into cells: it never evaluates or downloads.
 */
type Cell = string | { v: string; k: 'n' | 'f' | 'e' };
export interface ParsedSheet { name: string; rows: { n: number; c: Cell[] }[] }
export interface SheetSpec { name: string; columns: { header: string; width?: number; kind?: 'text' | 'number' }[]; rows: (string | number | null)[][] }
export type Task = { task: 'parse'; bytes: Uint8Array; name: string; paste: boolean; limits: { unpacked: number; rows: number; cols: number; cell: number } } | { task: 'xlsx'; sheets: SheetSpec[] } | { task: 'csv'; sheet: SheetSpec } | { task: 'template'; headers: string[]; examples: string[][] };
class Refused extends Error {}

/** Read the zip directory ourselves, before any library sees the file, and prove what it really unpacks to. */
function inspectZip(b: Buffer, limit: number) {
  let end = -1; for (let i = b.length - 22; i >= Math.max(0, b.length - 65_557); i--) if (b.readUInt32LE(i) === 0x06054b50) { end = i; break; } if (end < 0) throw new Refused('This workbook is damaged. Open it in Excel and save it again.');
  const count = b.readUInt16LE(end + 10); let at = b.readUInt32LE(end + 16); let total = 0; const names: string[] = []; if (count > 2000) throw new Refused('This workbook contains too many parts.');
  for (let i = 0; i < count; i++) {
    if (at + 46 > b.length || b.readUInt32LE(at) !== 0x02014b50) throw new Refused('This workbook is damaged. Open it in Excel and save it again.');
    const flags = b.readUInt16LE(at + 8); const method = b.readUInt16LE(at + 10); const packed = b.readUInt32LE(at + 20); const size = b.readUInt32LE(at + 24); const nl = b.readUInt16LE(at + 28); const xl = b.readUInt16LE(at + 30); const cl = b.readUInt16LE(at + 32); const local = b.readUInt32LE(at + 42); const name = b.toString('utf8', at + 46, at + 46 + nl);
    if (flags & 1) throw new Refused('This workbook is password protected. Save a copy without a password.'); if (name.includes('..') || name.startsWith('/') || name.includes('\\')) throw new Refused('This workbook contains unsafe file names.');
    total += size; if (size === 0xffffffff || total > limit) throw new Refused(`This workbook unpacks to more than ${Math.round(limit / 1048576)} MB.`);
    const from = local + 30 + b.readUInt16LE(local + 26) + b.readUInt16LE(local + 28); const data = b.subarray(from, from + packed);
    if (method === 8) { try { inflateRawSync(data, { maxOutputLength: Math.max(1, size) }); } catch { throw new Refused('This workbook unpacks to more than it declares and was refused.'); } } else if (method !== 0) throw new Refused('This workbook uses an unsupported compression.');
    names.push(name); at += 46 + nl + xl + cl;
  }
  if (names.some((n) => /vbaProject|macrosheets|activeX/i.test(n))) throw new Refused('This workbook contains macros. Save it as a normal .xlsx workbook without macros.'); if (names.some((n) => n.includes('externalLinks/'))) throw new Refused('This workbook links to other files. Copy the sheet, paste values only into a new workbook and upload that.');
  if (!names.includes('[Content_Types].xml') || !names.some((n) => n.startsWith('xl/'))) throw new Refused('This is not an Excel workbook.');
}
function cellOf(c: ExcelJS.Cell): Cell {
  const v = c.value as unknown; if (v === null || v === undefined) return ''; if (typeof v === 'string') return v; if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'number') { const n = String(Number(v.toPrecision(15))); const zeros = /^0{2,}$/.exec(c.numFmt ?? ''); return { v: zeros && /^\d+$/.test(n) ? n.padStart(zeros[0].length, '0') : n, k: 'n' }; }
  if (v instanceof Date) return { v: `a date (${v.toISOString().slice(0, 10)})`, k: 'e' }; const o = v as Record<string, unknown>;
  if ('formula' in o || 'sharedFormula' in o) return { v: `=${String(o.formula ?? o.sharedFormula).slice(0, 80)}`, k: 'f' }; if ('error' in o) return { v: String(o.error), k: 'e' };
  if ('richText' in o) return (o.richText as { text: string }[]).map((t) => t.text).join(''); if ('text' in o) return typeof o.text === 'object' ? ((o.text as { richText?: { text: string }[] }).richText ?? []).map((t) => t.text).join('') : String(o.text); return String(v);
}
async function readFile(t: Extract<Task, { task: 'parse' }>): Promise<ParsedSheet[]> {
  const b = Buffer.from(t.bytes.buffer, t.bytes.byteOffset, t.bytes.byteLength); const { limits } = t; const ext = /\.([a-z0-9]+)$/i.exec(t.name)?.[1]?.toLowerCase() ?? ''; let cells = 0;
  const check = (rows: number, cols: number) => { if (rows > limits.rows) throw new Refused(`There are more than ${limits.rows.toLocaleString('en-US')} rows. Split the file.`); if (cols > limits.cols) throw new Refused(`There are more than ${limits.cols} columns.`); };
  const measure = (c: Cell, n: number) => { const s = typeof c === 'string' ? c : c.v; if (s.length > limits.cell) throw new Refused(`Row ${n} has a cell longer than ${limits.cell.toLocaleString('en-US')} characters.`); if (++cells > 3_000_000) throw new Refused('This file has too many cells.'); };
  const zip = b.length > 4 && b.readUInt32LE(0) === 0x04034b50;
  if (b.length > 8 && b.readUInt32BE(0) === 0xd0cf11e0) throw new Refused('This is an old .xls file or a password-protected workbook. Save it as .xlsx without a password.');
  if (ext === 'xlsm' || ext === 'xls' || ext === 'xlsb') throw new Refused('Save the workbook as .xlsx, without macros, and upload that.');
  if (zip) {
    if (ext !== 'xlsx') throw new Refused('The file name and its contents do not match. Upload a real .xlsx or .csv file.'); inspectZip(b, limits.unpacked);
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(b as never, { ignoreNodes: ['dataValidations', 'conditionalFormatting', 'hyperlinks', 'drawing', 'picture', 'extLst', 'tableParts'] }); const out: ParsedSheet[] = [];
    for (const ws of wb.worksheets) {
      const rows: ParsedSheet['rows'] = []; ws.eachRow({ includeEmpty: false }, (r) => { const c: Cell[] = []; r.eachCell({ includeEmpty: false }, (cell, col) => { const x = cellOf(cell); if (typeof x === 'string' ? x.trim() : x.v) { while (c.length < col - 1) c.push(''); c[col - 1] = x; measure(x, r.number); } }); if (c.length) { rows.push({ n: r.number, c }); check(rows.length, c.length); } }); out.push({ name: ws.name, rows });
    }
    if (!out.length) throw new Refused('This workbook has no sheets.'); return out;
  }
  if (ext && !['csv', 'txt', 'tsv'].includes(ext)) throw new Refused('Upload an .xlsx or .csv file.'); let text: string; try { text = new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { throw new Refused('This CSV is not saved as UTF-8. In Excel choose "CSV UTF-8 (Comma delimited)".'); }
  if (text.includes('\u0000')) throw new Refused('This is not a text file.'); const head = text.slice(0, 5000).split(/\r?\n/)[0] ?? ''; const count = (d: string) => head.split(d).length; const delimiter = t.paste || (count('\t') > count(',') && count('\t') > count(';')) ? '\t' : count(';') > count(',') ? ';' : ',';
  let recs: string[][]; try { recs = parse(text, { bom: true, delimiter, relax_column_count: true, skip_empty_lines: false, max_record_size: 2_000_000, ...(t.paste ? { relax_quotes: true } : {}) }) as string[][]; } catch (e) { throw new Refused(`This CSV could not be read: ${(e as Error).message.split('.')[0]}.`); }
  const rows: ParsedSheet['rows'] = [];
  // Our own CSV exports put an apostrophe before =, +, - and @ so spreadsheets do not run them. Take it off again here.
  recs.forEach((r, i) => { const c = r.map((x) => x.replace(/^'(?=[=+\-@\t\r])/, '')); while (c.length && !c[c.length - 1]!.trim()) c.pop(); if (!c.some((x) => x.trim())) return; for (const x of c) measure(x, i + 1); rows.push({ n: i + 1, c }); check(rows.length, c.length); }); return [{ name: t.paste ? 'Pasted rows' : 'CSV', rows }];
}
export const csvSafe = (v: string | number | null) => (typeof v === 'string' && /^[=+\-@\t\r]/.test(v) ? `'${v}` : (v ?? ''));
async function writeXlsx(sheets: SheetSpec[]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook(); wb.created = new Date();
  for (const s of sheets) { const ws = wb.addWorksheet(s.name.slice(0, 31), { views: [{ state: 'frozen', ySplit: 1 }] }); ws.columns = s.columns.map((c) => ({ header: c.header, width: c.width ?? 16, style: c.kind === 'number' ? {} : { numFmt: '@' } })); ws.getRow(1).font = { bold: true }; for (const r of s.rows) ws.addRow(r); }
  return Buffer.from(await wb.xlsx.writeBuffer());
}
const GUIDE: [string, string][] = [
  ['product_code', 'Required. The same code on every row of one product family.'], ['product_name', 'Required for new products. Use the same name on every row of the family.'], ['sku', 'Required. One unique code per exact item. Existing items are matched by it.'], ['barcode', 'Optional. Keep as text so leading zeros survive.'], ['option:color, option:size ...', 'What makes items different. Fill the same options on every row of a family. Leave all blank for a simple item. Add more columns such as option:capacity.'],
  ['price', 'Required for new items. Selling price, like 1590 or 1590.50. Blank keeps the saved price.'], ['cost', 'Required for new items. Cost of one unit. Blank keeps the saved cost.'], ['opening_qty', 'Optional, new items only. Whole units in stock now. Must be blank for existing items.'], ['reorder_level', 'Optional. Warn at or below this many.'], ['category / brand', 'Optional. New names are created after you confirm them.'], ['status', 'ACTIVE or INACTIVE. Blank means ACTIVE for new items and no change for existing ones.'],
  ['', ''], ['How to start', 'Fill the Catalog sheet from row 7. Row 6 holds the headers. The Examples sheet is never imported: copy its rows into Catalog to try them.'], ['Blank cells', 'A blank never deletes anything. Rows you leave out are not touched.'],
];
async function template(headers: string[], examples: string[][]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook(); const num = new Set(['price', 'cost', 'opening_qty', 'reorder_level']); const fill = (argb: string) => ({ type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb } });
  const sheet = (name: string, title: string, sub: string, rows: string[][]) => {
    const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 6, showGridLines: name === 'Catalog' }] }); ws.getColumn(1).width = 3; ws.getCell('B2').value = title; ws.getCell('B2').font = { bold: true, size: 16 }; ws.getCell('B3').value = sub; ws.getCell('B3').font = { color: { argb: 'FF5B6470' } };
    headers.forEach((h, i) => { const c = ws.getCell(6, i + 2); c.value = h; c.font = { bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = fill(['product_code', 'product_name', 'sku', 'price', 'cost'].includes(h) ? 'FF14532D' : 'FF475569'); const col = ws.getColumn(i + 2); col.width = h === 'product_name' ? 24 : Math.max(13, h.length + 3); if (!num.has(h)) col.numFmt = '@'; });
    rows.forEach((r, k) => r.forEach((v, i) => { if (v === '') return; const c = ws.getCell(7 + k, i + 2); c.value = num.has(headers[i]!) ? Number(v) : v; }));
  };
  sheet('Catalog', 'Product catalog import', 'Enter one row for each exact item, starting in row 7. See the Guide sheet.', []); sheet('Examples', 'Examples', 'Seven sample items in three products. This sheet is never imported.', examples);
  const g = wb.addWorksheet('Guide'); g.getColumn(1).width = 30; g.getColumn(2).width = 110; g.addRow(['Column', 'What to enter']).font = { bold: true }; for (const r of GUIDE) g.addRow(r); g.eachRow((r) => { r.alignment = { wrapText: true, vertical: 'top' }; }); return Buffer.from(await wb.xlsx.writeBuffer());
}
export async function runTask(t: Task): Promise<unknown> {
  switch (t.task) { case 'parse': return readFile(t); case 'xlsx': return writeXlsx(t.sheets); case 'template': return template(t.headers, t.examples); case 'csv': return Buffer.from(`\ufeff${stringify([t.sheet.columns.map((c) => c.header), ...t.sheet.rows.map((r) => r.map((v, i) => (t.sheet.columns[i]?.kind === 'number' ? (v ?? '') : csvSafe(v))))], { record_delimiter: 'windows' })}`); }
}
if (parentPort) runTask(workerData as Task).then((r) => parentPort!.postMessage({ ok: true, r }), (e: Error) => parentPort!.postMessage({ ok: false, refused: e instanceof Refused, message: e.message }));
