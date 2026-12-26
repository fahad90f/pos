import { Printer, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useLocation } from 'react-router';
import { api } from '../lib/api.ts';
import { codeUri } from '../lib/barcode.ts';
import { cash, count, plural } from '../lib/format.ts';
import { printNode } from '../lib/print.tsx';
import { useAction } from '../lib/query.ts';
import { DecimalInput, Field } from '../ui/fields.tsx';
import { Button, Empty, ErrorNote, Notice, Spinner, cx } from '../ui/kit.tsx';
import { Table } from '../ui/table.tsx';
import { ItemSearch, Page, Select, usePref } from './common.tsx';

interface Label { id: string; name: string; optionText: string; sku: string; barcode: string; priceMinor: number; stock: number }
interface Size { id: string; name: string; w: number; h: number; sheet?: { cols: number; rows: number; top: number; left: number; gap: number } }
/** Sizes in millimetres. Sheets follow the common A4 layouts of 65, 24 and 21 labels. */
const SIZES: Size[] = [
  { id: 'roll40', name: 'Roll, 40 × 25 mm', w: 40, h: 25 }, { id: 'roll50', name: 'Roll, 50 × 30 mm', w: 50, h: 30 }, { id: 'roll58', name: 'Roll, 58 × 40 mm', w: 58, h: 40 },
  { id: 'a65', name: 'A4 sheet, 65 labels of 38 × 21 mm', w: 38.1, h: 21.2, sheet: { cols: 5, rows: 13, top: 10.7, left: 4.75, gap: 2.5 } }, { id: 'a24', name: 'A4 sheet, 24 labels of 64 × 34 mm', w: 63.5, h: 33.9, sheet: { cols: 3, rows: 8, top: 12.9, left: 7.25, gap: 2.5 } }, { id: 'a21', name: 'A4 sheet, 21 labels of 64 × 38 mm', w: 63.5, h: 38.1, sheet: { cols: 3, rows: 7, top: 15.1, left: 7.25, gap: 2.5 } },
];
interface Look { size: string; store: boolean; name: boolean; options: boolean; price: boolean; sku: boolean; code: boolean; dx: number; dy: number }
const LOOK: Look = { size: 'roll50', store: false, name: true, options: true, price: true, sku: true, code: true, dx: 0, dy: 0 };
const PARTS: [keyof Look, string][] = [['store', 'Store name'], ['name', 'Product name'], ['options', 'Options'], ['price', 'Price'], ['sku', 'SKU'], ['code', 'Barcode']];
interface Bars { uri: string; modules: number }
const EDGE = 1.5; const MIN_BAR = 0.19; const MAX_LABELS = 5000;
/** Bar width in mm when the code fills the label with a quiet zone of ten bars on each side. */
const barWidth = (s: Size, b: Bars) => Math.min(0.42, (s.w - EDGE * 2) / (b.modules + 20));

