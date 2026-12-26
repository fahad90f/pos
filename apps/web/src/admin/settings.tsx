import type { SettingsRec, TaxVersionRec } from '@pos/contracts';
import { z } from 'zod';
import { useState, type ReactNode } from 'react';
import { useFormContext } from 'react-hook-form';
import { api } from '../lib/api.ts';
import { cash, day, money, percent, today } from '../lib/format.ts';
import { useAction, useGet } from '../lib/query.ts';
import { useMe, useSession } from '../lib/session.tsx';
import { Amount, Field, Form, Pick, Text, Tick } from '../ui/fields.tsx';
import { Button, ErrorNote, Loaded, Notice, Tabs, ask, toast } from '../ui/kit.tsx';
import { Table } from '../ui/table.tsx';
import { Keep, Page, useFilters, useLookups } from './common.tsx';

type All = SettingsRec & { activeTax: TaxVersionRec | null; posted: boolean; today: string };
const TABS: [string, string][] = [['store', 'Store'], ['tax', 'Tax'], ['receipt', 'Receipts'], ['selling', 'Selling'], ['khata', 'Khata'], ['drawer', 'Drawer'], ['scanner', 'Scanner'], ['catalog', 'Catalog'], ['security', 'Security'], ['backups', 'Backups']];
const int = (min: number, max: number) => z.number({ error: 'Enter a number.' }).int().min(min).max(max);

export function SettingsPage() {
  const f = useFilters(); const tab = f.get('tab', 'store'); const q = useGet<All>('/settings', ['settings']); const { reload } = useSession();
  const save = async (s: All, patch: object, saved: () => void) => { await api.patch('/settings', { ...patch, expectedVersion: s.version }); saved(); await Promise.all([q.refetch(), reload()]); toast('Settings saved.'); };
  return (
    <Page title="Settings" narrow>
      <Tabs label="Settings" tabs={TABS} value={tab} onChange={(t) => f.set({ tab: t })} />
      <Loaded q={q}>{(now) => <Keep key={tab} value={now}>{(s, saved) => <div className="panel p-5">{tab === 'tax' ? <Tax s={s} onSaved={async () => { saved(); await Promise.all([q.refetch(), reload()]); }} /> : <Section tab={tab} s={s} save={(p) => save(s, p, saved)} />}</div>}</Keep>}</Loaded>
    </Page>
  );
}
const Two = ({ children }: { children: ReactNode }) => <div className="grid gap-4 sm:grid-cols-2">{children}</div>;
const lines = (v: string) => v.split('\n').map((x) => x.trim()).filter(Boolean);

