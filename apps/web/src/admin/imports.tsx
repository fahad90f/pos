import type { ImportModeT, ImportPreview, ImportUpload, Issue, Page as PageOf, PlanRow, Rec } from '@pos/contracts';
import { FileSpreadsheet, Upload } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { ApiError, api, qs } from '../lib/api.ts';
import { cash, count, dateTime, money, plural } from '../lib/format.ts';
import { useAction, useGet, useOnce } from '../lib/query.ts';
import { Field } from '../ui/fields.tsx';
import { Badge, Button, Dialog, Empty, ErrorNote, Loaded, Notice, Segments, Spinner, ask, cx, toast } from '../ui/kit.tsx';
import { Pager, Table } from '../ui/table.tsx';
import { Menu, MenuItem, Page, Select, Stat, download, named, useFilters, useHome, useLookups } from './common.tsx';

const MODE: Record<ImportModeT, [string, string]> = { CREATE: ['Add new items', 'Every row must be new. Opening stock is allowed.'], UPSERT: ['Add new and update existing', 'New SKUs are created and known SKUs are updated. Opening stock only for new ones.'], UPDATE: ['Update existing items', 'Changes only the columns in the file. Unknown SKUs are errors.'], PRICES: ['Update prices only', 'Changes price and cost, nothing else.'] };
type Batch = Rec<'imports'>;

/* ---------- History ---------- */
export function Imports() {
  const f = useFilters(); const nav = useNavigate(); const q = useGet<PageOf<Batch>>(`/imports${qs({ page: f.page, pageSize: 25 })}`, ['imports']); const [undo, setUndo] = useState<Batch | null>(null);
  return (
    <Page title="Imports" sub="Bring products in from Excel or CSV. Nothing changes until you have seen the result and confirmed it." actions={<><Menu label="Templates"><MenuItem onClick={() => download('/imports/template?format=xlsx')}>Excel template with instructions</MenuItem><MenuItem onClick={() => download('/imports/template?format=csv')}>Empty CSV</MenuItem><MenuItem onClick={() => download('/imports/template?format=csv&examples=true')}>CSV with example rows</MenuItem><MenuItem onClick={() => download('/exports/catalog?format=xlsx')}>My catalog, ready to edit</MenuItem></Menu><Button look="main" icon={<Upload size={18} aria-hidden />} onClick={() => void nav('/admin/imports/new')}>Import a file</Button></>}>
      <section className="panel overflow-hidden"><Loaded q={q}>{(r) => <><Table caption="Past imports" rows={r.items} id={(b) => b.id} empty={<Empty title="No imports yet">Download a template, or upload your own list and match its columns.</Empty>} cols={[{ key: 'a', label: 'Time', cell: (b) => dateTime(b.at) }, { key: 'f', label: 'File', cell: (b) => <span className="break-all">{b.filename}</span> }, { key: 'm', label: 'Type', cell: (b) => MODE[b.mode][0] }, { key: 'w', label: 'By', cell: (b) => b.actorName }, { key: 'c', label: 'Items added', num: true, cell: (b) => count(b.counts.variantsCreated) }, { key: 'u', label: 'Updated', num: true, cell: (b) => count(b.counts.variantsUpdated) }, { key: 'o', label: 'Opening units', num: true, cell: (b) => count(b.counts.openingUnits) }, { key: 'v', label: 'Opening value', num: true, cell: (b) => money(b.counts.openingValueMinor) }, { key: 'x', label: '', cell: (b) => (b.status === 'UNDONE' ? <Badge tone="warn">Undone</Badge> : <Button small onClick={() => setUndo(b)}>Undo</Button>) }]} />{r.total > 0 && <Pager {...r} onPage={(p) => f.set({ page: p })} noun="imports" />}</>}</Loaded></section>
      {undo && <UndoDialog b={undo} onClose={() => setUndo(null)} onDone={() => { setUndo(null); void q.refetch(); }} />}
    </Page>
  );
}
interface UndoCheck { conflicts: { label: string; reason: string }[]; conflictCount: number; restore: number; archive: number; openingUnits: number }
function UndoDialog({ b, onClose, onDone }: { b: Batch; onClose: () => void; onDone: () => void }) {
  const act = useAction(); const once = useOnce(); const [c, setC] = useState<UndoCheck | null>(null); const { run } = act; useEffect(() => { void run(async () => setC(await api.post(`/imports/${b.id}/undo-preview`))); }, [b.id, run]);
  return (
    <Dialog title={`Undo ${b.filename}`} onClose={onClose} footer={<><Button onClick={onClose}>Close</Button><Button look="bad" disabled={!c || c.conflictCount > 0} busy={act.busy} onClick={() => act.run(async () => { await once((key) => api.post(`/imports/${b.id}/undo`, {}, { key })); toast('Import undone.'); onDone(); })}>Undo import</Button></>}>
      {!c && !act.error && <Spinner label="Checking what changed since" />}<ErrorNote error={act.error} />
      {c && (c.conflictCount ? <Notice tone="warn" title={`This import cannot be undone: ${plural(c.conflictCount, 'item')} changed since`}><ul className="max-h-60 overflow-y-auto">{c.conflicts.map((x, i) => <li key={i}><span className="code">{x.label}</span> {x.reason}</li>)}</ul>Correct these items by hand instead.</Notice> : <p>Nothing was sold or edited since. {c.archive > 0 && `${plural(c.archive, 'new item')} will be archived and ${plural(c.openingUnits, 'opening unit')} taken out of stock with correcting entries. `}{c.restore > 0 && `${plural(c.restore, 'updated item')} will return to the earlier values. `}The history keeps both.</p>)}
    </Dialog>
  );
}