export function Labels() {
  const at = useLocation(); const [look, setLook] = usePref<Look>('labels', LOOK); const l = { ...LOOK, ...look }; const size = SIZES.find((s) => s.id === l.size) ?? SIZES[1]!; const set = (p: Partial<Look>) => setLook({ ...l, ...p });
  const [items, setItems] = useState<(Label & { copies: number | null })[]>([]); const [store, setStore] = useState(''); const [first, setFirst] = useState<number | null>(1); const [bars, setBars] = useState<ReadonlyMap<string, Bars>>(new Map()); const act = useAction(); const [busy, setBusy] = useState(false); const { run } = act;
  const load = (body: object) => run(async () => { const r = await api.post<{ labels: Label[]; storeName: string }>('/labels/preview', body); setStore(r.storeName); setItems((old) => [...old, ...r.labels.filter((x) => !old.some((y) => y.id === x.id)).map((x) => ({ ...x, copies: 1 }))]); });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (at.state) void load(at.state as object); }, []);
  const draw = async (list: Label[]) => { const m = new Map(bars); for (const x of list) if (!m.has(x.barcode)) { const uri = await codeUri('code128', x.barcode); m.set(x.barcode, { uri, modules: Number(/viewBox="0 0 (\d+)/.exec(decodeURIComponent(uri))?.[1] ?? 0) / 2 || 11 * (x.barcode.length + 3) }); } setBars(m); return m; };
  const shown = items.slice(0, 60).map((x) => x.barcode).join('\n'); useEffect(() => { void draw(items.slice(0, 60)).catch(() => undefined); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [shown]);
  const total = items.reduce((n, x) => n + (x.copies ?? 0), 0); const thin = items.filter((x) => { const b = bars.get(x.barcode); return l.code && b && barWidth(size, b) < MIN_BAR; }); const skip = size.sheet ? Math.max(0, (first ?? 1) - 1) : 0; const spread = (max: number) => items.flatMap((x) => Array.from({ length: x.copies ?? 0 }, () => x)).slice(0, max);
  const print = async () => { setBusy(true); try { await run(async () => { const m = await draw(items); await printNode(<Sheets list={spread(MAX_LABELS)} l={l} size={size} bars={m} store={store} skip={skip} />); }); } finally { setBusy(false); } };
  return (
    <Page title="Print labels" back={['/admin/products', 'Products']} actions={<Button look="main" busy={busy} disabled={!total || total > MAX_LABELS} icon={<Printer size={18} aria-hidden />} onClick={() => void print()}>Print {plural(total, 'label')}</Button>}>
      <ErrorNote error={act.error} />
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <section className="panel space-y-4 p-4">
          <ItemSearch onPick={(v) => void load({ ids: [v.id] })} />
          {items.length > 0 && <div className="flex flex-wrap items-center gap-2"><span className="text-soft">Copies for all:</span><Button small onClick={() => setItems(items.map((x) => ({ ...x, copies: 1 })))}>One each</Button><Button small onClick={() => setItems(items.map((x) => ({ ...x, copies: Math.max(0, Math.floor(x.stock)) })))}>One per unit in stock</Button><Button small look="quiet" onClick={() => setItems([])}>Remove all</Button></div>}
          <div className="max-h-[46vh] overflow-y-auto"><Table caption="Items to label" rows={items.slice(0, 200)} id={(x) => x.id} empty={act.busy ? <Spinner /> : <Empty title="No items chosen">Scan or search here, or select items in the products grid and choose Labels.</Empty>} cols={[{ key: 'n', label: 'Item', cell: (x) => <><div className="font-medium">{x.name}</div><div className="text-soft">{x.optionText} <span className="code">{x.barcode}</span></div></> }, { key: 'c', label: 'Copies', num: true, cell: (x) => <DecimalInput aria-label={`Copies for ${x.sku}`} className="ml-auto w-20" scale={0} value={x.copies} onChange={(v) => setItems(items.map((y) => (y.id === x.id ? { ...y, copies: v } : y)))} /> }, { key: 'x', label: '', cell: (x) => <Button look="quiet" small aria-label={`Remove ${x.sku}`} icon={<Trash2 size={17} aria-hidden />} onClick={() => setItems(items.filter((y) => y.id !== x.id))} /> }]} /></div>
          {items.length > 200 && <p className="text-soft">The first 200 of {count(items.length)} items are listed. All of them are printed.</p>}
          {total > MAX_LABELS && <Notice tone="warn">Print up to {count(MAX_LABELS)} labels at a time.</Notice>}
        </section>
        <section className="panel space-y-4 p-4">
          <Select label="Label size" value={size.id} onChange={(v) => set({ size: v })} options={SIZES.map((s) => [s.id, s.name])} />
          <fieldset><legend className="mb-1 font-medium">Show on the label</legend><div className="flex flex-wrap gap-x-5">{PARTS.map(([k, t]) => <label key={k} className="flex min-h-10 items-center gap-2"><input type="checkbox" className="check" checked={!!l[k]} onChange={(e) => set({ [k]: e.target.checked })} />{t}</label>)}</div></fieldset>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">{size.sheet && <Field label="Start at label" hint="To finish a used sheet.">{(p) => <DecimalInput {...p} scale={0} value={first} onChange={setFirst} />}</Field>}<Field label="Move right, mm">{(p) => <DecimalInput {...p} scale={1} allowNegative value={Math.round(l.dx * 10)} onChange={(v) => { if (v !== null) set({ dx: Math.max(-10, Math.min(10, v / 10)) }); }} />}</Field><Field label="Move down, mm">{(p) => <DecimalInput {...p} scale={1} allowNegative value={Math.round(l.dy * 10)} onChange={(v) => { if (v !== null) set({ dy: Math.max(-10, Math.min(10, v / 10)) }); }} />}</Field></div>
          {thin.length > 0 && <Notice tone="warn" title={`${plural(thin.length, 'barcode')} may be too fine to scan at this size`}>The bars would be under {MIN_BAR} mm. Use a wider label, or give these items a short internal barcode: {thin.slice(0, 4).map((x) => x.barcode).join(', ')}{thin.length > 4 && '…'}</Notice>}
          <div><h2 className="mb-2">Preview</h2><div className="overflow-x-auto rounded-lg bg-page p-4">{items.length ? <div className="flex flex-wrap gap-3">{spread(size.sheet ? 6 : 4).map((x, i) => <div key={i} className="border border-line bg-white"><One x={x} l={l} size={size} b={bars.get(x.barcode)} store={store} /></div>)}</div> : <p className="text-soft">Choose an item to see its label.</p>}</div><p className="mt-2 text-soft">In the print window choose the matching paper, no margins and 100% scale. Print one label and scan it before printing many.</p></div>
        </section>
      </div>
    </Page>
  );
}
function One({ x, l, size, b, store }: { x: Label; l: Look; size: Size; b: Bars | undefined; store: string }) {
  const small = size.h < 24; const bar = b ? barWidth(size, b) : 0;
  return (
    <div className="flex flex-col items-center justify-between overflow-hidden bg-white text-center text-black" style={{ width: `${size.w}mm`, height: `${size.h}mm`, padding: `${EDGE - 0.5}mm ${EDGE}mm`, fontSize: small ? '2.1mm' : '2.6mm', lineHeight: 1.15, transform: l.dx || l.dy ? `translate(${l.dx}mm, ${l.dy}mm)` : undefined }}>
      {l.store && <div className="w-full truncate">{store}</div>}
      {l.name && <div className={cx('w-full font-semibold', small ? 'truncate' : 'line-clamp-2')}>{x.name}</div>}
      {l.options && x.optionText && <div className="w-full truncate">{x.optionText}</div>}
      {l.price && <div className="font-bold" style={{ fontSize: small ? '3mm' : '4mm' }}>{cash(x.priceMinor)}</div>}
      {l.code && b && <img src={b.uri} alt={`Barcode ${x.barcode}`} style={{ width: `${b.modules * bar}mm`, height: small ? '5.5mm' : `${Math.max(7, size.h * 0.28)}mm` }} className="max-w-none flex-none" />}
      {(l.sku || l.code) && <div className="w-full truncate font-mono">{l.code ? x.barcode : x.sku}{l.sku && l.code && x.sku !== x.barcode ? ` · ${x.sku}` : ''}</div>}
    </div>
  );
}
function Sheets({ list, l, size, bars, store, skip }: { list: Label[]; l: Look; size: Size; bars: ReadonlyMap<string, Bars>; store: string; skip: number }) {
  const s = size.sheet; if (!s) return <>{list.map((x, i) => <div key={i} className={`paper-${size.id}`}><One x={x} l={l} size={size} b={bars.get(x.barcode)} store={store} /></div>)}</>;
  const per = s.cols * s.rows; const cells: (Label | null)[] = [...Array.from({ length: skip % per }, () => null), ...list]; const pages = Array.from({ length: Math.ceil(cells.length / per) }, (_, i) => cells.slice(i * per, (i + 1) * per));
  return <>{pages.map((page, i) => <div key={i} className="paper-label" style={{ width: '210mm', height: '296mm', paddingTop: `${s.top}mm`, paddingLeft: `${s.left}mm`, display: 'grid', gridTemplateColumns: `repeat(${s.cols}, ${size.w}mm)`, gridAutoRows: `${size.h}mm`, columnGap: `${s.gap}mm`, alignContent: 'start' }}>{page.map((x, k) => (x ? <One key={k} x={x} l={l} size={size} b={bars.get(x.barcode)} store={store} /> : <span key={k} />))}</div>)}</>;
}
