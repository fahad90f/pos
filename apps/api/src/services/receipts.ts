import bwipjs from 'bwip-js/node';
import PDFDocument from 'pdfkit';
import { formatMoney, formatQty, type ReceiptView, type ReturnView, type SaleRec, type SaleRow } from '@pos/contracts';
import { addDays, returnedSoFar, stamp, type State } from '@pos/domain';

export function receiptView(s: State, sale: SaleRec): ReceiptView {
  const back = returnedSoFar({ state: s }, sale); const tax = new Map<string, { label: string; netMinor: number; taxMinor: number }>();
  for (const l of sale.lines) { const k = `${l.taxMode}|${l.taxBps}`; const t = tax.get(k) ?? { label: l.taxMode === 'NONE' ? 'No tax' : l.taxMode === 'EXEMPT' ? 'Exempt' : `${sale.storeSnapshot.taxName} ${l.taxBps / 100}%${l.taxMode === 'INCLUSIVE' ? ' included' : ''}`, netMinor: 0, taxMinor: 0 }; t.netMinor += l.netMinor; t.taxMinor += l.taxMinor; tax.set(k, t); }
  const days = s.settings!.returns.windowDays; const until = addDays(sale.businessDate, days); const x = sale.exchangeId ? s.get('exchanges', sale.exchangeId) : null;
  return {
    id: sale.id, number: sale.number, lookup: sale.lookup, at: sale.at, businessDate: sale.businessDate, offset: sale.offset, registerName: sale.registerName, cashierName: sale.actorName, customerName: sale.customerName, totals: sale.totals, taxLines: [...tax.values()], cashReceivedMinor: sale.cashReceivedMinor, changeMinor: sale.changeMinor, store: sale.storeSnapshot, note: sale.note, copies: s.printsByDoc.get(sale.id) ?? 0, exchangeId: sale.exchangeId, locationId: sale.locationId,
    lines: sale.lines.map((l) => ({ id: l.id, variantId: l.variantId, sku: l.sku, productName: l.productName, optionText: l.optionText, qty: l.qty, scale: l.scale, unit: l.unit, unitPriceMinor: l.unitPriceMinor, grossMinor: l.grossMinor, discountMinor: l.discountMinor, taxMinor: l.taxMinor, netMinor: l.netMinor, totalMinor: l.totalMinor, note: l.note, feeMinor: l.feeMinor, serials: l.serials, promotionName: l.promotionName, returned: back.get(l.id)!.qty, tracking: s.get('products', l.productId)?.tracking ?? 'NONE' })),
    exchange: x ? { returnNumber: s.get('returns', x.returnId)!.number, returnTotalMinor: x.returnTotalMinor, differenceMinor: x.differenceMinor } : null, returns: (s.returnsBySale.get(sale.id) ?? []).map((id) => { const r = s.get('returns', id)!; return { id, number: r.number, at: r.at, totalMinor: r.totals.totalMinor, reason: r.reason, exchange: !!r.exchangeId, newSaleId: r.exchangeId ? (s.get('exchanges', r.exchangeId)?.newSaleId ?? null) : null }; }),
    windowExpired: stamp(new Date(), s.settings!.timeZone).businessDate > until, returnableUntil: until,
  };
}
export function returnView(s: State, id: string): ReturnView | null {
  const r = s.get('returns', id); if (!r) return null; const sale = s.get('sales', r.saleId)!;
  return { id: r.id, number: r.number, at: r.at, offset: r.offset, saleNumber: r.saleNumber, saleId: r.saleId, cashierName: r.actorName, lines: r.lines.map((l) => ({ sku: l.sku, productName: l.productName, optionText: l.optionText, qty: l.qty, scale: l.scale, totalMinor: l.totalMinor, disposition: l.disposition })), totals: r.totals, reason: r.reason, store: sale.storeSnapshot, copies: s.printsByDoc.get(r.id) ?? 0, exchangeId: r.exchangeId };
}
export const saleRow = (s: State, x: SaleRec): SaleRow => ({ id: x.id, number: x.number, at: x.at, cashierName: x.actorName, customerName: x.customerName, totalMinor: x.totals.totalMinor, items: x.lines.reduce((a, l) => a + (l.scale ? 1 : l.qty), 0), returnedMinor: (s.returnsBySale.get(x.id) ?? []).reduce((a, r) => a + s.get('returns', r)!.totals.totalMinor, 0), registerName: x.registerName });
export const localTime = (at: string, tz: string) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(at));