function Section({ tab, s, save }: { tab: string; s: All; save: (patch: object) => Promise<void> }) {
  const lk = useLookups(); const me = useMe();
  if (tab === 'store') return (
    <Form schema={z.object({ name: z.string().trim().min(1, 'Enter the store name.').max(120), address: z.string().max(300), phone: z.string().max(60), email: z.union([z.literal(''), z.email('Enter a valid email.')]), registration: z.string(), logoMediaId: z.string().nullable(), storeCode: z.string().regex(/^[A-Z0-9]{2,10}$/, 'Use 2 to 10 capital letters or digits.'), currencyCode: z.string().length(3, 'Use a three-letter code such as PKR.'), currencySymbol: z.string().max(8), timeZone: z.string().min(1) })} submit="Save store details"
      defaults={{ name: s.store.name, address: s.store.address, phone: s.store.phone, email: s.store.email, registration: s.store.registrationFields.map((r) => `${r.label}: ${r.value}`).join('\n'), logoMediaId: s.store.logoMediaId, storeCode: s.storeCode, currencyCode: s.currency.code, currencySymbol: s.currency.symbol, timeZone: s.timeZone }}
      onSubmit={async (v) => { const registrationFields = lines(v.registration).map((l) => { const i = l.indexOf(':'); if (i < 1 || !l.slice(i + 1).trim()) throw new Error(`Write "${l}" as a label, a colon and the number, such as "Reg no: 123".`); return { label: l.slice(0, i).trim(), value: l.slice(i + 1).trim() }; }); await save({ store: { ...s.store, name: v.name, address: v.address, phone: v.phone, email: v.email, logoMediaId: v.logoMediaId, registrationFields }, storeCode: v.storeCode, currency: { code: v.currencyCode.toUpperCase(), symbol: v.currencySymbol }, timeZone: v.timeZone }); }}>
      <Notice>Receipts already issued keep the details they were printed with.</Notice>
      <Text name="name" label="Store name" /><Text name="address" label="Address" /><Two><Text name="phone" label="Phone" /><Text name="email" label="Email" /></Two><Logo />
      <Text name="registration" label="Registration details on receipts" area hint="One per line, such as “Reg no: 12345”. They are printed exactly as you type them; the app does not check them." />
      <Two><Text name="storeCode" label="Store code" hint="The start of new receipt numbers." /><Text name="timeZone" label="Time zone" hint="The business day changes at midnight here." /></Two><Two><Text name="currencyCode" label="Currency code" hint={s.posted ? 'Fixed once there are products or sales.' : undefined} disabled={s.posted} /><Text name="currencySymbol" label="Symbol on screen" /></Two>
    </Form>);
  if (tab === 'receipt') return (
    <Form schema={z.object({ width: z.enum(['58', '80', 'A4']), footer: z.string().max(300), showSku: z.boolean(), returnPolicy: z.string().max(500) })} submit="Save receipt settings" defaults={{ ...s.receipt, returnPolicy: s.store.returnPolicy }} onSubmit={({ returnPolicy, ...receipt }) => save({ receipt, store: { ...s.store, returnPolicy } })}>
      <Pick name="width" label="Paper" options={[['80', '80 mm roll'], ['58', '58 mm roll'], ['A4', 'A4 sheet']]} hint="In the print window choose the same paper, no margins and 100% scale." /><Tick name="showSku" label="Print the SKU under each item" /><Text name="footer" label="Closing line" /><Text name="returnPolicy" label="Return policy" area />
    </Form>);
  if (tab === 'selling') return (
    <Form schema={z.object({ cashierMaxBps: int(0, 10000), maxCombinedBps: int(0, 10000), stackManualOnPromotion: z.boolean(), windowDays: int(0, 3650), requireApproval: z.boolean(), priceLists: z.string() })} submit="Save" defaults={{ ...s.discounts, ...s.returns, priceLists: s.priceLists.map((p) => p.name).join('\n') }}
      onSubmit={(v) => { const used = new Set<string>(); const priceLists = lines(v.priceLists).map((name) => { const old = s.priceLists.find((p) => p.name === name); let id = old?.id ?? name.toUpperCase().replace(/[^A-Z0-9]+/g, '_').slice(0, 40); while (used.has(id)) id = `${id}2`; used.add(id); return { id, name }; }); return save({ discounts: { cashierMaxBps: v.cashierMaxBps, maxCombinedBps: v.maxCombinedBps, stackManualOnPromotion: v.stackManualOnPromotion }, returns: { windowDays: v.windowDays, requireApproval: v.requireApproval }, priceLists }); }}>
      <h2>Discounts</h2><Two><Amount name="cashierMaxBps" kind="percent" label="Cashier limit, percent" hint="Above this an admin approves the discount." /><Amount name="maxCombinedBps" kind="percent" label="Highest total discount, percent" hint="Nobody can go above this on one line." /></Two><Tick name="stackManualOnPromotion" label="Allow a manual discount on top of an offer" hint="Off: the customer gets whichever is larger." />
      <h2 className="border-t border-line pt-4">Returns</h2><Amount name="windowDays" kind="qty" label="Days to return" className="max-w-60" /><Tick name="requireApproval" label="An admin approves every return taken by a cashier" hint="Returns after the period always need an admin." />
      <h2 className="border-t border-line pt-4">Extra price lists</h2><Text name="priceLists" label="One name per line" area hint="For example Wholesale. Set the prices on each item or with a bulk change, then give a customer that list. Renaming a list starts a new one." />
    </Form>);
  if (tab === 'khata') return (
    <Form schema={z.object({ enabled: z.boolean(), limitMinor: z.number({ error: 'Enter an amount.' }).min(0), dueDays: int(0, 365) })} submit="Save khata settings" defaults={s.credit ?? { enabled: false, limitMinor: 0, dueDays: 30 }} onSubmit={(credit) => save({ credit })}>
      <p className="text-soft">Khata lets a customer take goods now and pay later. Every rupee owed is kept under their name.</p>
      <Tick name="enabled" label="Sell on khata" hint="Off: no new khata sales. What customers already owe stays, and you can still receive payments under Khata." />
      <Two><Amount name="limitMinor" label="Usual limit for one customer" hint="Above this an admin has to approve. You can give a customer their own limit on their page." /><Amount name="dueDays" kind="qty" label="Days to pay" hint="After this many days a bill counts as late." /></Two>
    </Form>);
  if (tab === 'drawer') return (
    <Form schema={z.object({ varianceApprovalMinor: z.number({ error: 'Enter an amount.' }).min(0), denominations: z.string(), expenseCategories: z.string() })} submit="Save" defaults={{ varianceApprovalMinor: s.shift.varianceApprovalMinor, denominations: s.shift.denominations.map((d) => money(d).replace(/\.00$/, '').replace(/,/g, '')).join('\n'), expenseCategories: s.expenseCategories.join('\n') }}
      onSubmit={(v) => { const scale = 10 ** s.currency.decimals; const denominations = lines(v.denominations).map((x) => { const n = Math.round(Number(x) * scale); if (!Number.isInteger(n) || n <= 0) throw new Error(`"${x}" is not a note or coin value.`); return n; }).sort((a, b) => b - a); return save({ shift: { varianceApprovalMinor: v.varianceApprovalMinor, denominations }, expenseCategories: lines(v.expenseCategories) }); }}>
      <Amount name="varianceApprovalMinor" label="Largest difference a cashier can close with" hint="A bigger shortage or excess needs an admin." className="max-w-80" /><Two><Text name="denominations" label="Notes and coins, one per line" area /><Text name="expenseCategories" label="Expense categories, one per line" area /></Two>
    </Form>);
  if (tab === 'scanner') return (
    <Form schema={z.object({ prefix: z.string().max(10), suffix: z.string().max(10), submitKey: z.enum(['Enter', 'Tab']), beep: z.boolean(), search: z.string().max(20), quantity: z.string().max(20), customer: z.string().max(20), hold: z.string().max(20), complete: z.string().max(20) })} submit="Save" defaults={{ ...s.scanner, ...s.shortcuts }} onSubmit={({ prefix, suffix, submitKey, beep, ...shortcuts }) => save({ scanner: { prefix, suffix, submitKey, beep }, shortcuts })}>
      <h2>Scanner</h2><Two><Pick name="submitKey" label="Key sent after each code" options={[['Enter', 'Enter'], ['Tab', 'Tab']]} /><Tick name="beep" label="Sound on a good or bad scan" /></Two><Two><Text name="prefix" label="Characters before each code" hint="Only if your scanner adds them." /><Text name="suffix" label="Characters after each code" /></Two>
      <h2 className="border-t border-line pt-4">Keys at the till</h2><Two><Text name="search" label="Find an item" /><Text name="quantity" label="Change quantity" /><Text name="customer" label="Choose a customer" /><Text name="hold" label="Hold the cart" /><Text name="complete" label="Pay" /></Two>
    </Form>);
  if (tab === 'catalog') return (
    <Form schema={z.object({ skuPattern: z.string().min(1, 'Enter a pattern.').max(120), generationConfirmAbove: int(1, 1_000_000), largeChangeBps: int(0, 1_000_000), expiryAlertDays: int(0, 3650), blockExpired: z.boolean() })} submit="Save" defaults={s.catalog} onSubmit={(catalog) => save({ catalog })}>
      <Text name="skuPattern" label="Pattern for new SKUs" hint={<>Use <span className="code">{'{product}'}</span>, <span className="code">{'{sequence}'}</span> and option codes such as {(lk?.attributes ?? []).slice(0, 2).map((a) => <span key={a.id} className="code mr-1">{`{${a.key}Code}`}</span>)}. Existing SKUs never change.</>} />
      <Two><Amount name="generationConfirmAbove" kind="qty" label="Ask to confirm above this many new items" /><Amount name="largeChangeBps" kind="percent" label="Warn on price changes above, percent" /><Amount name="expiryAlertDays" kind="qty" label="Warn this many days before expiry" /></Two><Tick name="blockExpired" label="Refuse to sell expired lots" />
    </Form>);
  if (tab === 'security') return (
    <Form schema={z.object({ idleLockMinutes: int(1, 720), sessionHours: int(1, 168) })} submit="Save" defaults={s.security} onSubmit={(security) => save({ security })}><Two><Amount name="idleLockMinutes" kind="qty" label="Lock the screen after, minutes" /><Amount name="sessionHours" kind="qty" label="Sign out after, hours" /></Two><p className="text-soft">Set your own password, PIN and two-step sign-in from your name at the bottom of the menu.</p></Form>);
  return (
    me.store === 'database' ? <Notice>This store is kept in a database, so there is no backup folder and nothing to schedule here. Download a backup on the Backups page.</Notice> : <Form schema={z.object({ intervalHours: int(0, 168), keep: int(1, 365) })} submit="Save" defaults={s.backups} onSubmit={(backups) => save({ backups })}><Two><Amount name="intervalHours" kind="qty" label="Back up every, hours" hint="0 turns automatic backups off." /><Amount name="keep" kind="qty" label="Backups to keep on this server" /></Two></Form>);
}
function Logo() {
  const { watch, setValue } = useFormContext<{ logoMediaId: string | null }>(); const id = watch('logoMediaId'); const act = useAction();
  return <div><Field label="Logo on receipts">{(p) => <div className="flex flex-wrap items-center gap-3">{id && <img src={`/api/v1/media/${id}`} alt="Current logo" className="h-16 max-w-40 rounded border border-line object-contain p-1" />}<input {...p} type="file" accept="image/png,image/jpeg,image/webp" className="max-w-72" onChange={(e) => { const file = e.target.files?.[0]; if (file) void act.run(async () => setValue('logoMediaId', (await api.upload<{ id: string }>('/media', file)).id, { shouldDirty: true })); }} />{id && <Button small onClick={() => setValue('logoMediaId', null)}>Remove</Button>}</div>}</Field><ErrorNote error={act.error} className="mt-2" /></div>;
}

