import type { KhataLine, Page as PageOf, Permission, Rec, SaleRow } from '@pos/contracts';
import { z } from 'zod';
import { Printer } from 'lucide-react';
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { api, qs } from '../lib/api.ts';
import { cash, count, dateTime, day, money, plural } from '../lib/format.ts';
import { printNode } from '../lib/print.tsx';
import { useAction, useGet } from '../lib/query.ts';
import { useMe } from '../lib/session.tsx';
import { Amount, Field, Form, Pick, Text, Tick, Ticks } from '../ui/fields.tsx';
import { KhataBook, owesText, useKhata } from '../ui/khata.tsx';
import { Badge, Button, Dialog, ErrorNote, Loaded, Notice, ask, toast } from '../ui/kit.tsx';
import { Pager, Table } from '../ui/table.tsx';
import { Page, SearchBox, Stat, useFilters, useLookups } from './common.tsx';
import { GoodsDialog } from './khata-goods.tsx';

/* ---------- Customers ---------- */
type Customer = Rec<'customers'> & { totalMinor: number; visits: number; last: string | null; balanceMinor: number };
const CustomerForm = z.object({ name: z.string().trim().min(1, 'Enter a name.').max(120), phone: z.string().max(40), email: z.union([z.literal(''), z.email('Enter a valid email.')]), address: z.string().max(300), notes: z.string().max(500), priceListId: z.string(), marketingConsent: z.boolean(), creditLimitMinor: z.number().nullable() });
const EMPTY = { name: '', phone: '', email: '', address: '', notes: '', priceListId: '', marketingConsent: false, creditLimitMinor: null };
export function CustomerDialog({ c, onClose, onSaved }: { c: Customer | null; onClose: () => void; onSaved: (id: string) => void }) {
  const { priceLists: lists, credit } = useMe().config;
  return (
    <Dialog title={c ? 'Edit customer' : 'Add a customer'} onClose={onClose}>
      <Form schema={CustomerForm} submit={c ? 'Save changes' : 'Add customer'} onCancel={onClose} defaults={c ? { name: c.name, phone: c.phone, email: c.email, address: c.address, notes: c.notes, priceListId: c.priceListId ?? '', marketingConsent: c.marketingConsent, creditLimitMinor: c.creditLimitMinor ?? null } : EMPTY}
        onSubmit={async (v) => { const body = { ...v, priceListId: v.priceListId || null }; const r = c ? await api.patch<{ id: string }>(`/customers/${c.id}`, body) : await api.post<{ id: string }>('/customers', body); toast(c ? 'Customer saved.' : 'Customer added.'); onSaved(r.id); }}>
        <Text name="name" label="Name" data-autofocus /><div className="grid gap-4 sm:grid-cols-2"><Text name="phone" label="Phone" type="tel" /><Text name="email" label="Email" type="email" /></div><Text name="address" label="Address" /><Text name="notes" label="Notes" area hint="Staff at the till do not see notes." />
        <Pick name="priceListId" label="Price list" options={[['', 'Standard prices'], ...lists.map((l) => [l.id, l.name] as [string, string])]} />{credit.enabled && <Amount name="creditLimitMinor" label="Khata limit" hint={`The most this customer may owe. Empty means the usual limit, ${cash(credit.limitMinor)}.`} />}<Tick name="marketingConsent" label="Agreed to be contacted about offers" />
      </Form>
    </Dialog>
  );
}
export function Customers() {
  const f = useFilters(); const nav = useNavigate(); const [add, setAdd] = useState(false); const q = useGet<PageOf<Customer>>(`/customers${qs({ q: f.get('q'), page: f.page, pageSize: 50 })}`, ['customers', 'sales', 'returns', 'receivables']); const khata = useMe().config.credit.enabled;
  return (
    <Page title="Customers" sub="Sales do not need a customer. Add one to keep their history or give them another price list." actions={<Button look="main" onClick={() => setAdd(true)}>Add a customer</Button>}>
      <div className="flex max-w-xl"><SearchBox value={f.get('q')} onChange={(v) => f.set({ q: v })} placeholder="Name, phone or email" /></div>
      <section className="panel overflow-hidden"><Loaded q={q}>{(r) => <><Table caption="Customers" rows={r.items} id={(c) => c.id} onOpen={(c) => void nav(`/admin/customers/${c.id}`)} empty={f.get('q') ? 'No customer matches' : 'No customers yet'} cols={[{ key: 'n', label: 'Name', cell: (c) => c.name }, { key: 'p', label: 'Phone', cell: (c) => c.phone }, { key: 'e', label: 'Email', cell: (c) => c.email }, { key: 'v', label: 'Visits', num: true, cell: (c) => count(c.visits) }, { key: 'l', label: 'Last visit', cell: (c) => (c.last ? dateTime(c.last) : '') }, { key: 't', label: 'Spent, less returns', num: true, cell: (c) => money(c.totalMinor) }, ...(khata ? [{ key: 'k', label: 'On khata', num: true, cell: (c: Customer) => (c.balanceMinor ? money(c.balanceMinor) : '') }] : [])]} />{r.total > 0 && <Pager {...r} onPage={(p) => f.set({ page: p })} noun="customers" />}</>}</Loaded></section>
      {add && <CustomerDialog c={null} onClose={() => setAdd(false)} onSaved={(id) => void nav(`/admin/customers/${id}`)} />}
    </Page>
  );
}
export function CustomerPage() {
  const { id } = useParams(); const nav = useNavigate(); const me = useMe(); const q = useGet<Customer & { sales: SaleRow[] }>(`/customers/${id}`, ['customers', 'sales', 'returns', 'receivables'], { keep: false }); const { q: khata, show } = useKhata(id!); const [goods, setGoods] = useState<true | KhataLine | null>(null); const book = khata.data && (me.config.credit.enabled || khata.data.khatas.some((k) => k.entries)) ? khata.data : null; const [edit, setEdit] = useState(false); const [merge, setMerge] = useState(false); const act = useAction();
  const erase = async () => { if (!(await ask('Remove this person’s details?', 'Name, phone, email, address and notes are erased for good. Their receipts stay in the records without a name.', 'Remove details', true))) return; await act.run(async () => { await api.post(`/customers/${id}/anonymize`); toast('Personal details removed.'); await nav('/admin/customers'); }); };
  const statement = (c: Customer & { sales: SaleRow[] }) => void printNode(<div className="paper paper-A4"><h1>{me.config.store.name}</h1><p>Purchases of {c.name}, printed {day(new Date().toISOString())}</p><table className="mt-4 w-full"><thead><tr><th className="text-left">Receipt</th><th className="text-left">Date</th><th className="text-right">Total</th><th className="text-right">Returned</th></tr></thead><tbody>{c.sales.map((s) => <tr key={s.id}><td>{s.number}</td><td>{dateTime(s.at)}</td><td className="text-right">{money(s.totalMinor)}</td><td className="text-right">{s.returnedMinor ? money(s.returnedMinor) : ''}</td></tr>)}</tbody></table><p className="mt-4 text-right font-semibold">Total less returns {cash(c.totalMinor)}</p></div>);
  return (
    <Loaded q={q}>{(c) => (
      <Page title={c.name} sub={[c.phone, c.email, c.address].filter(Boolean).join(', ')} back={['/admin/customers', 'All customers']} actions={<><Button icon={<Printer size={18} aria-hidden />} onClick={() => statement(c)}>Print purchases</Button><Button onClick={() => setMerge(true)}>Merge a duplicate</Button><Button look="main" onClick={() => setEdit(true)}>Edit</Button></>} narrow>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3"><Stat label="Spent, less returns" value={cash(c.totalMinor)} /><Stat label="Visits" value={count(c.visits)} /><Stat label="Price list" value={me.config.priceLists.find((l) => l.id === c.priceListId)?.name ?? 'Standard'} /></div>
        {c.notes && <Notice>{c.notes}</Notice>}
        {book && <section aria-label="Khata" className="space-y-3"><h2>Khata</h2><KhataBook v={book} receipts="/admin/sales" onShow={show} onGoods={() => setGoods(true)} onEditGoods={setGoods} /></section>}{goods && book && <GoodsDialog customer={book.customer} edit={goods === true ? undefined : goods} onClose={() => setGoods(null)} />}
        <section className="panel overflow-hidden"><h2 className="px-4 py-3">Receipts</h2><Table caption="Receipts" rows={c.sales} id={(s) => s.id} onOpen={(s) => void nav(`/admin/sales/${s.id}`)} empty="No purchases yet" cols={[{ key: 'n', label: 'Receipt', cell: (s) => <span className="code">{s.number}</span> }, { key: 'a', label: 'Time', cell: (s) => dateTime(s.at) }, { key: 'x', label: 'Returned', num: true, cell: (s) => (s.returnedMinor ? money(s.returnedMinor) : '') }, { key: 't', label: 'Total', num: true, cell: (s) => money(s.totalMinor) }]} /></section>
        <ErrorNote error={act.error} />
        <section className="panel flex flex-wrap items-center justify-between gap-3 p-4"><div><h2>Remove personal details</h2><p className="text-soft">For a customer who asks to be forgotten. Receipts and totals do not change.</p></div><Button look="bad" busy={act.busy} onClick={() => void erase()}>Remove details</Button></section>
        {edit && <CustomerDialog c={c} onClose={() => setEdit(false)} onSaved={() => { setEdit(false); void q.refetch(); }} />}
        {merge && <MergeDialog into={c} onClose={() => setMerge(false)} onDone={() => { setMerge(false); void q.refetch(); }} />}
      </Page>)}</Loaded>
  );
}
function MergeDialog({ into, onClose, onDone }: { into: Customer; onClose: () => void; onDone: () => void }) {
  const [term, setTerm] = useState(into.phone || into.name.split(' ')[0]!); const q = useGet<PageOf<Customer>>(`/customers${qs({ q: term, pageSize: 20 })}`); const act = useAction();
  const go = async (c: Customer) => { if (!(await ask('Merge these two customers?', <>{plural(c.visits, 'receipt')} of <strong>{c.name}</strong> will move to <strong>{into.name}</strong>, and {c.name} will be closed.{c.balanceMinor ? ` ${c.name} ${owesText(c.balanceMinor)}; that moves too.` : ''} This cannot be undone.</>, 'Merge customers', true))) return; await act.run(async () => { await api.post(`/customers/${into.id}/merge`, { fromId: c.id }); toast('Customers merged.'); onDone(); }); };
  return <Dialog title={`Merge a duplicate into ${into.name}`} onClose={onClose} wide><div className="space-y-3"><SearchBox value={term} onChange={setTerm} label="Find the duplicate" /><ErrorNote error={act.error} /><Loaded q={q}>{(r) => <Table caption="Possible duplicates" rows={r.items.filter((c) => c.id !== into.id)} id={(c) => c.id} empty="No other customer matches" cols={[{ key: 'n', label: 'Name', cell: (c) => c.name }, { key: 'p', label: 'Phone', cell: (c) => c.phone }, { key: 'v', label: 'Visits', num: true, cell: (c) => count(c.visits) }, { key: 'x', label: '', cell: (c) => <Button small busy={act.busy} onClick={() => void go(c)}>Merge</Button> }]} />}</Loaded></div></Dialog>;
}

