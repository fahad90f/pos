import type { DeviceView, Rec } from '@pos/contracts';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../lib/api.ts';
import { dateTime, plural } from '../lib/format.ts';
import { useAction, useGet } from '../lib/query.ts';
import { useMe } from '../lib/session.tsx';
import { Badge, Button, Dialog, Empty, ErrorNote, Loaded, Notice, Spinner, ask, cx, toast } from '../ui/kit.tsx';
import { LinkDetails, useLink } from '../ui/link.tsx';
import { Table } from '../ui/table.tsx';
import { Page, Stat } from './common.tsx';

/** One menu entry for both sides: on the website the PCs that belong to it, on such a PC how it stands with the website. */
export function PcsPage() { const me = useMe(); return !me.desktop ? <Pcs /> : me.linked ? <ThisPc /> : <Alone />; }

const SINCE_FULL = 10 * 60_000;
function Pcs() {
  const q = useGet<{ devices: DeviceView[] }>('/devices', ['devices', 'shifts']); const act = useAction(); const [code, setCode] = useState<{ code: string; minutes: number } | null>(null); const [all, setAll] = useState(false);
  const make = () => act.run(async () => setCode(await api.post<{ code: string; minutes: number }>('/devices/pairing')));
  const stop = (d: DeviceView) => ask(`Disconnect ${d.name}?`, <>It stops sending and receiving at once, and cannot be connected again with the same data. {d.shiftOpen ? 'Its shift is still open: count and close it under Registers afterwards. ' : ''}Bills it made without internet and has not sent yet stay on that PC only.</>, 'Disconnect', true).then((yes) => { if (yes) void act.run(async () => { await api.post(`/devices/${d.id}/disconnect`); await q.refetch(); toast(`${d.name} is disconnected.`); }); });
  return (
    <Page title="Windows PCs" sub="The Windows program keeps a copy of this shop on the PC, sells without internet, and brings both together again when you ask it to." actions={<Button look="main" busy={act.busy} onClick={() => void make()}>Connect a PC</Button>}>
      <ErrorNote error={act.error} />
      <Loaded q={q}>{(r) => { const list = r.devices.filter((d) => all || d.active); const off = r.devices.length - r.devices.filter((d) => d.active).length; return <section className="panel overflow-hidden">
        <Table caption="Windows PCs" rows={list} id={(d) => d.id} empty={<Empty title="No PC is connected">Install the program on the PC, then choose Connect a PC here and type the code there.</Empty>} cols={[
          { key: 'n', label: 'PC', cell: (d) => <><span className="font-medium">{d.name}</span> {d.active ? null : <Badge tone="warn">Disconnected</Badge>}</> }, { key: 'c', label: 'On its bills', cell: (d) => <span className="code">{d.code}</span> },
          { key: 's', label: 'Last seen', cell: (d) => (d.active && Date.now() - Date.parse(d.seenAt) < SINCE_FULL ? <Badge tone="ok">Connected</Badge> : dateTime(d.seenAt)) }, { key: 't', label: 'Last sent something', cell: (d) => dateTime(d.sentAt) }, { key: 'v', label: 'Program', cell: (d) => d.app },
          { key: 'x', label: '', cell: (d) => (d.active ? <span className="flex justify-end"><Button small onClick={() => void stop(d)}>Disconnect</Button></span> : null) }]} />
        {off > 0 && <p className="border-t border-line px-4 py-3"><button type="button" className="linkish" onClick={() => setAll(!all)}>{all ? 'Hide' : 'Show'} {plural(off, 'disconnected PC')}</button></p>}
      </section>; }}</Loaded>
      <Joined />
      <Notice>A connected PC holds the whole shop: prices, costs, customers, khata and the staff accounts. Connect only PCs that belong to you, protect them with a Windows password, and disconnect one here if it is lost or sold.</Notice>
      {code && <Dialog title="Connect a PC" onClose={() => { setCode(null); void q.refetch(); }}><ol className="list-decimal space-y-2 pl-5"><li>Open the program on the Windows PC.</li><li>Choose <strong>Connect to my online shop</strong>.</li><li>Type the address of this website: <span className="code break-all">{location.host}</span></li><li>Type this code:</li></ol><p className="my-4 text-center text-4xl font-semibold tracking-widest" data-testid="pairing">{code.code}</p><p className="text-soft">It works once, for {code.minutes} minutes. Whoever types it gets a copy of this shop, so do not send it to anyone.</p></Dialog>}
    </Page>
  );
}
/** What the owner should look at after two copies were brought together. Both sides record the same notes. */
function Joined() {
  const q = useGet<{ items: Rec<'audit'>[]; total: number }>('/audit?action=sync.note&pageSize=20', ['audit']); if (!q.data?.items.length) return null;
  const text = (a: Rec<'audit'>) => String((a.details as { text?: unknown }).text ?? '');
  return <section className="panel overflow-hidden"><div className="p-4"><h2>Please check</h2><p className="text-soft">Things that were done on both sides while they could not see each other. Nothing was lost; these need a decision from you.</p></div><Table caption="Things to check" rows={q.data.items} id={(a) => a.id} empty="Nothing to check" cols={[{ key: 'd', label: 'When', cell: (a) => dateTime(a.at) }, { key: 'l', label: 'What', cell: (a) => <span className="font-medium">{a.targetLabel}</span> }, { key: 't', label: 'What happened', className: 'whitespace-normal', cell: text }]} />{q.data.total > q.data.items.length && <p className="border-t border-line px-4 py-3"><Link className="linkish" to="/admin/audit?action=sync.note">Show all {q.data.total}</Link></p>}</section>;
}
function ThisPc() {
  const q = useLink(); const me = useMe(); const act = useAction(); const l = q.data; if (!l) return <Page title="Windows PCs"><Spinner /></Page>;
  const leave = async () => {
    if (!(await ask('Disconnect this PC and start again?', <>This PC becomes empty and asks again how to start. {l.waiting > 0 ? <strong>Not on the website yet: {plural(l.waiting, 'entry', 'entries')} of this PC. They would exist only in the folder that is put aside. </strong> : null}The copy that is here now is put aside in its own folder on this PC, not deleted. Nothing changes on the website.</>, 'Disconnect', true))) return;
    await act.run(async () => { await api.post('/link/leave', { anyway: l.waiting > 0 }); });
  };
  return (
    <Page narrow title="This PC and the website" sub={`${l.name} has its own copy of ${me.config.store.name}. Everything is saved here.`}>
      <LinkDetails l={l} />
      <fieldset className="panel p-4"><legend className="sr-only">When this PC talks to the website</legend><h2 aria-hidden className="mb-2">When this PC talks to the website</h2><div className="grid gap-2 md:grid-cols-2">{([[false, 'Only when I ask it to', 'It works completely offline. Press the button above when you want to bring this PC and the website together.'], [true, 'By itself', 'Whenever there is internet, it sends what was sold here and fetches what is new on the website.']] as const).map(([on, name, text]) => <label key={name} className={cx('flex cursor-pointer items-start gap-3 rounded-lg border p-3', l.auto === on ? 'border-accent bg-accent-wash' : 'border-line')}><input type="radio" name="auto" className="mt-1 size-4 accent-accent" checked={l.auto === on} disabled={act.busy} onChange={() => void act.run(async () => { await api.post('/link/auto', { on }); await q.refetch(); toast(on ? 'This PC now exchanges with the website by itself.' : 'This PC now works on its own.'); })} /><span><span className="block font-medium">{name}</span><span className="text-soft">{text}</span></span></label>)}</div></fieldset>
      {!l.auto && <Notice tone="warn" title="Make backups">What is only on this PC goes with it if it breaks or is stolen. Download a copy regularly under <Link className="linkish" to="/admin/backups">Backups</Link> and keep it on another disk. What you change on the website does not appear here until you ask for it, and the other way round.</Notice>}
      <div className="grid gap-3 sm:grid-cols-3"><Stat label="Website" value={<span className="break-all text-base">{new URL(l.site).host}</span>} /><Stat label="Register" value={<span className="text-base">{l.registerName}</span>} /><Stat label="On the bills of this PC" value={<span className="text-base">{l.code}</span>} /></div>
      <Joined />
      <section className="panel space-y-3 p-4"><h2>Start again</h2><p className="text-soft">Use this when the website no longer knows this PC, or to connect it to another shop.</p><ErrorNote error={act.error} /><Button busy={act.busy} onClick={() => void leave()}>Disconnect this PC</Button></section>
    </Page>
  );
}
function Alone() {
  const act = useAction(); const leave = async () => { if (await ask('Start this PC again?', 'This PC becomes empty and asks again how to start, so that it can be connected to a website. The shop that is here now is put aside in its own folder on this PC. It is not deleted, and it is not sent to the website.', 'Start again', true)) await act.run(async () => { await api.post('/link/leave', { anyway: true }); }); };
  return <Page narrow title="This PC" sub="This shop lives only on this PC. It needs no internet and sends nothing anywhere."><Notice tone="warn" title="Make backups">If this PC breaks or is stolen, the shop goes with it. Download a copy regularly under <Link className="linkish" to="/admin/backups">Backups</Link> and keep it on another disk.</Notice><section className="panel space-y-3 p-4"><h2>Use a website as well</h2><p className="text-soft">If your shop also has a website, this PC can keep a copy of it and exchange with it. For that it has to start again.</p><ErrorNote error={act.error} /><Button busy={act.busy} onClick={() => void leave()}>Start this PC again</Button></section></Page>;
}
