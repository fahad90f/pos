import { formatMoney, formatQty, type PublicConfig } from '@pos/contracts';

let conf: PublicConfig | null = null;
/** Set once the session is known, before anything that shows money is drawn. */
export const setFormat = (c: PublicConfig) => { conf = c; };
export const decimals = () => conf?.currency.decimals ?? 2;
export const currency = () => conf?.currency.symbol || conf?.currency.code || '';
export const money = (minor: number | null | undefined) => (minor === null || minor === undefined ? '–' : formatMoney(minor, decimals()));
export const cash = (minor: number) => `${currency()} ${formatMoney(minor, decimals())}`;
/** "1,590.00" or "1,590.00 – 1,850.00" */
export const priceRange = (min: number | null, max: number | null) => (min === null ? '–' : min === max || max === null ? money(min) : `${money(min)} – ${money(max)}`);
export const qty = (n: number, scale = 0) => formatQty(n, scale).replace(/\B(?=(\d{3})+(?!\d)(?=\.|$))/g, ',');
export const count = (n: number) => n.toLocaleString('en');
export const plural = (n: number, one: string, many = `${one}s`) => `${count(n)} ${n === 1 ? one : many}`;
export const percent = (bps: number) => `${(bps / 100).toLocaleString('en', { maximumFractionDigits: 2 })}%`;
const zone = () => ({ timeZone: conf?.timeZone ?? 'UTC' });
export const dateTime = (iso: string | null | undefined) => (iso ? new Intl.DateTimeFormat('en-GB', { ...zone(), day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(iso)) : '–');
export const timeOnly = (iso: string) => new Intl.DateTimeFormat('en-GB', { ...zone(), hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
/** Business dates are already local, so they are shown without converting. */
export const day = (d: string | null | undefined) => (d ? new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(`${d.slice(0, 10)}T00:00:00Z`)) : '–');
export const today = () => new Intl.DateTimeFormat('en-CA', zone()).format(new Date());
export const shiftDay = (d: string, n: number) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
export const bytes = (n: number) => (n < 1024 ** 2 ? `${Math.max(1, Math.round(n / 1024))} KB` : n < 1024 ** 3 ? `${(n / 1024 ** 2).toFixed(1)} MB` : `${(n / 1024 ** 3).toFixed(1)} GB`);
