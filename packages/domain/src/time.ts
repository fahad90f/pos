export interface Stamp { at: string; businessDate: string; offset: string }
const cache = new Map<string, Intl.DateTimeFormat>();
/** UTC instant -> business date and offset in the store's time zone. The business day turns over at local midnight. */
export function stamp(now: Date, timeZone: string): Stamp {
  let f = cache.get(timeZone);
  if (!f) cache.set(timeZone, (f = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', timeZoneName: 'longOffset' })));
  const p = Object.fromEntries(f.formatToParts(now).map((x) => [x.type, x.value]));
  return { at: now.toISOString(), businessDate: `${p.year}-${p.month}-${p.day}`, offset: (p.timeZoneName ?? 'GMT').replace('GMT', '') || '+00:00' };
}
export const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