/* ---------- Staff ---------- */
interface Staff { id: string; username: string; name: string; role: 'CASHIER' | 'ADMIN'; active: boolean; registerIds: string[]; locationIds: string[]; mfa: boolean; hasPin: boolean; createdAt: string; sessions: number }
const base = { username: z.string().trim().min(3, 'Use at least 3 characters.').max(60).regex(/^[\w.@-]+$/, 'Use letters, digits, dots and dashes.'), name: z.string().trim().min(1, 'Enter a name.').max(80), role: z.enum(['CASHIER', 'ADMIN']), registerIds: z.array(z.string()), locationIds: z.array(z.string()), active: z.boolean() };
const NewStaff = z.object({ ...base, password: z.string().min(10, 'Use at least 10 characters.') }); const OldStaff = z.object({ ...base, password: z.string() });
const WORDS: Partial<Record<Permission, string>> = { sell: 'Sell', hold: 'Hold and resume carts', 'receipt.reprint': 'Reprint receipts', 'price.view': 'See prices', 'stock.view': 'See stock', 'promotion.apply': 'Apply offers', 'shift.own': 'Run their own shift', 'cost.view': 'See cost and profit', 'customer.basic': 'Find and add customers', 'customer.manage': 'Manage customers', 'customer.export': 'Export customers', 'price.override': 'Change a price at the till', 'discount.override': 'Go above the discount limit', 'return.post': 'Take returns', approve: 'Approve for a cashier', 'catalog.edit': 'Edit products and prices', import: 'Import spreadsheets', 'stock.adjust': 'Adjust and count stock', purchasing: 'Order and receive goods', 'shift.any': 'Close any shift', expenses: 'Record expenses', reports: 'See reports', export: 'Export data', staff: 'Manage staff', settings: 'Change settings', audit: 'Read the audit log', backup: 'Back up and restore', 'location.any': 'See every location', 'credit.use': 'Sell on khata and take khata payments', 'credit.manage': 'Manage khata and go above limits' };
export function StaffPage() {
  const q = useGet<{ users: Staff[]; permissions: Record<'CASHIER' | 'ADMIN', Permission[]> }>('/users', ['users', 'sessions']); const [edit, setEdit] = useState<Staff | 'new' | 'till' | null>(null); const [reset, setReset] = useState<Staff | null>(null); const lk = useLookups(); const name = (id: string) => lk?.registers.find((r) => r.id === id)?.name ?? id;
  return (
    <Page title="Staff" sub="Each person has their own account, so every action carries their name." actions={<><Button onClick={() => setEdit('new')}>Add a person</Button><Button look="main" onClick={() => setEdit('till')}>Add a till login</Button></>}>
      <Loaded q={q}>{(d) => <div className="space-y-4">
        <section className="panel overflow-hidden"><Table caption="Staff" rows={d.users} id={(u) => u.id} onOpen={setEdit} empty="No staff" cols={[{ key: 'n', label: 'Name', cell: (u) => u.name }, { key: 'u', label: 'Username', cell: (u) => u.username }, { key: 'r', label: 'Role', cell: (u) => (u.role === 'ADMIN' ? 'Admin' : 'Cashier') }, { key: 'g', label: 'Registers', cell: (u) => u.registerIds.map(name).join(', ') || 'None' }, { key: 's', label: 'Sign-in', cell: (u) => <span className="flex flex-wrap gap-1.5">{!u.active && <Badge tone="warn">Disabled</Badge>}{u.mfa && <Badge tone="ok">Two-step</Badge>}{u.hasPin && <Badge>PIN</Badge>}{u.sessions > 0 && <Badge>{plural(u.sessions, 'session')}</Badge>}</span> }, { key: 'x', label: '', cell: (u) => <Button small onClick={() => setReset(u)}>Password and sessions</Button> }]} /></section>
        <section className="panel overflow-x-auto"><h2 className="px-4 py-3">What each role can do</h2><table className="grid-table"><thead><tr><th>Action</th><th>Cashier</th><th>Admin</th></tr></thead><tbody>{d.permissions.ADMIN.map((p) => <tr key={p}><td>{WORDS[p] ?? p}</td><td>{d.permissions.CASHIER.includes(p) ? 'Yes' : ['price.override', 'discount.override', 'return.post'].includes(p) ? 'With an admin’s approval' : 'No'}</td><td>Yes</td></tr>)}</tbody></table></section>
      </div>}</Loaded>
      {edit && <StaffDialog u={typeof edit === 'string' ? null : edit} till={edit === 'till'} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); void q.refetch(); }} />}
      {reset && <ResetDialog u={reset} onClose={() => setReset(null)} onSaved={() => { setReset(null); void q.refetch(); }} />}
    </Page>
  );
}
/** With `till` it asks only what a login for selling needs: the role is fixed, and it works on every register. */
function StaffDialog({ u, till, onClose, onSaved }: { u: Staff | null; till: boolean; onClose: () => void; onSaved: () => void }) {
  const lk = useLookups(); const me = useMe(); if (!lk) return null; const regs = lk.registers.filter((r) => r.active);
  return (
    <Dialog title={u ? `Edit ${u.name}` : till ? 'Add a till login' : 'Add a person'} onClose={onClose}>
      {till && <Notice className="mb-4" title="This login opens the till and nothing else">It can sell, hold carts, reprint receipts, use khata and run its own shift. It cannot open the back office, or see costs, profit, reports, staff and settings.{me.linked && ' It works on this PC at once, and on the website after the next exchange.'}</Notice>}
      <Form schema={u ? OldStaff : NewStaff} submit={u ? 'Save changes' : till ? 'Create till login' : 'Add person'} onCancel={onClose} defaults={u ? { username: u.username, name: u.name, role: u.role, registerIds: u.registerIds, locationIds: u.locationIds, active: u.active, password: '' } : { username: '', name: '', role: 'CASHIER' as const, registerIds: (till ? regs : regs.slice(0, 1)).map((r) => r.id), locationIds: lk.locations.filter((l) => l.active).slice(0, 1).map((l) => l.id), active: true, password: '' }}
        onSubmit={async ({ password, ...v }) => { if (u?.active && !v.active && !(await ask(`Disable ${u.name}?`, 'They are signed out at once and cannot sign in again until you enable the account. Their history stays.', 'Disable account', true))) return; if (u) await api.patch(`/users/${u.id}`, v); else await api.post('/users', { ...v, password }); toast(u ? 'Account saved.' : till ? `Till login created. Sign in with the username ${v.username}.` : 'Account created.'); onSaved(); }}>
        {(f) => <><div className="grid gap-4 sm:grid-cols-2"><Text name="name" label="Name" data-autofocus /><Text name="username" label="Username" autoCapitalize="none" autoComplete="off" /></div>
          {!u && <Text name="password" label="First password" type="password" autoComplete="new-password" hint="At least 10 characters. Ask them to change it after signing in." />}
          {!till && <Pick name="role" label="Role" options={[['CASHIER', 'Cashier'], ['ADMIN', 'Admin']]} />}{(!till || regs.length > 1) && <Ticks name="registerIds" label="Registers they can use" options={regs} />}{f.watch('role') === 'CASHIER' && lk.locations.length > 1 && <Ticks name="locationIds" label="Locations they can see" options={lk.locations.filter((l) => l.active)} />}
          {u && <Tick name="active" label="Account is enabled" hint="Turn off when someone leaves. Accounts are never deleted, so old receipts keep their name." />}</>}
      </Form>
    </Dialog>
  );
}
function ResetDialog({ u, onClose, onSaved }: { u: Staff; onClose: () => void; onSaved: () => void }) {
  const act = useAction(); const [pw, setPw] = useState(''); const [mfa, setMfa] = useState(false);
  return (
    <Dialog title={`Password and sessions of ${u.name}`} onClose={onClose}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void act.run(async () => { await api.post(`/users/${u.id}/password`, { password: pw, clearMfa: mfa }); toast('Password changed. Their other sessions have ended.'); onSaved(); }); }}>
        <Field label="New password" hint="At least 10 characters. This also clears their PIN and signs them out.">{(p) => <input {...p} type="password" className="input" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} />}</Field>
        {u.mfa && <label className="flex items-center gap-3"><input type="checkbox" className="check" checked={mfa} onChange={(e) => setMfa(e.target.checked)} />Also turn off two-step sign-in, for a lost phone</label>}
        <ErrorNote error={act.error} /><Button type="submit" look="main" busy={act.busy} disabled={pw.length < 10}>Set new password</Button>
      </form>
      <div className="mt-5 flex items-center justify-between gap-3 border-t border-line pt-4"><span>{u.sessions ? `Signed in on ${plural(u.sessions, 'device')}.` : 'Not signed in anywhere.'}</span><Button disabled={!u.sessions} busy={act.busy} onClick={() => act.run(async () => { await api.post(`/users/${u.id}/sign-out`); toast(`${u.name} was signed out everywhere.`); onSaved(); })}>Sign out everywhere</Button></div>
    </Dialog>
  );
}
