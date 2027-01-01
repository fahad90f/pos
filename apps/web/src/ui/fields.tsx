import { formatScaled, parseDecimal, type FieldIssue } from '@pos/contracts';
import { zodResolver } from '@hookform/resolvers/zod';
import { Eye, EyeOff } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { FormProvider, useController, useForm, useFormContext, type DefaultValues, type FieldValues, type Resolver, type UseFormReturn } from 'react-hook-form';
import type { ZodType } from 'zod';
import { ApiError, messageOf } from '../lib/api.ts';
import { currency, decimals } from '../lib/format.ts';
import { Button, Notice, cx } from './kit.tsx';

export function Field({ label, hint, error, children, className }: { label: ReactNode; hint?: ReactNode; error?: string | undefined; children: (p: { id: string; 'aria-invalid': boolean; 'aria-describedby': string | undefined }) => ReactNode; className?: string }) {
  const id = useId();
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1 block font-medium">{label}</label>
      {children({ id, 'aria-invalid': !!error, 'aria-describedby': error || hint ? `${id}-d` : undefined })}
      {(error || hint) && <p id={`${id}-d`} className={cx('mt-1 text-[0.92rem]', error ? 'text-bad' : 'text-soft')}>{error || hint}</p>}
    </div>
  );
}
type InputProps = Omit<ComponentProps<'input'>, 'value' | 'onChange'>;
/** A password or PIN with a button that shows what was typed. It is hidden again when the form is sent, so the browser does not remember it as ordinary text, and it is never spell-checked, which can send it to a service. */
export function Secret({ what = 'password', ...p }: Omit<ComponentProps<'input'>, 'type'> & { what?: string }) {
  const [shown, setShown] = useState(false); const box = useRef<HTMLDivElement>(null);
  useEffect(() => { const form = box.current?.querySelector('input')?.form; if (!form) return; const hide = () => setShown(false); form.addEventListener('submit', hide); return () => form.removeEventListener('submit', hide); }, []);
  return (
    <div ref={box} className="relative">
      <input {...p} type={shown ? 'text' : 'password'} className="input pr-20" spellCheck={false} autoCapitalize="none" autoCorrect="off" />
      <button type="button" className="absolute inset-y-0 right-0 flex items-center gap-1 rounded-md px-3 text-[0.92rem] font-medium text-accent" onPointerDown={(e) => e.preventDefault()} onClick={() => setShown(!shown)}>{shown ? <EyeOff size={17} aria-hidden /> : <Eye size={17} aria-hidden />}{shown ? 'Hide' : 'Show'}<span className="sr-only"> {what}</span></button>
    </div>
  );
}