const MODES: Record<string, string> = { NONE: 'No tax', EXCLUSIVE: 'Added on top of prices', INCLUSIVE: 'Already inside prices' };
function Tax({ s, onSaved }: { s: All; onSaved: () => Promise<void> }) {
  const [mode, setMode] = useState<'NONE' | 'EXCLUSIVE' | 'INCLUSIVE' | ''>('');
  const past = [...s.tax.versions].reverse();
  return (
    <div className="space-y-5">
      {!s.tax.configured ? <Notice tone="warn" title="Sales are off until you choose">Pick one of the options below. This app does not know which taxes apply to your business; ask your accountant or the tax office.</Notice> : <p>In use now: <strong>{s.activeTax ? (s.activeTax.mode === 'NONE' ? 'No tax' : `${s.activeTax.name}, ${percent(s.activeTax.rateBps)}, ${MODES[s.activeTax.mode]!.toLowerCase()}`) : 'nothing yet'}</strong></p>}
      <fieldset><legend className="mb-2 font-semibold">{s.tax.configured ? 'Change it' : 'How does this store charge tax?'}</legend><div className="grid gap-2 sm:grid-cols-3">{(['NONE', 'EXCLUSIVE', 'INCLUSIVE'] as const).map((m) => <label key={m} className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 ${mode === m ? 'border-accent bg-accent-wash' : 'border-line'}`}><input type="radio" name="mode" className="mt-1 size-4 accent-accent" checked={mode === m} onChange={() => setMode(m)} /><span><span className="block font-medium">{MODES[m]}</span><span className="text-soft">{m === 'NONE' ? 'Receipts show no tax line.' : m === 'EXCLUSIVE' ? 'A 100.00 price at 10% costs 110.00.' : 'A 110.00 price at 10% contains 10.00.'}</span></span></label>)}</div></fieldset>
      {mode && <Form key={mode} schema={mode === 'NONE' ? z.object({ name: z.string(), rateBps: z.number().nullable(), effectiveFrom: z.string() }) : z.object({ name: z.string().trim().min(1, 'Name this tax as it should print on receipts.').max(80), rateBps: z.number({ error: 'Enter the rate.' }).int().min(1, 'Enter a rate above zero.').max(10000), effectiveFrom: z.string().min(10, 'Enter a date.') })} submit={mode === 'NONE' ? 'Use no tax' : 'Save this tax'} defaults={{ name: '', rateBps: null as never, effectiveFrom: s.today }}
        onSubmit={async (v) => { if (s.posted && !(await ask('Change how tax is charged?', <>From {day(v.effectiveFrom)}, new sales use {mode === 'NONE' ? 'no tax' : `${v.name} at ${percent(v.rateBps ?? 0)}`}. Receipts already issued, and returns against them, keep their old rate.</>, 'Change tax'))) return; await api.post('/settings/tax', { mode, name: v.name, rateBps: v.rateBps ?? 0, effectiveFrom: v.effectiveFrom }); setMode(''); await onSaved(); toast('Tax setting saved.'); }}>
        {mode !== 'NONE' && <Two><Text name="name" label="Name on receipts" data-autofocus /><Amount name="rateBps" kind="percent" label="Rate, percent" /></Two>}<Text name="effectiveFrom" label="Starts on" type="date" min={today()} className="max-w-60" />
      </Form>}
      {past.length > 0 && <div><h2 className="mb-1">History</h2><Table caption="Tax history" rows={past} id={(v) => v.id} empty="" cols={[{ key: 'f', label: 'From', cell: (v) => day(v.effectiveFrom) }, { key: 'n', label: 'Name', cell: (v) => v.name }, { key: 'm', label: 'Charged', cell: (v) => MODES[v.mode] }, { key: 'r', label: 'Rate', num: true, cell: (v) => (v.mode === 'NONE' ? '' : percent(v.rateBps)) }]} /></div>}
      <p className="text-soft">Mark a product as tax-exempt on its Details tab. Example amounts here only show the arithmetic, such as {cash(100 * 10 ** s.currency.decimals)}.</p>
    </div>
  );
}
