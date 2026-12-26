import { AlertTriangle, CircleAlert, CircleCheck, Info, LoaderCircle, X } from 'lucide-react';
import { Component, useCallback, useEffect, useId, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ApiError, messageOf } from '../lib/api.ts';

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

type Look = 'plain' | 'main' | 'bad' | 'quiet';
export function Button({ look = 'plain', small, busy, icon, children, className, ...p }: ComponentProps<'button'> & { look?: Look; small?: boolean; busy?: boolean; icon?: ReactNode }) {
  return (
    <button type="button" {...p} disabled={p.disabled || busy} aria-busy={busy || undefined} className={cx('btn', look !== 'plain' && `btn-${look}`, small && 'btn-small', !children && 'btn-icon', className)}>
      {busy ? <LoaderCircle size={18} className="animate-spin" aria-hidden /> : icon}
      {children}
    </button>
  );
}

const TONES = { bad: ['bg-bad-wash text-bad border-[#ecc4c0]', CircleAlert], warn: ['bg-warn-wash text-warn border-[#ecd8a6]', AlertTriangle], ok: ['bg-ok-wash text-ok border-[#bfdfc8]', CircleCheck], info: ['bg-[#edf2f1] text-ink border-line', Info] } as const;
export type Tone = keyof typeof TONES;
export function Notice({ tone = 'info', title, children, actions, className }: { tone?: Tone; title?: ReactNode; children?: ReactNode; actions?: ReactNode; className?: string }) {
  const [look, Icon] = TONES[tone];
  return (
    <div role={tone === 'bad' ? 'alert' : 'status'} className={cx('flex gap-2.5 rounded-lg border px-3 py-2.5', look, className)}>
      <Icon size={20} className="mt-px flex-none" aria-hidden />
      <div className="min-w-0 flex-1">
        {title && <div className="font-semibold">{title}</div>}
        {children && <div className="text-ink break-words">{children}</div>}
        {actions && <div className="mt-2 flex flex-wrap gap-2 text-ink">{actions}</div>}
      </div>
    </div>
  );
}
export const ErrorNote = ({ error, className }: { error: unknown; className?: string }) => (error ? <Notice tone="bad" className={cx(className)}>{typeof error === 'string' ? error : messageOf(error)}</Notice> : null);

export function Badge({ tone = 'info', children }: { tone?: Tone; children: ReactNode }) {
  return <span className={cx('inline-flex items-center rounded-[5px] border px-1.5 py-0.5 text-[0.82rem] font-medium leading-tight whitespace-nowrap', TONES[tone][0])}>{children}</span>;
}
export const Spinner = ({ label = 'Loading' }: { label?: string }) => <div role="status" className="flex items-center justify-center gap-2 p-8 text-soft"><LoaderCircle size={20} className="animate-spin" aria-hidden />{label}…</div>;
export const Empty = ({ title, children }: { title: string; children?: ReactNode }) => <div className="px-6 py-10 text-center"><p className="font-semibold">{title}</p>{children && <div className="mx-auto mt-1 max-w-md text-soft">{children}</div>}</div>;

/** One place for the four states every screen has: loading, failed, denied and ready. */
export function Loaded<T>({ q, children }: { q: { data: T | undefined; error: unknown; refetch: () => unknown; isPlaceholderData?: boolean }; children: (d: T) => ReactNode }) {
  if (q.data === undefined) {
    if (!q.error) return <Spinner />;
    const denied = q.error instanceof ApiError && q.error.status === 403;
    return <div className="p-4"><Notice tone="bad" title={denied ? 'You cannot open this' : 'This could not be loaded'} actions={!denied && <Button small onClick={() => q.refetch()}>Try again</Button>}>{messageOf(q.error)}</Notice></div>;
  }
  return <div className={cx('contents', q.isPlaceholderData && '[&>*]:opacity-60')}>{q.error ? <Notice tone="warn" className="mb-3">Showing earlier data. {messageOf(q.error)}</Notice> : null}{children(q.data)}</div>;
}