/** Receipt as a PDF for 58 mm, 80 mm or A4 paper, drawn from the values saved with the sale. */
export async function receiptPdf(v: ReceiptView, width: '58' | '80' | 'A4', tz: string, copy: boolean): Promise<Buffer> {
  const mm = 72 / 25.4; const w = width === 'A4' ? 210 * mm : Number(width) * mm; const m = width === 'A4' ? 40 : 3.5 * mm; const fs = width === 'A4' ? 10 : width === '80' ? 8 : 7; const inner = w - 2 * m; const cur = v.store.currency; const money = (n: number) => formatMoney(n, v.store.decimals);
  const code = await bwipjs.toBuffer({ bcid: 'qrcode', text: v.lookup, scale: 4 });
  const draw = (doc: PDFKit.PDFDocument) => {
    let y = m; const text = (t: string, o: { align?: 'left' | 'center' | 'right'; bold?: boolean; size?: number; gap?: number } = {}) => { if (!t) return; doc.font(o.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(o.size ?? fs).text(t, m, y, { width: inner, align: o.align ?? 'left' }); y = doc.y + (o.gap ?? 1.5); };
    const pair = (a: string, b: string, bold = false, size = fs) => { doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size); const bw = doc.widthOfString(b) + 2; doc.text(b, m + inner - bw, y, { width: bw, align: 'right', lineBreak: false }); doc.text(a, m, y, { width: inner - bw - 6 }); y = Math.max(doc.y, y + size) + 1.5; }; const rule = () => { doc.moveTo(m, y + 2).lineTo(w - m, y + 2).lineWidth(0.5).dash(2, { space: 2 }).stroke().undash(); y += 6; };
    text(v.store.name, { align: 'center', bold: true, size: fs + 4 }); text(v.store.address, { align: 'center' }); text([v.store.phone, v.store.email].filter(Boolean).join('  '), { align: 'center' }); for (const r of v.store.registrationFields) text(`${r.label}: ${r.value}`, { align: 'center' }); if (copy) text('COPY', { align: 'center', bold: true, size: fs + 2 }); rule();
    pair('Receipt', v.number, true); pair('Date', localTime(v.at, tz)); pair('Register', v.registerName); pair('Served by', v.cashierName); if (v.customerName) pair('Customer', v.customerName); rule();
    for (const l of v.lines) { pair(l.productName, money(l.grossMinor), true); text([l.optionText, l.sku].filter(Boolean).join('  ·  ')); text(`${formatQty(l.qty, l.scale)}${l.unit === 'piece' ? '' : ` ${l.unit}`} x ${money(l.unitPriceMinor)}${l.feeMinor ? ` + ${money(l.feeMinor)} service` : ''}`); if (l.serials.length) text(`Serial: ${l.serials.join(', ')}`); if (l.note) text(l.note); if (l.discountMinor) pair(l.promotionName ? `Discount (${l.promotionName})` : 'Discount', `-${money(l.discountMinor)}`); y += 2; }
    rule(); pair('Gross', money(v.totals.grossMinor)); if (v.totals.discountMinor) pair('Discounts', `-${money(v.totals.discountMinor)}`); for (const t of v.taxLines) if (t.taxMinor) pair(t.label, money(t.taxMinor)); pair(`Total ${cur}`, money(v.totals.totalMinor), true, fs + 3);
    if (v.exchange) { pair(`Returned goods (${v.exchange.returnNumber})`, `-${money(v.exchange.returnTotalMinor)}`); pair(v.exchange.differenceMinor >= 0 ? 'Difference collected' : 'Difference returned', money(Math.abs(v.exchange.differenceMinor)), true); } if (v.cashReceivedMinor !== null) { pair('Cash received', money(v.cashReceivedMinor)); pair('Change', money(v.changeMinor)); }
    rule(); if (v.note) text(v.note, { align: 'center' }); text(v.store.returnPolicy, { align: 'center' }); text(v.store.footer, { align: 'center', gap: 4 }); const q = width === 'A4' ? 80 : 58; doc.image(code, m + (inner - q) / 2, y, { width: q }); y += q + 2; text(v.lookup, { align: 'center', size: fs - 1 }); return y + m;
  };
  // Measure once on a long page, then print on a page of exactly that height.
  const make = (h: number) => new PDFDocument({ size: [w, h], margin: 0, info: { Title: v.number }, autoFirstPage: true }); const probe = make(14000); probe.on('data', () => undefined); const h = draw(probe); probe.end();
  const doc = make(width === 'A4' ? Math.max(h, 297 * mm) : h); const parts: Buffer[] = []; doc.on('data', (b: Buffer) => parts.push(b)); const done = new Promise<Buffer>((ok) => doc.on('end', () => ok(Buffer.concat(parts)))); draw(doc); doc.end(); return done;
}
