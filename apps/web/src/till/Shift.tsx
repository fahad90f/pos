import { VIA, type OnlineViaT, type ShiftBrief } from '@pos/contracts';
import { useMemo, useState, type ReactNode } from 'react';
import { useApproval } from '../auth/prompts.tsx';
import { api } from '../lib/api.ts';
import { cash, count, dateTime, day, money, timeOnly } from '../lib/format.ts';
import { printNode } from '../lib/print.tsx';
import { useAction, useGet, useOnce } from '../lib/query.ts';
import { useMe, useSession } from '../lib/session.tsx';
import { Field, MoneyInput } from '../ui/fields.tsx';
import { Badge, Button, Dialog, ErrorNote, Loaded, Notice, Segments, ask, toast } from '../ui/kit.tsx';
import { Table } from '../ui/table.tsx';

export type Counted = { denominationMinor: number; count: number }[];
/** Counts a drawer by notes and coins. The total is worked out as you type. */
export function Denominations({ value, onChange }: { value: Record<number, string>; onChange: (v: Record<number, string>) => void }) {
  const list = [...useMe().config.shift.denominations].sort((a, b) => b - a);
  return (
    <div className="grid grid-cols-1 gap-x-6 sm:grid-cols-2">
      {list.map((d) => <label key={d} className="flex items-center gap-3 border-b border-[#e8edeb] py-1.5"><span className="w-20 num font-medium">{money(d)}</span><span aria-hidden className="text-soft">×</span><input className="input num w-20!" inputMode="numeric" aria-label={`How many ${money(d)}`} value={value[d] ?? ''} onChange={(e) => onChange({ ...value, [d]: e.target.value.replace(/\D/g, '').slice(0, 5) })} onFocus={(e) => e.target.select()} /><span className="num flex-1 text-soft">{value[d] ? money(d * Number(value[d])) : ''}</span></label>)}
    </div>
  );
}
export const linesOf = (v: Record<number, string>): Counted => Object.entries(v).filter(([, n]) => Number(n) > 0).map(([d, n]) => ({ denominationMinor: Number(d), count: Number(n) }));
export const sumOf = (l: Counted) => l.reduce((a, x) => a + x.denominationMinor * x.count, 0);
function CashEntry({ onChange, label }: { onChange: (minor: number | null, lines: Counted) => void; label: string }) {
  const [mode, setMode] = useState<'count' | 'amount'>('count'); const [notes, setNotes] = useState<Record<number, string>>({}); const [amount, setAmount] = useState<number | null>(null); const lines = useMemo(() => linesOf(notes), [notes]);
  return (
    <div className="space-y-4">
      <Segments label="How to enter cash" value={mode} onChange={(m) => { setMode(m); if (m === 'count') onChange(sumOf(lines), lines); else onChange(amount, []); }} options={[['count', 'Count notes and coins'], ['amount', 'Type the total']]} />
      {mode === 'count' ? <><Denominations value={notes} onChange={(v) => { setNotes(v); const l = linesOf(v); onChange(sumOf(l), l); }} /><div className="flex items-baseline justify-between text-lg"><span>{label}</span><strong className="text-2xl tab-nums">{cash(sumOf(lines))}</strong></div></> : <Field label={label}>{(p) => <MoneyInput {...p} value={amount} onChange={(v) => { setAmount(v); onChange(v, []); }} />}</Field>}
    </div>
  );
}
const Card = ({ title, sub, children }: { title: string; sub?: ReactNode; children: ReactNode }) => <main className="min-h-0 flex-1 overflow-y-auto p-4"><div className="panel mx-auto max-w-2xl p-5 sm:p-6"><h1>{title}</h1>{sub && <p className="mt-1 text-soft">{sub}</p>}<div className="mt-5">{children}</div></div></main>;