/* ---------- Wizard ---------- */
const FIELDS: [string, string][] = [['product_code', 'Product code'], ['product_name', 'Product name'], ['sku', 'SKU'], ['barcode', 'Barcode'], ['price', 'Price'], ['cost', 'Cost'], ['opening_qty', 'Opening quantity'], ['reorder_level', 'Reorder level'], ['category', 'Category'], ['brand', 'Brand'], ['status', 'Status'], ['supplier_family', 'Supplier family code'], ['supplier_item', 'Supplier item code']];
interface Setup { sheet: string; headerRow: number; mapping: string[]; mode: ImportModeT; locationId: string; decimal: 'dot' | 'comma'; idPrefix: string; allowRerun: boolean; saveMappingAs: string }
export function ImportWizard() {
  const nav = useNavigate(); const home = useHome(); const lk = useLookups(); const act = useAction(); const once = useOnce(); const [up, setUp] = useState<ImportUpload | null>(null); const [set, setSet] = useState<Setup | null>(null); const [view, setView] = useState<ImportPreview | null>(null); const [stage, setStage] = useState(''); const [done, setDone] = useState<(Batch & { repeated: boolean }) | null>(null);
  const step = done ? 4 : view ? 3 : up ? 2 : 1;
  const opened = (u: ImportUpload, keep?: Setup | null) => { setUp(u); setView(null); setSet({ mode: 'CREATE', locationId: home, decimal: 'dot', idPrefix: '', allowRerun: false, saveMappingAs: '', ...keep, sheet: u.sheet, headerRow: u.headerRow ?? 0, mapping: u.columns.map((c) => (c.match === 'duplicate' ? '' : c.field)) }); };
  const reread = (patch: { sheet?: string; headerRow?: number }) => act.run(async () => opened(await api.get(`/imports/${up!.id}/source${qs({ sheet: patch.sheet ?? set!.sheet, ...(patch.headerRow ? { headerRow: patch.headerRow } : {}) })}`), set));
  const check = () => act.run(async () => { setStage('Checking every row'); try { setView(await api.post<ImportPreview>(`/imports/${up!.id}/validate`, set)); } finally { setStage(''); } });
  const commit = (ack: boolean) => act.run(async () => {
    setStage('Starting'); const poll = setInterval(() => void api.get<{ stage: string }>(`/jobs/${up!.id}`).then((s) => setStage(s.stage), () => undefined), 700);
    try { setDone(await once((key) => api.post<Batch & { repeated: boolean }>(`/imports/${up!.id}/commit`, { previewId: view!.previewId, acknowledgeWarnings: ack }, { key }))); }
    catch (e) { if (e instanceof ApiError && e.code === 'PREVIEW_STALE' && e.details) setView((e.details as { preview: ImportPreview }).preview); throw e; } finally { clearInterval(poll); setStage(''); }
  });
  return (
    <Page title="Import a file" back={['/admin/imports', 'All imports']}>
      <ol className="flex flex-wrap gap-x-6 gap-y-1" aria-label="Steps">{['Choose a file', 'Match columns', 'Check and confirm', 'Result'].map((s, i) => <li key={s} aria-current={step === i + 1 ? 'step' : undefined} className={cx('flex items-center gap-2', step === i + 1 ? 'font-semibold' : 'text-soft')}><span className={cx('grid size-6 place-items-center rounded-full text-[0.85rem]', step >= i + 1 ? 'bg-accent text-white' : 'bg-[#dfe6e4]')}>{i + 1}</span>{s}</li>)}</ol>
      <ErrorNote error={act.error} />
      {step === 1 && <Choose busy={act.busy} onFile={(f) => act.run(async () => opened(await api.upload('/imports', f)))} onPaste={(text) => act.run(async () => opened(await api.post('/imports/paste', { text })))} />}
      {step === 2 && set && lk && <Match up={up!} set={set} onSet={setSet} onReread={(p) => void reread(p)} busy={act.busy} stage={stage} onCheck={() => void check()} onBack={() => setUp(null)} locations={named(lk.locations.filter((l) => l.active))} />}
      {step === 3 && <Review key={view!.previewId} up={up!} view={view!} mode={set!.mode} busy={act.busy} stage={stage} onBack={() => setView(null)} onCommit={(a) => void commit(a)} onRerun={() => { setSet({ ...set!, allowRerun: true }); setView(null); }} />}
      {done && <section className="panel space-y-4 p-6" data-testid="import-done"><Notice tone={done.repeated ? 'warn' : 'ok'} title={done.repeated ? 'This file was already imported' : 'Import complete'}>{done.repeated ? `It was imported on ${dateTime(done.at)} by ${done.actorName}. Nothing was added again.` : `${plural(done.counts.variantsCreated, 'item')} added, ${count(done.counts.variantsUpdated)} updated, ${plural(done.counts.openingUnits, 'opening unit')} worth ${cash(done.counts.openingValueMinor)} at cost.`}</Notice><div className="flex flex-wrap gap-2"><Button look="main" onClick={() => void nav('/admin/products')}>See the products</Button><Button onClick={() => void nav('/admin/imports')}>Import history</Button><Button onClick={() => { setUp(null); setView(null); setDone(null); }}>Import another file</Button></div></section>}
    </Page>
  );
}
function Choose({ busy, onFile, onPaste }: { busy: boolean; onFile: (f: File) => void; onPaste: (t: string) => void }) {
  const [over, setOver] = useState(false); const [text, setText] = useState(''); const input = useRef<HTMLInputElement>(null);
  return (
    <div className="grid items-start gap-4 lg:grid-cols-2">
      <section className={cx('panel p-6 text-center', over && 'border-accent bg-accent-wash')} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files[0]; if (f) onFile(f); }}>
        <FileSpreadsheet size={34} className="mx-auto text-soft" aria-hidden /><h2 className="mt-2">Upload a spreadsheet</h2><p className="mb-4 text-soft">Excel (.xlsx) or CSV. Drop it here or choose it. The first sheet called Catalog is used if there is one.</p>
        <input ref={input} type="file" aria-label="Spreadsheet file" data-testid="import-file" className="sr-only" accept=".xlsx,.csv,.tsv,.txt" onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = ''; }} /><Button look="main" busy={busy} onClick={() => input.current?.click()}>Choose a file</Button>
        <p className="mt-4 text-soft">Starting from nothing? <button type="button" className="linkish" onClick={() => download('/imports/template?format=xlsx')}>Download the template</button>.</p>
      </section>
      <section className="panel p-6"><h2>Or paste rows from Excel</h2><p className="mb-3 text-soft">Copy the cells with their header row and paste them here.</p><textarea aria-label="Pasted rows" rows={8} className="input code" value={text} onChange={(e) => setText(e.target.value)} placeholder={'product_code\tproduct_name\tsku\toption:size\tprice'} /><Button className="mt-3" busy={busy} disabled={!text.trim()} onClick={() => onPaste(text)}>Use these rows</Button></section>
    </div>
  );
}
function Match({ up, set, onSet, onReread, busy, stage, onCheck, onBack, locations }: { up: ImportUpload; set: Setup; onSet: (s: Setup) => void; onReread: (p: { sheet?: string; headerRow?: number }) => void; busy: boolean; stage: string; onCheck: () => void; onBack: () => void; locations: [string, string][] }) {
  const saved = useGet<Rec<'importMappings'>[]>('/import-mappings', ['importMappings']).data ?? []; const head = up.sample.find((r) => r.n === up.headerRow); const rows = up.sample.filter((r) => up.headerRow === null || r.n > up.headerRow).slice(0, 3); const width = up.columns.length;
  const pick = (i: number, v: string) => onSet({ ...set, mapping: set.mapping.map((m, k) => (k === i ? v : m)) }); const used = set.mapping.filter((m) => m && m !== 'ignore'); const twice = used.filter((m, i) => used.indexOf(m) !== i); const open = set.mapping.flatMap((m, i) => (!m && up.columns[i]?.header ? [up.columns[i]!.header] : [])); const missing = set.idPrefix ? [] : (set.mode === 'UPDATE' || set.mode === 'PRICES' ? ['sku'] : ['product_code', 'sku']).filter((k) => !used.includes(k));
  const apply = (id: string) => { const m = saved.find((x) => x.id === id); if (m) onSet({ ...set, decimal: m.decimal, idPrefix: m.idPrefix, mapping: up.columns.map((c, i) => m.columns[c.header] ?? set.mapping[i] ?? '') }); };
  return (
    <div className="space-y-4">
      <section className="panel space-y-4 p-4">
        <div className="flex flex-wrap items-end gap-3"><p className="mr-auto min-w-0"><span className="block font-semibold break-all">{up.filename}</span><span className="text-soft">{plural(up.dataRows, 'row')} below the header</span></p>
          {up.sheets.length > 1 && <Select label="Sheet" value={up.sheet} onChange={(v) => onReread({ sheet: v })} options={up.sheets.map((s) => [s.name, `${s.name} (${count(s.rows)} rows)`])} />}
          <Field label="Header is in row" className="w-36">{(p) => <input {...p} type="number" min={1} className="input num" defaultValue={up.headerRow ?? ''} key={`${up.sheet}${up.headerRow}`} onBlur={(e) => { const n = Number(e.target.value); if (n > 0 && n !== up.headerRow) onReread({ headerRow: n }); }} />}</Field>
          {saved.length > 0 && <Select label="Saved matching" value="" any="Choose" onChange={apply} options={named(saved)} />}</div>
        {up.headerRow === null && <Notice tone="warn" title="No header row was found">Enter the number of the row that holds the column names.</Notice>}
        <fieldset><legend className="mb-2 font-medium">What should this file do?</legend><div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">{(Object.keys(MODE) as ImportModeT[]).map((m) => <label key={m} className={cx('flex cursor-pointer items-start gap-3 rounded-lg border p-3', set.mode === m ? 'border-accent bg-accent-wash' : 'border-line')}><input type="radio" name="mode" className="mt-1 size-4 accent-accent" checked={set.mode === m} onChange={() => onSet({ ...set, mode: m })} /><span><span className="block font-medium">{MODE[m][0]}</span><span className="text-soft">{MODE[m][1]}</span></span></label>)}</div></fieldset>
      </section>
      {up.headerRow !== null && <section className="panel overflow-hidden"><h2 className="px-4 py-3">Match each column</h2><div className="overflow-x-auto"><table className="grid-table"><thead><tr><th>Column in the file</th><th>First rows</th><th>Goes to</th><th /></tr></thead><tbody>
        {Array.from({ length: width }, (_, i) => { const c = up.columns[i]!; const v = set.mapping[i] ?? ''; const custom = v.startsWith('option:'); if (!c.header && rows.every((r) => !r.cells[i])) return null; return (
          <tr key={i}><td className="font-medium break-words">{c.header || `Column ${i + 1}`}</td><td className="max-w-72 truncate text-soft">{rows.map((r) => r.cells[i]).filter(Boolean).join(', ') || 'Empty'}</td>
            <td><div className="flex gap-2"><select aria-label={`${c.header || `Column ${i + 1}`} goes to`} className="input min-w-44" value={custom ? 'option' : v} aria-invalid={!v || twice.includes(v)} onChange={(e) => pick(i, e.target.value === 'option' ? `option:${(c.header || 'option').toLowerCase().replace(/^option\s*:\s*/, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'option'}` : e.target.value)}><option value="">Choose</option><option value="ignore">Leave out</option><option value="option">An option, such as color</option>{FIELDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>{custom && <input aria-label="Option name" className="input w-40!" value={v.slice(7)} onChange={(e) => pick(i, `option:${e.target.value.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`)} />}</div></td>
            <td>{twice.includes(v) ? <Badge tone="bad">Used twice</Badge> : !v ? <Badge tone="warn">Choose</Badge> : c.match === 'alias' && v === c.field ? <Badge>Suggested</Badge> : null}</td></tr>); })}
      </tbody></table></div>{!head && <p className="p-4 text-soft">Choose the header row above.</p>}</section>}
      <section className="panel grid gap-4 p-4 md:grid-cols-2 xl:grid-cols-4">
        {locations.length > 1 && <Select label="Opening stock goes to" value={set.locationId} onChange={(v) => onSet({ ...set, locationId: v })} options={locations} />}
        <Select label="Numbers are written as" value={set.decimal} onChange={(v) => onSet({ ...set, decimal: v as 'dot' })} options={[['dot', '1,590.00'], ['comma', '1.590,00']]} />
        <Field label="Make missing codes, starting with" hint="Leave empty if every row has a product code and SKU.">{(p) => <input {...p} className="input" maxLength={20} placeholder="For example SUP24" value={set.idPrefix} onChange={(e) => onSet({ ...set, idPrefix: e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, '') })} />}</Field>
        <Field label="Remember this matching as" hint="Optional, for files from the same supplier.">{(p) => <input {...p} className="input" maxLength={80} value={set.saveMappingAs} onChange={(e) => onSet({ ...set, saveMappingAs: e.target.value })} />}</Field>
        {set.allowRerun && <Notice tone="warn" className="md:col-span-2">You chose to import a file that was imported before. Rows that already exist will be errors when adding new items.</Notice>}
      </section>
      {(open.length > 0 || missing.length > 0 || twice.length > 0) && up.headerRow !== null && <Notice tone="warn">{twice.length > 0 && `Two columns go to ${twice.join(', ')}. `}{open.length > 0 && `Choose where these go, or leave them out: ${open.join(', ')}. `}{missing.length > 0 && `No column goes to ${missing.map((m) => FIELDS.find((f) => f[0] === m)![1].toLowerCase()).join(' or ')}. Match one, or let the app make missing codes.`}</Notice>}
      <div className="flex flex-wrap items-center gap-2"><Button look="main" busy={busy} disabled={up.headerRow === null || open.length > 0 || missing.length > 0 || twice.length > 0} onClick={onCheck}>Check the file</Button><Button onClick={onBack}>Choose another file</Button>{stage && <span role="status" className="text-soft">{stage}…</span>}</div>
    </div>
  );
}
const KINDS: [string, string][] = [['ALL', 'All rows'], ['NEW', 'New'], ['UPDATE', 'Changed'], ['UNCHANGED', 'Same'], ['ERROR', 'With errors']];
function Review({ up, view, mode, busy, stage, onBack, onCommit, onRerun }: { up: ImportUpload; view: ImportPreview; mode: ImportModeT; busy: boolean; stage: string; onBack: () => void; onCommit: (ack: boolean) => void; onRerun: () => void }) {
  const c = view.counts; const [kind, setKind] = useState('ALL'); const [page, setPage] = useState(1); const [ip, setIp] = useState(1); const [ack, setAck] = useState(false); const tag = `v=${view.previewId}`;
  const rows = useGet<PageOf<PlanRow>>(`/imports/${up.id}/preview?kind=${kind}&page=${page}&pageSize=25&${tag}`); const issues = useGet<PageOf<Issue>>(c.errors + c.warnings ? `/imports/${up.id}/errors?page=${ip}&pageSize=25&${tag}` : null); const nothing = !c.variantsCreated && !c.variantsUpdated && !c.productsUpdated;
  const was = (a: number | null, b: number | null, k: string, r: PlanRow) => (a === null ? '' : r.kind === 'UPDATE' && r.changes.includes(k) && b !== null && a !== b ? <><s className="text-soft">{money(b)}</s> {money(a)}</> : money(a));
  return (
    <div className="space-y-4">
      {view.prior && <Notice tone="warn" title="This file was imported before" actions={<Button small onClick={onRerun}>Import it again anyway</Button>}>{view.prior.filename}, {dateTime(view.prior.at)}, by {view.prior.actorName}: {plural(view.prior.variantsCreated, 'item')} and {plural(view.prior.openingUnits, 'opening unit')}. Confirming again will add nothing.</Notice>}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7"><Stat label="Rows" value={count(c.rows)} /><Stat label="New products" value={count(c.productsCreated)} /><Stat label="New items" value={count(c.variantsCreated)} /><Stat label="Items changed" value={count(c.variantsUpdated)} /><Stat label="Same as now" value={count(c.unchanged)} /><Stat label="Warnings" value={count(c.warnings)} tone={c.warnings ? 'warn' : undefined} /><Stat label="Errors" value={count(c.errors)} tone={c.errors ? 'bad' : undefined} /></div>
      {mode !== 'PRICES' && c.openingUnits > 0 && <p>Opening stock: <strong>{plural(c.openingUnits, 'unit')}</strong>, <strong>{cash(c.openingValueMinor)}</strong> at cost and <strong>{cash(c.retailValueMinor)}</strong> at the selling price.</p>}
      {(view.newCategories.length > 0 || view.newBrands.length > 0) && <p>{view.newCategories.length > 0 && <>New categories: {view.newCategories.slice(0, 12).join(', ')}{view.newCategories.length > 12 && ` and ${view.newCategories.length - 12} more`}. </>}{view.newBrands.length > 0 && <>New brands: {view.newBrands.slice(0, 12).join(', ')}{view.newBrands.length > 12 && ` and ${view.newBrands.length - 12} more`}. </>}Check the spelling, so one category does not become two.</p>}
      {issues.data && issues.data.total > 0 && <section className="panel overflow-hidden"><div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2"><h2>{c.errors ? 'Fix these rows' : 'Read these warnings'}</h2><Button small onClick={() => download(`/imports/${up.id}/corrections`)}>Download the rows to fix</Button></div><Table caption="Problems" rows={issues.data.items.map((x, i) => ({ ...x, k: `${ip}-${i}` }))} id={(x) => x.k} empty="" cols={[{ key: 's', label: '', cell: (x) => <Badge tone={x.severity === 'error' ? 'bad' : 'warn'}>{x.severity === 'error' ? 'Error' : 'Warning'}</Badge> }, { key: 'r', label: 'Row', num: true, cell: (x) => count(x.row) }, { key: 'c', label: 'Column', cell: (x) => x.column }, { key: 'v', label: 'Value', cell: (x) => <span className="code break-all">{x.value}</span> }, { key: 'm', label: 'Problem', cell: (x) => x.message }, { key: 'f', label: 'What to do', cell: (x) => x.fix }]} /><Pager {...issues.data} onPage={setIp} noun="problems" /></section>}
      <section className="panel overflow-hidden"><div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2"><h2>What will change</h2><Segments label="Rows shown" value={kind} onChange={(k) => { setKind(k); setPage(1); }} options={KINDS} /></div>
        <Loaded q={rows}>{(r) => <><Table caption="Rows" rows={r.items} id={(x) => `${x.n}`} empty="No rows of this kind" cols={[{ key: 'n', label: 'Row', num: true, cell: (x) => count(x.n) }, { key: 'k', label: '', cell: (x) => <Badge tone={x.kind === 'ERROR' ? 'bad' : x.kind === 'NEW' ? 'ok' : 'info'}>{KINDS.find((k) => k[0] === x.kind)![1].replace('With errors', 'Error')}</Badge> }, { key: 'p', label: 'Product', cell: (x) => <>{x.productName} <span className="code text-soft">{x.productCode}</span></> }, { key: 's', label: 'SKU', cell: (x) => <span className="code">{x.sku}</span> }, { key: 'o', label: 'Options', cell: (x) => Object.values(x.options).join(' / ') }, { key: 'b', label: 'Barcode', cell: (x) => <span className="code">{x.barcode}</span> }, { key: 'pr', label: 'Price', num: true, cell: (x) => was(x.price, x.priceBefore, 'price', x) }, { key: 'co', label: 'Cost', num: true, cell: (x) => was(x.cost, x.costBefore, 'cost', x) }, { key: 'q', label: 'Opening', num: true, cell: (x) => (x.opening ? count(x.opening) : '') }]} />{r.total > 0 && <Pager {...r} onPage={setPage} />}</>}</Loaded>
      </section>
      <section className="panel sticky bottom-0 flex flex-wrap items-center gap-3 p-4 shadow-lg">
        {c.errors > 0 ? <p className="mr-auto font-medium text-bad">Nothing is imported while there are errors. Fix the file and upload it again, or change the matching.</p> : nothing ? <p className="mr-auto">Every row already matches the catalog. There is nothing to import.</p> : c.warnings > 0 ? <label className="mr-auto flex items-center gap-3"><input type="checkbox" className="check" checked={ack} onChange={(e) => setAck(e.target.checked)} />I have read the {plural(c.warnings, 'warning')}</label> : <p className="mr-auto">Everything is imported together, or nothing is.</p>}
        {stage && <span role="status" className="text-soft">{stage}…</span>}<Button onClick={onBack} disabled={busy}>Change the matching</Button><Button look="main" data-testid="import-commit" busy={busy} disabled={c.errors > 0 || nothing || (c.warnings > 0 && !ack)} onClick={async () => { if (c.variantsUpdated && !(await ask('Import this file?', `${plural(c.variantsCreated, 'item')} will be added and ${plural(c.variantsUpdated, 'item')} changed.`, 'Import'))) return; onCommit(ack); }}>Import {plural(c.variantsCreated + c.variantsUpdated, 'item')}</Button>
      </section>
    </div>
  );
}