export function Dialog({ title, onClose, children, footer, wide, full }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean; full?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const d = ref.current!; const back = document.activeElement as HTMLElement | null;
    if (!d.open) d.showModal();
    d.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    return () => { d.close(); if (back?.isConnected) back.focus({ preventScroll: true }); };
  }, []);
  return createPortal(
    <dialog ref={ref} aria-labelledby={id} onCancel={(e) => { e.preventDefault(); onClose(); }} onClose={(e) => { if (e.target === ref.current && ref.current?.isConnected && !ref.current.open) onClose(); }}
      className={cx('m-auto w-[calc(100vw-1rem)] rounded-xl border-0 bg-paper p-0 text-ink shadow-2xl open:flex open:flex-col max-h-[calc(100dvh-1rem)]', full ? 'max-w-[1200px]' : wide ? 'max-w-[820px]' : 'max-w-[520px]')}>
      <header className="flex flex-none items-center justify-between gap-3 border-b border-line py-2 pr-2 pl-5"><h2 id={id}>{title}</h2><Button look="quiet" aria-label="Close" icon={<X size={20} aria-hidden />} onClick={onClose} /></header>
      <div className="min-h-0 flex-1 overflow-y-auto p-5">{children}</div>
      {footer && <footer className="flex flex-none flex-wrap items-center justify-end gap-2 border-t border-line px-5 py-3">{footer}</footer>}
    </dialog>, document.body,
  );
}

/* ---------- Toasts and yes/no questions, callable from anywhere ---------- */
interface ToastItem { id: number; tone: Tone; text: string; action?: { label: string; run: () => void } | undefined }
let push: (t: Omit<ToastItem, 'id'>) => void = () => undefined;
export const toast = (text: string, tone: Tone = 'ok', action?: ToastItem['action']) => push({ text, tone, action });
interface Ask { title: string; body: ReactNode; yes: string; bad?: boolean | undefined; done: (v: boolean) => void }
let askFn: (a: Ask) => void = (a) => a.done(false);
export const ask = (title: string, body: ReactNode, yes: string, bad?: boolean) => new Promise<boolean>((done) => askFn({ title, body, yes, bad, done }));

export function Overlays() {
  const [items, setItems] = useState<ToastItem[]>([]);
  const [q, setQ] = useState<Ask | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const n = useRef(0);
  const drop = useCallback((id: number) => setItems((l) => l.filter((x) => x.id !== id)), []);
  useEffect(() => {
    push = (t) => { const id = ++n.current; setItems((l) => [...l.slice(-2), { ...t, id }]); setTimeout(() => drop(id), t.tone === 'bad' ? 9000 : t.action ? 7000 : 4000); };
    askFn = setQ;
  }, [drop]);
  // Re-opening the popover keeps messages above whichever dialog is on top.
  useEffect(() => { const b = box.current; if (!b) return; if (b.matches(':popover-open')) b.hidePopover(); if (items.length) b.showPopover(); }, [items]);
  const answer = (v: boolean) => { q?.done(v); setQ(null); };
  return (
    <>
      <div ref={box} popover="manual" aria-live="polite" className={cx('toasts fixed inset-auto m-0 w-[min(460px,calc(100vw-2rem))] space-y-2 border-0 bg-transparent p-0', location.pathname.startsWith('/cashier') ? 'bottom-4 left-4' : 'top-3 left-1/2 -translate-x-1/2')}>
        {items.map((t) => (
          <div key={t.id} role={t.tone === 'bad' ? 'alert' : 'status'} className="flex items-center gap-3 rounded-lg bg-ink py-1.5 pr-1.5 pl-4 text-white shadow-xl">
            <span aria-hidden className={cx('size-2.5 flex-none rounded-full', t.tone === 'bad' ? 'bg-[#ff8a80]' : t.tone === 'warn' ? 'bg-[#ffcf70]' : 'bg-[#6fd39a]')} />
            <span className="min-w-0 flex-1 py-1.5">{t.text}</span>
            {t.action && <button type="button" className="min-h-11 rounded px-3 font-semibold text-[#9be3cf] hover:bg-white/10" onClick={() => { t.action!.run(); drop(t.id); }}>{t.action.label}</button>}
            <button type="button" aria-label="Dismiss" className="grid size-11 flex-none place-items-center rounded hover:bg-white/10" onClick={() => drop(t.id)}><X size={18} aria-hidden /></button>
          </div>
        ))}
      </div>
      {q && <Dialog title={q.title} onClose={() => answer(false)} footer={<><Button onClick={() => answer(false)}>Cancel</Button><Button look={q.bad ? 'bad' : 'main'} data-autofocus onClick={() => answer(true)}>{q.yes}</Button></>}>{q.body}</Dialog>}
    </>
  );
}