/* ---------- Before selling ---------- */
interface Avail { id: string; name: string; code: string; location: string; shift: ShiftBrief | null; inUseBy: string | null }
export function ChooseRegister() {
  const q = useGet<Avail[]>('/registers/available', ['registers', 'sessions', 'shifts']); const { setMe } = useSession(); const act = useAction();
  const pick = async (r: Avail) => { const takeOver = !!r.inUseBy; if (takeOver && !(await ask('Move this register to this device?', `${r.inUseBy} is signed in on ${r.name} in another browser. That browser will stop selling. Its cart stays there.`, 'Use it here'))) return; await act.run(async () => setMe(await api.post('/auth/register', { registerId: r.id, takeOver }))); };
  return (
    <Card title="Choose a register" sub="Sales and cash on this device go to the register you pick.">
      <ErrorNote error={act.error} className="mb-3" />
      <Loaded q={q}>{(l) => l.length ? <ul className="space-y-2">{l.map((r) => <li key={r.id}><button type="button" disabled={act.busy} onClick={() => void pick(r)} className="flex min-h-16 w-full items-center gap-3 rounded-lg border border-line px-4 text-left hover:border-accent"><span className="flex-1"><span className="block text-lg font-semibold">{r.name}</span><span className="text-soft">{r.location}{r.shift ? `, shift ${r.shift.number} run by ${r.shift.operatorName}` : ''}</span></span>{r.inUseBy ? <Badge tone="warn">In use by {r.inUseBy}</Badge> : r.shift ? <Badge tone="ok">Shift open</Badge> : null}</button></li>)}</ul> : <Notice tone="warn">No register is assigned to you. Ask an admin to assign one under Staff.</Notice>}</Loaded>
    </Card>
  );
}
export function OpenShift() {
  const me = useMe(); const { reload } = useSession(); const [amount, setAmount] = useState<number | null>(0); const [lines, setLines] = useState<Counted>([]); const act = useAction(); const once = useOnce();
  const go = async () => { if (!(await ask('Open the shift?', <>Starting cash in {me.register!.name}: <strong className="tab-nums">{cash(amount!)}</strong></>, 'Open shift'))) return; await act.run(async () => { await once((key) => api.post('/shifts/open', { registerId: me.register!.id, openingMinor: amount, denominations: lines }, { key })); await reload(); }); };
  return <Card title="Open a shift" sub={`${me.register!.name} at ${me.register!.locationName}. Count the cash already in the drawer.`}><CashEntry label="Opening cash" onChange={(m, l) => { setAmount(m); setLines(l); }} /><ErrorNote error={act.error} className="mt-4" /><Button look="main" className="mt-5 min-h-14 w-full text-lg" busy={act.busy} disabled={amount === null} onClick={() => void go()}>Open shift</Button></Card>;
}
export function Handover() {
  const me = useMe(); const s = me.shift!; const { reload, setMe } = useSession(); const approve = useApproval(); const act = useAction();
  const go = () => act.run(async () => { const ids: string[] = []; if (me.user.role !== 'ADMIN') { const id = await approve({ action: 'HANDOVER', subject: s.id, what: `${me.user.name} takes over shift ${s.number} from ${s.operatorName}. The cash in the drawer becomes their responsibility.` }); if (!id) return; ids.push(id); } await api.post(`/shifts/${s.id}/handover`, { approvalIds: ids }); await reload(); });
  return <Card title={`${s.operatorName} is running this drawer`} sub={`Shift ${s.number}, open since ${dateTime(s.openedAt)}.`}><p>Taking over moves the open shift and its cash to you. {me.user.role === 'ADMIN' ? 'It is recorded in the audit log.' : 'An admin has to approve it.'}</p><ErrorNote error={act.error} className="mt-3" /><div className="mt-5 flex flex-wrap gap-2"><Button look="main" busy={act.busy} onClick={() => void go()}>Take over</Button><Button onClick={() => act.run(async () => setMe(await api.post('/auth/register', { registerId: null })))}>Choose another register</Button></div></Card>;
}

/* ---------- During and at the end of a shift ---------- */
export interface ShiftReport { shift: ShiftBrief & { closedAt: string | null; closedByName: string | null; countedMinor: number | null; countLines: Counted; varianceMinor: number | null; note: string; businessDate: string }; blind: boolean; expectedMinor: number | null; varianceLimitMinor: number; by: Record<string, { count: number; amountMinor: number | null }>; /** Never in the drawer. */ online: { via: OnlineViaT; count: number; amountMinor: number }[]; entries: { id: string; at: string; type: string; amountMinor: number; docNo: string; reason: string; actorName: string }[] }
const NAMES: [string, string][] = [['OPENING', 'Opening cash'], ['SALE', 'Sales'], ['EXCHANGE', 'Exchange differences'], ['REFUND', 'Returns'], ['COLLECTION', 'Khata payments'], ['PAID_IN', 'Paid in'], ['PAID_OUT', 'Paid out'], ['DROP', 'Dropped to the safe'], ['EXPENSE', 'Expenses']];
const nameOf = (t: string) => NAMES.find((n) => n[0] === t)?.[1] ?? t;
const overShort = (v: number) => (v === 0 ? 'Exact' : v > 0 ? `Over by ${cash(v)}` : `Short by ${cash(-v)}`);