/** Text entry for an exact scaled integer. Shows what was typed; reports a number only when it is valid. */
export function DecimalInput({ value, onChange, scale, prefix, allowNegative, className, ...p }: InputProps & { value: number | null; onChange: (v: number | null, bad?: string) => void; scale: number; prefix?: string; allowNegative?: boolean }) {
  const show = (v: number | null) => (v === null ? '' : formatScaled(v, scale).replace(/\.0+$/, ''));
  const [text, setText] = useState(() => show(value));
  const [bad, setBad] = useState('');
  // When the value changes from outside, such as by a quick button, the text follows it.
  const [seen, setSeen] = useState(value);
  if (value !== seen) { setSeen(value); const r = parseDecimal(text, scale); if ((r.ok ? r.value : null) !== value) { setText(show(value)); setBad(''); } }
  return (
    <div className={cx('relative', className)}>
      {prefix && <span aria-hidden className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-soft">{prefix}</span>}
      <input inputMode="decimal" autoComplete="off" {...p} aria-invalid={!!bad || p['aria-invalid']} title={bad || undefined} value={text} style={prefix ? { paddingLeft: `calc(${prefix.length}ch + 1.4rem)` } : undefined} className="input num"
        onChange={(e) => { const t = e.target.value; setText(t); if (!t.trim()) { setBad(''); return onChange(null); } const r = parseDecimal(t, scale); const err = !r.ok ? `This ${r.reason}.` : r.value < 0 && !allowNegative ? 'This cannot be negative.' : ''; setBad(err); onChange(r.ok && !err ? r.value : null, err || undefined); }} />
    </div>
  );
}
export const MoneyInput = (p: Omit<ComponentProps<typeof DecimalInput>, 'scale' | 'prefix'>) => <DecimalInput {...p} scale={decimals()} prefix={currency()} />;
/** Percentages are kept in basis points: 10% is 1000. */
export const PercentInput = (p: Omit<ComponentProps<typeof DecimalInput>, 'scale' | 'prefix'>) => <DecimalInput {...p} scale={2} />;

/* ---------- Forms: React Hook Form with a Zod schema, plus server-side field messages ---------- */
export function Form<T extends FieldValues>({ schema, defaults, onSubmit, submit, children, onCancel, danger }: { schema: ZodType<T>; defaults: DefaultValues<T>; onSubmit: (v: T) => Promise<unknown>; submit: string; children: ReactNode | ((f: UseFormReturn<T>) => ReactNode); onCancel?: () => void; danger?: ReactNode }) {
  const f = useForm<T>({ resolver: zodResolver(schema as never) as unknown as Resolver<T>, defaultValues: defaults });
  const [error, setError] = useState<string | null>(null);
  const go = f.handleSubmit(async (v) => {
    setError(null);
    try { await onSubmit(v as T); }
    catch (e) {
      const issues: FieldIssue[] = e instanceof ApiError ? e.fields : []; const names = Object.keys(f.getValues()); let placed = false;
      for (const i of issues) if (names.includes(i.path.split('.')[0]!)) { f.setError(i.path as never, { message: i.message }, { shouldFocus: !placed }); placed = true; }
      if (!placed) setError(messageOf(e));
    }
  });
  return (
    <FormProvider {...f}>
      <form noValidate onSubmit={(e) => { e.stopPropagation(); void go(e); }} className="space-y-4">
        {typeof children === 'function' ? children(f) : children}
        {error && <Notice tone="bad">{error}</Notice>}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Button type="submit" look="main" busy={f.formState.isSubmitting}>{submit}</Button>
          {onCancel && <Button onClick={onCancel}>Cancel</Button>}
          {danger && <div className="ml-auto">{danger}</div>}
        </div>
      </form>
    </FormProvider>
  );
}
interface Named { name: string; label: ReactNode; hint?: ReactNode; className?: string }
const useError = (name: string) => { const { formState } = useFormContext(); return name.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], formState.errors) as { message?: string } | undefined; };
export function Text({ name, label, hint, className, area, ...p }: Named & InputProps & { area?: boolean }) {
  const { register } = useFormContext(); const err = useError(name)?.message;
  return <Field label={label} hint={hint} error={err} {...(className ? { className } : {})}>{(x) => (area ? <textarea rows={3} className="input" {...x} {...register(name)} /> : p.type === 'password' ? <Secret {...p} {...x} {...register(name)} /> : <input className="input" {...p} {...x} {...register(name)} />)}</Field>;
}
export function Pick({ name, label, hint, className, options }: Named & { options: [string, string][] }) {
  const { register } = useFormContext(); const err = useError(name)?.message;
  return <Field label={label} hint={hint} error={err} {...(className ? { className } : {})}>{(x) => <select className="input" {...x} {...register(name)}>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>}</Field>;
}
export function Tick({ name, label, hint }: Named) {
  const { register } = useFormContext(); const id = useId();
  return <div className="flex items-start gap-3 py-1"><input type="checkbox" id={id} className="check mt-0.5" {...register(name)} /><label htmlFor={id}><span className="font-medium">{label}</span>{hint && <span className="block text-soft">{hint}</span>}</label></div>;
}
export function Amount({ name, label, hint, className, kind = 'money', scale }: Named & { kind?: 'money' | 'percent' | 'qty'; scale?: number }) {
  const { field, fieldState } = useController({ name });
  return <Field label={label} hint={hint} error={fieldState.error?.message} {...(className ? { className } : {})}>{(x) => { const p = { ...x, value: (field.value as number | null) ?? null, onChange: (v: number | null) => field.onChange(v), onBlur: field.onBlur, ref: field.ref }; return kind === 'money' ? <MoneyInput {...p} /> : kind === 'percent' ? <PercentInput {...p} /> : <DecimalInput {...p} scale={scale ?? 0} />; }}</Field>;
}
export function Ticks({ name, label, options }: Named & { options: { id: string; name: string }[] }) {
  const { field, fieldState } = useController({ name }); const v = (field.value as string[] | undefined) ?? [];
  return <fieldset><legend className="mb-1 font-medium">{label}</legend><div className="flex flex-wrap gap-x-5 gap-y-1">{options.map((o) => <label key={o.id} className="flex min-h-10 items-center gap-2"><input type="checkbox" className="check" checked={v.includes(o.id)} onChange={(e) => field.onChange(e.target.checked ? [...v, o.id] : v.filter((x) => x !== o.id))} />{o.name}</label>)}</div>{fieldState.error && <p className="text-bad">{fieldState.error.message}</p>}</fieldset>;
}
