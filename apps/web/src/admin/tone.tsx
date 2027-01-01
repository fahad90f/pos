import { TONES } from '@pos/contracts';
import { cx } from '../ui/kit.tsx';

/** The background of a product's box at the till and of its row in the back office. */
export function TonePicker({ value, onChange }: { value: string | null; onChange: (v: string | null) => void }) {
  const dot = 'grid size-11 cursor-pointer place-items-center rounded-lg border has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-[#2f8f7b]';
  return (
    <fieldset><legend className="mb-1 font-medium">Color of the box</legend>
      <div className="flex flex-wrap gap-2">
        <label className={cx('flex min-h-11 cursor-pointer items-center rounded-lg border px-3 has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-[#2f8f7b]', value === null ? 'border-accent bg-accent-wash font-medium' : 'border-line')}><input type="radio" name="tone" className="sr-only" checked={value === null} onChange={() => onChange(null)} />Automatic</label>
        {TONES.map((t) => <label key={t.key} title={t.label} style={{ background: t.color }} className={cx(dot, value === t.key ? 'border-ink shadow-[inset_0_0_0_2px_var(--color-ink)]' : 'border-black/20')}><input type="radio" name="tone" className="sr-only" aria-label={t.label} checked={value === t.key} onChange={() => onChange(t.key)} />{value === t.key && <span aria-hidden className="font-semibold">✓</span>}</label>)}
      </div>
    </fieldset>
  );
}