export function Tabs({ tabs, value, onChange, label }: { tabs: [string, ReactNode][]; value: string; onChange: (v: string) => void; label: string }) {
  const move = (e: React.KeyboardEvent, i: number) => { const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0; if (!d) return; const n = tabs[(i + d + tabs.length) % tabs.length]!; onChange(n[0]); (e.currentTarget.parentElement!.children[(i + d + tabs.length) % tabs.length] as HTMLElement).focus(); };
  return (
    <div role="tablist" aria-label={label} className="flex gap-1 overflow-x-auto border-b border-line" ref={(el) => { const t = el?.querySelector<HTMLElement>('[aria-selected=true]'); if (el && t && (t.offsetLeft < el.scrollLeft || t.offsetLeft + t.offsetWidth > el.scrollLeft + el.clientWidth)) el.scrollLeft = t.offsetLeft - 16; }}>
      {tabs.map(([k, l], i) => <button key={k} type="button" role="tab" aria-selected={value === k} tabIndex={value === k ? 0 : -1} onKeyDown={(e) => move(e, i)} onClick={() => onChange(k)} className={cx('min-h-11 whitespace-nowrap border-b-[3px] px-3.5 font-medium', value === k ? 'border-accent text-ink' : 'border-transparent text-soft hover:text-ink')}>{l}</button>)}
    </div>
  );
}
export function Segments<T extends string>({ options, value, onChange, label }: { options: [T, ReactNode][]; value: T; onChange: (v: T) => void; label: string }) {
  return <div role="group" aria-label={label} className="inline-flex flex-wrap rounded-lg border border-line bg-paper p-0.5">{options.map(([k, l]) => <button key={k} type="button" aria-pressed={value === k} onClick={() => onChange(k)} className={cx('min-h-10 rounded-md px-3 font-medium', value === k ? 'bg-ink text-white' : 'text-soft hover:text-ink')}>{l}</button>)}</div>;
}
export const Thumb = ({ id, size = 40, name }: { id: string | null; size?: number; name: string }) => id
  ? <img src={`/api/v1/media/${id}`} alt="" loading="lazy" width={size} height={size} style={{ width: size, height: size }} className="flex-none rounded-md bg-page object-cover" />
  : <span aria-hidden style={{ width: size, height: size }} className="grid flex-none place-items-center rounded-md bg-[#e4eae8] text-sm font-semibold text-soft">{name.split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase()}</span>;
export const Swatch = ({ color }: { color: string | null }) => (color ? <span aria-hidden style={{ background: color }} className="inline-block size-4 flex-none rounded-full border border-black/25" /> : null);

/** Catches a screen that fails to draw, so the rest of the app and anything already saved stays usable. */
export class Guard extends Component<{ at: string; children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  override componentDidUpdate(old: { at: string }) { if (this.state.failed && old.at !== this.props.at) this.setState({ failed: false }); }
  override render() { return this.state.failed ? <main className="mx-auto max-w-lg p-6"><Notice tone="bad" title="This screen stopped working" actions={<><Button onClick={() => this.setState({ failed: false })}>Try again</Button><Button onClick={() => location.reload()}>Reload the page</Button></>}>Nothing that was already saved is affected. If it happens again, tell whoever looks after this app what you pressed.</Notice></main> : this.props.children; }
}