export function ShiftSheet({ r }: { r: ShiftReport }) {
  const s = r.shift;
  return (
    <div className="space-y-5">
      <dl className="grid grid-cols-2 gap-x-6 gap-y-2 sm:grid-cols-4">{[['Register', s.registerName], ['Run by', s.operatorName], ['Opened', dateTime(s.openedAt)], ['Closed', s.closedAt ? `${dateTime(s.closedAt)} by ${s.closedByName}` : 'Still open']].map(([k, v]) => <div key={k}><dt className="text-soft">{k}</dt><dd className="font-medium">{v}</dd></div>)}</dl>
      <table className="grid-table"><thead><tr><th>Drawer</th><th className="num">Entries</th><th className="num">Amount</th></tr></thead><tbody>{NAMES.filter(([k]) => r.by[k]?.count).map(([k, l]) => <tr key={k}><td>{l}</td><td className="num">{count(r.by[k]!.count)}</td><td className="num">{r.by[k]!.amountMinor === null ? 'After the count' : money(r.by[k]!.amountMinor)}</td></tr>)}</tbody>
        {!r.blind && <tfoot><tr><td>Expected cash</td><td /><td className="num">{money(r.expectedMinor)}</td></tr>{s.countedMinor !== null && <><tr><td>Counted cash</td><td /><td className="num">{money(s.countedMinor)}</td></tr><tr><td>Difference</td><td /><td className={`num ${s.varianceMinor ? 'text-bad' : ''}`}>{overShort(s.varianceMinor!)}</td></tr></>}</tfoot>}</table>
      {r.online.length > 0 && <table className="grid-table" data-testid="shift-online"><thead><tr><th className="whitespace-normal">Online, not in the drawer</th><th className="num">Entries</th><th className="num">Amount</th></tr></thead><tbody>{r.online.map((o) => <tr key={o.via}><td>{VIA[o.via]}</td><td className="num">{count(o.count)}</td><td className="num">{money(o.amountMinor)}</td></tr>)}</tbody></table>}
      {s.note && <p>Note: {s.note}</p>}
    </div>
  );
}
export const printShift = (r: ShiftReport) => printNode(<div className="paper paper-A4"><h1>Shift {r.shift.number}, {day(r.shift.businessDate)}</h1><div className="mt-4"><ShiftSheet r={r} /></div></div>);
export function ShiftPage() {
  const me = useMe(); const s = me.shift!; const q = useGet<ShiftReport>(`/shifts/${s.id}/report`, ['shifts', 'drawer', 'sales', 'returns', 'receivables']); const [move, setMove] = useState<'PAID_IN' | 'PAID_OUT' | 'DROP' | null>(null); const [closing, setClosing] = useState(false);
  if (closing || s.status === 'COUNTING') return <CloseShift onCancel={() => setClosing(false)} />;
  return (
    <main className="min-h-0 flex-1 overflow-y-auto p-4"><div className="mx-auto max-w-4xl space-y-4">
      <div className="flex flex-wrap items-center gap-2"><h1 className="mr-auto">Shift {s.number}</h1><Button onClick={() => setMove('PAID_IN')}>Paid in</Button><Button onClick={() => setMove('PAID_OUT')}>Paid out</Button><Button onClick={() => setMove('DROP')}>Drop to safe</Button><Button look="main" onClick={() => setClosing(true)}>Close shift</Button></div>
      <Loaded q={q}>{(r) => <div className="space-y-4"><section className="panel p-5"><ShiftSheet r={r} />{r.blind && <p className="mt-3 text-soft">Expected cash appears after you count the drawer.</p>}<div className="mt-4"><Button small onClick={() => void printShift(r)}>Print shift report</Button></div></section>
        <section className="panel overflow-hidden"><h2 className="px-4 py-3">Drawer entries</h2><Table caption="Drawer entries" rows={r.entries} id={(e) => e.id} empty="No entries yet" cols={[{ key: 'at', label: 'Time', cell: (e) => timeOnly(e.at) }, { key: 'type', label: 'Type', cell: (e) => nameOf(e.type) }, { key: 'doc', label: 'Record', cell: (e) => <span className="code">{e.docNo}</span> }, { key: 'why', label: 'Reason', cell: (e) => e.reason }, { key: 'amt', label: 'Amount', num: true, cell: (e) => money(e.amountMinor) }]} /></section></div>}</Loaded>
      {move && <MoveDialog type={move} shiftId={s.id} onClose={() => setMove(null)} />}
    </div></main>
  );
}
function MoveDialog({ type, shiftId, onClose }: { type: 'PAID_IN' | 'PAID_OUT' | 'DROP'; shiftId: string; onClose: () => void }) {
  const [amount, setAmount] = useState<number | null>(null); const [reason, setReason] = useState(type === 'DROP' ? 'Safe drop' : ''); const act = useAction(); const once = useOnce();
  return <Dialog title={nameOf(type)} onClose={onClose}><form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void act.run(async () => { await once((key) => api.post(`/shifts/${shiftId}/movements`, { type, amountMinor: amount, reason }, { key })); toast('Recorded in the drawer.'); onClose(); }); }}><Field label="Amount">{(p) => <MoneyInput {...p} data-autofocus value={amount} onChange={setAmount} />}</Field><Field label="Reason">{(p) => <input {...p} className="input" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field><ErrorNote error={act.error} /><Button type="submit" look="main" busy={act.busy} disabled={!amount || reason.trim().length < 3}>Record</Button></form></Dialog>;
}
interface CountResult { expectedMinor: number; countedMinor: number; varianceMinor: number; needsApproval: boolean; subject: string }
function CloseShift({ onCancel }: { onCancel: () => void }) {
  const me = useMe(); const s = me.shift!; const { reload } = useSession(); const approve = useApproval(); const act = useAction(); const once = useOnce(); const [amount, setAmount] = useState<number | null>(0); const [lines, setLines] = useState<Counted>([]); const [note, setNote] = useState(''); const [res, setRes] = useState<CountResult | null>(null); const [again, setAgain] = useState(false);
  // A count that was already submitted (for example before a reload) is shown again rather than lost.
  const saved = useGet<ShiftReport>(s.status === 'COUNTING' && !res ? `/shifts/${s.id}/report` : null, ['shifts']); const d = saved.data;
  const shown: CountResult | null = again ? null : res ?? (d && d.shift.countedMinor !== null && d.expectedMinor !== null ? { expectedMinor: d.expectedMinor, countedMinor: d.shift.countedMinor, varianceMinor: d.shift.varianceMinor!, needsApproval: me.user.role !== 'ADMIN' && Math.abs(d.shift.varianceMinor!) > d.varianceLimitMinor, subject: `${s.id}:${d.shift.countedMinor}` } : null);
  const big = shown && Math.abs(shown.varianceMinor) > me.config.shift.varianceApprovalMinor;
  const count_ = () => act.run(async () => { setRes(await api.post<CountResult>(`/shifts/${s.id}/count`, { denominations: lines, countedMinor: amount })); setAgain(false); await reload(); });
  const close = () => act.run(async () => { const ids: string[] = []; if (shown!.needsApproval) { const id = await approve({ action: 'SHIFT_VARIANCE', subject: shown!.subject, what: `Shift ${s.number}: ${overShort(shown!.varianceMinor)}`, reason: note }); if (!id) return; ids.push(id); } await once((key) => api.post(`/shifts/${s.id}/close`, { note: note.trim(), approvalIds: ids }, { key })); toast(`Shift ${s.number} is closed.`, 'ok', { label: 'Print report', run: () => void api.get<ShiftReport>(`/shifts/${s.id}/report`).then(printShift) }); await reload(); });
  const back = () => act.run(async () => { if (s.status === 'COUNTING') { await api.post(`/shifts/${s.id}/resume`); await reload(); } onCancel(); });
  if (!shown) return <Card title="Count the drawer" sub="Count first. The expected amount appears afterwards."><CashEntry label="Counted cash" onChange={(m, l) => { setAmount(m); setLines(l); }} /><ErrorNote error={act.error} className="mt-4" /><div className="mt-5 flex flex-wrap gap-2"><Button look="main" busy={act.busy} disabled={amount === null} onClick={() => void count_()}>Submit count</Button><Button disabled={act.busy} onClick={() => void back()}>Keep selling</Button></div></Card>;
  return (
    <Card title="Close the shift" sub={`Shift ${s.number}, ${s.registerName}`}>
      <dl className="divide-y divide-[#e8edeb] text-lg">{([['Expected cash', cash(shown.expectedMinor)], ['Counted cash', cash(shown.countedMinor)]] as const).map(([k, v]) => <div key={k} className="flex justify-between py-2"><dt>{k}</dt><dd className="font-semibold tab-nums">{v}</dd></div>)}<div className="flex justify-between py-2"><dt>Difference</dt><dd data-testid="variance" className={`font-semibold tab-nums ${shown.varianceMinor ? 'text-bad' : 'text-ok'}`}>{overShort(shown.varianceMinor)}</dd></div></dl>
      <div className="mt-4 space-y-4"><Field label={big ? 'What explains the difference?' : 'Note (optional)'}>{(p) => <input {...p} className="input" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />}</Field>{shown.needsApproval && <Notice tone="warn">A difference above {cash(me.config.shift.varianceApprovalMinor)} needs an admin.</Notice>}<ErrorNote error={act.error} /><div className="flex flex-wrap gap-2"><Button look="main" busy={act.busy} disabled={!!big && !note.trim()} onClick={() => void close()}>Close shift</Button><Button disabled={act.busy} onClick={() => setAgain(true)}>Count again</Button><Button look="quiet" disabled={act.busy} onClick={() => void back()}>Keep selling</Button></div></div>
    </Card>
  );
}
