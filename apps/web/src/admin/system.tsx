import type { Page as PageOf, Rec } from '@pos/contracts';
import { useState } from 'react';
import { z } from 'zod';
import { api, qs } from '../lib/api.ts';
import { bytes, count, dateTime, plural } from '../lib/format.ts';
import { useAction, useGet } from '../lib/query.ts';
import { Badge, Button, Dialog, ErrorNote, Loaded, Notice, toast } from '../ui/kit.tsx';
import { Form, Text } from '../ui/fields.tsx';
import { Pager, Table } from '../ui/table.tsx';
import { DateRange, Page, SearchBox, Select, Stat, download, named, useFilters, useLookups } from './common.tsx';

/* ---------- Audit ---------- */
type Entry = Rec<'audit'>;
export const describe = (action: string) => { const [a, b] = action.split('.'); return `${(a ?? '').replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())}: ${(b ?? '').replace(/_/g, ' ')}`; };
export function AuditTable({ rows, empty = 'Nothing recorded' }: { rows: Entry[]; empty?: string }) {
  const [open, setOpen] = useState<Entry | null>(null);
  return <><Table caption="Audit entries" rows={rows} id={(a) => a.id} onOpen={setOpen} empty={empty} cols={[{ key: 'a', label: 'Time', cell: (a) => dateTime(a.at) }, { key: 'x', label: 'Action', cell: (a) => describe(a.action) }, { key: 't', label: 'On', cell: (a) => a.targetLabel }, { key: 'w', label: 'By', cell: (a) => a.actorName || 'System' }, { key: 'o', label: 'Result', cell: (a) => <Badge tone={a.outcome === 'OK' ? 'ok' : 'bad'}>{a.outcome === 'OK' ? 'Done' : a.outcome === 'DENIED' ? 'Refused' : 'Failed'}</Badge> }]} />
    {open && <Dialog title={describe(open.action)} wide onClose={() => setOpen(null)}><dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">{[['Time', dateTime(open.at)], ['By', open.actorName || 'System'], ['On', open.targetLabel || '–'], ['Record', open.target || '–'], ['Request', open.requestId || '–'], ['Result', open.outcome]].map(([k, v]) => <div key={k}><dt className="text-soft">{k}</dt><dd className="break-all">{v}</dd></div>)}</dl>{Object.keys(open.details).length > 0 && <><h3 className="mt-4 mb-1">Details</h3><pre className="code overflow-x-auto rounded-md bg-page p-3 whitespace-pre-wrap">{JSON.stringify(open.details, null, 2)}</pre></>}</Dialog>}</>;
}
export function AuditPage() {
  const f = useFilters(); const lk = useLookups(); const q = useGet<PageOf<Entry> & { actions: string[] }>(`/audit${qs({ q: f.get('q'), actorId: f.get('actorId'), action: f.get('action'), outcome: f.get('outcome'), from: f.get('from'), to: f.get('to'), page: f.page, pageSize: 50 })}`, ['audit']);
  return (
    <Page title="Audit log" sub="Who did what and when. Entries cannot be changed or removed here.">
      <div className="flex flex-wrap items-end gap-3"><SearchBox value={f.get('q')} onChange={(v) => f.set({ q: v })} placeholder="SKU, receipt, person or action" /><Select label="Person" any="Everyone" value={f.get('actorId')} onChange={(v) => f.set({ actorId: v })} options={named(lk?.staff)} /><Select label="Area" any="Everything" value={f.get('action')} onChange={(v) => f.set({ action: v })} options={(q.data?.actions ?? []).map((a) => [a, a.replace(/_/g, ' ')])} /><Select label="Result" any="Any" value={f.get('outcome')} onChange={(v) => f.set({ outcome: v })} options={[['OK', 'Done'], ['DENIED', 'Refused'], ['FAILED', 'Failed']]} /><DateRange any from={f.get('from')} to={f.get('to')} onChange={(p) => f.set(p)} /></div>
      <section className="panel overflow-hidden"><Loaded q={q}>{(r) => <><AuditTable rows={r.items} empty="Nothing matches these filters" />{r.total > 0 && <Pager {...r} onPage={(p) => f.set({ page: p })} noun="entries" />}</>}</Loaded></section>
    </Page>
  );
}

/* ---------- Backups and server health ---------- */
interface Backup { name: string; bytes: number; at: string; sequence: number }
interface Backups { kind: 'files' | 'database'; backups: Backup[]; last: { at: string | null; ok: boolean; message: string }; settings: { intervalHours: number; keep: number }; keyFile: string; copyDir: string | null }
interface Ms { p50: number; p95: number; p99: number; max: number }
interface Health { sequence: number; recovery: Record<string, unknown>; uptimeSeconds: number; node: string; memoryMb: { rss: number; heap: number; peakRss: number }; freeMb: number | null; lowDisk: boolean; counts: Record<string, number>; writer: { commits: number; queueMs: Ms; commitMs: Ms } }
const LockSchema = z.object({ password: z.string().min(12, 'Use at least 12 characters.').max(200), again: z.string() }).refine((v) => v.password === v.again, { path: ['again'], message: 'The passwords do not match.' });
/** A store in a database has no folder of its own: each backup is made on request, locked with a password and saved on the admin's computer. */
function DownloadBackup({ last, onDone }: { last: Backups['last']; onDone: () => Promise<unknown> }) {
  const [round, setRound] = useState(0);
  return (
    <div className="space-y-4">
      {!last.ok && <Notice tone="bad" title="Backups need attention">{last.message}</Notice>}
      {!last.at && <Notice tone="warn">No backup of this store has been downloaded yet.</Notice>}
      <section className="panel max-w-2xl space-y-3 p-5"><h2>Download a backup</h2><p>All records, images and history in one encrypted file. It is tested by restoring it before it is sent to you.{last.at ? ` The last one was downloaded on ${dateTime(last.at)}.` : ''}</p>
        <Form key={round} schema={LockSchema} defaults={{ password: '', again: '' }} submit="Make and download" onSubmit={async (v) => { await api.download('/backups/download', { password: v.password }); toast('Backup downloaded. Keep the file and its password in different places.'); setRound((n) => n + 1); await onDone(); }}>
          <div className="grid gap-4 sm:grid-cols-2"><Text name="password" label="Password for this file" type="password" autoComplete="new-password" hint="At least 12 characters. Do not use your sign-in password." /><Text name="again" label="Password again" type="password" autoComplete="new-password" /></div>
        </Form>
        <p className="text-soft">Write the password down somewhere safe. It is not stored anywhere, and without it nobody can open the file. Download a new backup at least once a week. The steps to restore are in docs/OPERATIONS.md.</p>
      </section>
    </div>
  );
}
interface Drill { sequence: number; problems: string[]; ms: number; counts?: Record<string, number> }
export function BackupsPage() {
  const q = useGet<Backups>('/backups', ['audit']); const h = useGet<Health>('/system'); const act = useAction(); const [busy, setBusy] = useState(''); const [drill, setDrill] = useState<{ name: string; r: Drill } | null>(null); const [check, setCheck] = useState<{ ok: boolean; problems: unknown[]; movements: number } | null>(null);
  const run = (what: string, fn: () => Promise<void>) => { setBusy(what); void act.run(fn).finally(() => setBusy('')); };
  const up = (s: number) => (s < 3600 ? plural(Math.max(1, Math.round(s / 60)), 'minute') : s < 172_800 ? plural(Math.round(s / 3600), 'hour') : plural(Math.round(s / 86_400), 'day'));
  return (
    <Page title="Backups" sub="Each backup is one encrypted file with all records, images and history." actions={q.data?.kind === 'files' && <Button look="main" busy={busy === 'make'} onClick={() => run('make', async () => { const r = await api.post<Backup & { copied: boolean; problem: string | null }>('/backups'); toast(`Backup made (${bytes(r.bytes)})${r.copied ? ' and copied to the second folder' : r.problem ? ', but not copied to the second folder' : ''}.`); await q.refetch(); })}>Back up now</Button>}>
      <ErrorNote error={act.error} />
      <Loaded q={q}>{(d) => d.kind === 'database' ? <DownloadBackup last={d.last} onDone={() => q.refetch()} /> : <div className="space-y-4">
        {!d.last.ok && <Notice tone="bad" title="Backups need attention">{d.last.message}</Notice>}
        {!d.copyDir && <Notice tone="warn" title="Backups are kept only on this server">If its disk fails, the backups fail with it. Set a second folder on another disk with POS_BACKUP_COPY_DIR, or download a copy regularly.</Notice>}
        <Notice>The key that opens these files is in <span className="code break-all">{d.keyFile}</span> on the server. Keep a copy of it somewhere else: without it no backup can be restored.</Notice>
        <section className="panel overflow-hidden"><Table caption="Backups" rows={d.backups} id={(b) => b.name} empty="No backups yet" cols={[{ key: 'a', label: 'Made', cell: (b) => dateTime(b.at) }, { key: 's', label: 'Up to entry', num: true, cell: (b) => count(b.sequence) }, { key: 'b', label: 'Size', num: true, cell: (b) => bytes(b.bytes) }, { key: 'n', label: 'File', cell: (b) => <span className="code">{b.name}</span> }, { key: 'x', label: '', cell: (b) => <span className="flex justify-end gap-2"><Button small busy={busy === b.name} onClick={() => run(b.name, async () => setDrill({ name: b.name, r: await api.post<Drill>(`/backups/${b.name}/verify`) }))}>Test restore</Button><Button small onClick={() => download(`/backups/${b.name}/file`)}>Download</Button></span> }]} /><p className="border-t border-line px-4 py-3 text-soft">{d.settings.intervalHours ? `A backup is made every ${plural(d.settings.intervalHours, 'hour')}; the newest ${d.settings.keep} are kept. Change this in Settings, Backups.` : 'Automatic backups are off. Turn them on in Settings, Backups.'} Restoring replaces the whole store, so it is done on the server with the store stopped. The steps are in docs/OPERATIONS.md.</p></section>
      </div>}</Loaded>
      <Loaded q={h}>{(s) => <section className="space-y-3"><h2>Server</h2>
        {s.lowDisk && <Notice tone="bad" title="Almost no disk space left">Sales stop when the disk is full. Free some space on the server now.</Notice>}
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">{s.freeMb === null ? <Stat label="Records are kept in" value="Database" note={`Entry ${count(s.sequence)}`} /> : <Stat label="Free disk space" value={bytes(s.freeMb * 1024 ** 2)} tone={s.lowDisk ? 'bad' : undefined} />}<Stat label="Memory in use" value={`${count(s.memoryMb.rss)} MB`} note={`Peak ${count(s.memoryMb.peakRss)} MB`} /><Stat label="Running for" value={up(s.uptimeSeconds)} note={`Node ${s.node.replace('v', '')}`} /><Stat label="Time to save, 95th percentile" value={`${s.writer.commitMs.p95} ms`} note={`${plural(s.writer.commits, 'save')} since start; wait ${s.writer.queueMs.p95} ms`} /></div>
        <div className="panel flex flex-wrap items-center justify-between gap-3 p-4"><div><h3>Check stock records</h3><p className="text-soft">Adds up every stock movement again and compares it with the balances. {count(s.counts['movements'] ?? 0)} movements, {count(s.counts['sales'] ?? 0)} sales.</p></div><Button busy={busy === 'check'} onClick={() => run('check', async () => setCheck(await api.post('/system/check')))}>Run check</Button></div>
        {check && <Notice tone={check.ok ? 'ok' : 'bad'} title={check.ok ? 'Stock records agree' : 'Some balances do not match their movements'}>{check.ok ? `${count(check.movements)} movements were added up again.` : <pre className="code whitespace-pre-wrap">{JSON.stringify(check.problems, null, 1)}</pre>}</Notice>}
      </section>}</Loaded>
      {drill && <Dialog title="Restore test" onClose={() => setDrill(null)}><Notice tone={drill.r.problems.length ? 'bad' : 'ok'} title={drill.r.problems.length ? 'This backup has problems' : 'This backup can be restored'}>{drill.r.problems.length ? drill.r.problems.join(' ') : `It was unpacked into a temporary folder, read back up to entry ${count(drill.r.sequence)} and checked in ${(drill.r.ms / 1000).toFixed(1)} seconds. The copy was then removed; the live store was not touched.`}</Notice><p className="code mt-3 break-all text-soft">{drill.name}</p></Dialog>}
    </Page>
  );
}
