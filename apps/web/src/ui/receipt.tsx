import type { ReceiptView, ReturnView } from '@pos/contracts';
import { formatMoney, formatQty } from '@pos/contracts';
import { Download, Printer } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { api } from '../lib/api.ts';
import { codeUri, useCode } from '../lib/barcode.ts';
import { dateTime } from '../lib/format.ts';
import { printNode } from '../lib/print.tsx';
import { useAction } from '../lib/query.ts';
import { useMe } from '../lib/session.tsx';
import { Button, ErrorNote, Segments } from './kit.tsx';

type Width = '58' | '80' | 'A4';
const Pair = ({ a, b, bold }: { a: ReactNode; b: ReactNode; bold?: boolean }) => <div className={`flex justify-between gap-2 ${bold ? 'font-semibold' : ''}`}><span className="min-w-0 break-words">{a}</span><span className="flex-none">{b}</span></div>;
const Rule = () => <div className="my-[0.45em] border-t border-dashed border-black" />;
function Head({ store, copy, title }: { store: ReceiptView['store']; copy: boolean; title?: string }) {
  return <div className="text-center">{store.logoMediaId && <img src={`/api/v1/media/${store.logoMediaId}`} alt="" className="mx-auto mb-1 max-h-[5em] max-w-[60%] object-contain" />}<div className="text-[1.35em] font-bold">{store.name}</div><div>{store.address}</div><div>{[store.phone, store.email].filter(Boolean).join('  ')}</div>{store.registrationFields.map((r) => <div key={r.label}>{r.label}: {r.value}</div>)}{title && <div className="mt-1 text-[1.15em] font-bold">{title}</div>}{copy && <div className="mt-1 font-bold tracking-widest">COPY</div>}</div>;
}
/** Everything here comes from values saved with the sale, so a reprint never changes. */
export function ReceiptPaper({ v, width, copy, qr }: { v: ReceiptView; width: Width; copy: boolean; qr: string }) {
  const m = (n: number) => formatMoney(n, v.store.decimals);
  return (
    <div className={`paper paper-${width} mx-auto`}>
      <Head store={v.store} copy={copy} /><Rule />
      <Pair a="Receipt" b={v.number} bold /><Pair a="Date" b={dateTime(v.at)} /><Pair a="Register" b={v.registerName} /><Pair a="Served by" b={v.cashierName} />{v.customerName && <Pair a="Customer" b={v.customerName} />}<Rule />
      {v.lines.map((l) => (
        <div key={l.id} className="mb-[0.5em] break-inside-avoid">
          <Pair a={l.productName} b={m(l.grossMinor)} bold />
          <div>{[l.optionText, l.sku].filter(Boolean).join('  ·  ')}</div>
          <div>{formatQty(l.qty, l.scale)}{l.unit === 'piece' ? '' : ` ${l.unit}`} × {m(l.unitPriceMinor)}{l.feeMinor ? ` + ${m(l.feeMinor)} service` : ''}</div>
          {l.serials.length > 0 && <div>Serial: {l.serials.join(', ')}</div>}{l.note && <div>{l.note}</div>}
          {l.discountMinor > 0 && <Pair a={l.promotionName ? `Discount (${l.promotionName})` : 'Discount'} b={`-${m(l.discountMinor)}`} />}
        </div>
      ))}
      <Rule /><Pair a="Gross" b={m(v.totals.grossMinor)} />{v.totals.discountMinor > 0 && <Pair a="Discounts" b={`-${m(v.totals.discountMinor)}`} />}{v.taxLines.filter((t) => t.taxMinor).map((t) => <Pair key={t.label} a={t.label} b={m(t.taxMinor)} />)}
      <div className="text-[1.3em]"><Pair a={`Total ${v.store.currency}`} b={m(v.totals.totalMinor)} bold /></div>
      {v.exchange && <><Pair a={`Returned goods (${v.exchange.returnNumber})`} b={`-${m(v.exchange.returnTotalMinor)}`} /><Pair a={v.exchange.differenceMinor >= 0 ? 'Difference collected' : 'Difference returned'} b={m(Math.abs(v.exchange.differenceMinor))} bold /></>}
      {v.cashReceivedMinor !== null && <><Pair a="Cash received" b={m(v.cashReceivedMinor)} /><Pair a="Change" b={m(v.changeMinor)} /></>}
      <Rule /><div className="text-center">{v.note && <p>{v.note}</p>}<p>{v.store.returnPolicy}</p><p>{v.store.footer}</p>{qr && <img src={qr} alt={`Receipt code ${v.lookup}`} className="mx-auto mt-[0.8em] w-[20mm]" />}<div className="font-mono text-[0.9em]">{v.lookup}</div></div>
    </div>
  );
}
export function ReturnPaper({ v, width, copy }: { v: ReturnView; width: Width; copy: boolean }) {
  const m = (n: number) => formatMoney(n, v.store.decimals);
  return (
    <div className={`paper paper-${width} mx-auto`}>
      <Head store={v.store} copy={copy} title="Return note" /><Rule /><Pair a="Return" b={v.number} bold /><Pair a="Original receipt" b={v.saleNumber} /><Pair a="Date" b={dateTime(v.at)} /><Pair a="Served by" b={v.cashierName} /><Rule />
      {v.lines.map((l, i) => <div key={i} className="mb-[0.5em]"><Pair a={l.productName} b={m(l.totalMinor)} bold /><div>{[l.optionText, l.sku].filter(Boolean).join('  ·  ')}</div><div>{formatQty(l.qty, l.scale)} returned, {l.disposition}</div></div>)}
      <Rule /><div className="text-[1.3em]"><Pair a={`Returned ${v.store.currency}`} b={m(v.totals.totalMinor)} bold /></div><Pair a="Reason" b={v.reason} /><div className="h-[3em]" /><div className="border-t border-black text-center">Customer signature</div>
    </div>
  );
}
/** Prints and records the print. The sale is already saved, so any failure here only affects paper. */
export async function printReceipt(v: ReceiptView, width: Width) {
  const { copy } = await api.post<{ copy: boolean }>('/prints', { docType: 'SALE', docId: v.id });
  await printNode(<ReceiptPaper v={v} width={width} copy={copy} qr={await codeUri('qrcode', v.lookup)} />);
}
export async function printReturn(v: ReturnView, width: Width) {
  const { copy } = await api.post<{ copy: boolean }>('/prints', { docType: 'RETURN', docId: v.id });
  await printNode(<ReturnPaper v={v} width={width} copy={copy} />);
}
export function ReceiptPanel({ v, preview = true }: { v: ReceiptView; preview?: boolean }) {
  const [width, setWidth] = useState<Width>(useMe().config.receipt.width);
  const qr = useCode('qrcode', v.lookup);
  const act = useAction();
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button busy={act.busy} icon={<Printer size={18} aria-hidden />} onClick={() => act.run(() => printReceipt(v, width))}>{v.copies ? 'Print copy' : 'Print'}</Button>
        <Button icon={<Download size={18} aria-hidden />} onClick={() => act.run(() => api.download(`/sales/${v.id}/receipt.pdf?width=${width}`))}>PDF</Button>
        <Segments label="Paper size" value={width} onChange={setWidth} options={[['58', '58 mm'], ['80', '80 mm'], ['A4', 'A4']]} />
      </div>
      {act.error && <ErrorNote error={`The sale is saved. Printing failed: ${act.error.message}`} />}
      {preview && <div className="overflow-x-auto rounded-lg bg-[#dfe5e3] p-4"><ReceiptPaper v={v} width={width} copy={v.copies > 0} qr={qr} /></div>}
    </div>
  );
}
