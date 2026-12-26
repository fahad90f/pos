import type { CartInput, CustomerBrief, Quote, ReceiptView, VariantBrief } from '@pos/contracts';
import { mulDiv } from '@pos/contracts';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, newKey } from '../lib/api.ts';
import { plural, qty as showQty } from '../lib/format.ts';
import { useGet } from '../lib/query.ts';
import { useCan, useMe } from '../lib/session.tsx';
import { toast } from '../ui/kit.tsx';

export type Discount = { type: 'PERCENT' | 'FIXED'; value: number } | null;
export interface Line { lineId: string; item: VariantBrief; qty: number; note: string; feeMinor: number; discount: Discount; overrideMinor: number | null; serials: string[]; /** Counted in full boxes. The quantity itself always stays in single units. */ box?: boolean }
export type Customer = CustomerBrief;
/** The customer as they stand now. What they owe can change on another register while they are in this cart. */
export const useCustomerNow = (c: Customer | null | undefined) => { const can = useCan(); return useGet<Customer>(c && can('credit.use') ? `/customers/${c.id}/brief` : null, ['receivables', 'customers', 'settings'], { keep: false }).data ?? c; };
export interface ReturnPick { saleLineId: string; qty: number; disposition: 'sellable' | 'damaged' | 'quarantine'; serials: string[] }
export interface Exchange { sale: ReceiptView; lines: ReturnPick[]; reason: string; creditMinor: number; /** Whose receipt it is, when that is known. */ customer: Customer | null; /** Set when an admin must approve the return part. */ approval: { subject: string; text: string } | null }
export interface CartState { lines: Line[]; customer: Customer | null; coupon: string; orderDiscount: Discount; reason: string; note: string; hold: { id: string; ref: string; nickname: string } | null; /** What changed since the cart was held, shown until dismissed. */ resumed: string[]; exchange: Exchange | null; /** Set when the cart was started from this customer's khata, so the payment screen opens on Khata. */ khataFor: string | null }
export type ServerQuote = Quote & { quoteId: string; expiresAt: string };
export interface Finished { receipt: ReceiptView; exchange: { differenceMinor: number } | null }

const EMPTY: CartState = { lines: [], customer: null, coupon: '', orderDiscount: null, reason: '', note: '', hold: null, resumed: [], exchange: null, khataFor: null };
export const toInput = (c: CartState): CartInput => ({
  lines: c.lines.map((l) => ({ lineId: l.lineId, variantId: l.item.id, qty: l.qty, note: l.note, feeMinor: l.feeMinor, discount: l.discount, overrideMinor: l.overrideMinor, serials: l.serials, box: !!l.box })),
  customerId: c.customer?.id ?? null, coupon: c.coupon || null, orderDiscount: c.orderDiscount, reason: c.reason, note: c.note,
});
export type AddResult = { ok: true; line: Line } | { ok: false; why: 'sold-out' | 'not-enough' | 'inactive'; message: string };
interface TillApi {
  cart: CartState; set: (patch: Partial<CartState>) => void; setLine: (id: string, patch: Partial<Line>) => void; removeLine: (id: string) => void; clear: () => void;
  add: (item: VariantBrief, qty?: number, serials?: string[], box?: boolean) => AddResult;
  quote: UseQueryResult<ServerQuote>; /** The quote matches exactly what is in the cart. */ current: boolean; lastLine: string | null;
  finished: Finished | null; finish: (f: Finished | null) => void;
}
const Ctx = createContext<TillApi>(null!);
export const useTill = () => useContext(Ctx);

// Only what is needed to rebuild the lines. Customer details and notes are never kept in the browser.
const draftKey = (user: string) => `pos.draft.${user}`;
const readDraft = (user: string): CartState => { try { const d = JSON.parse(sessionStorage.getItem(draftKey(user)) ?? 'null') as Partial<CartState> | null; return d?.lines?.length ? { ...EMPTY, lines: d.lines, orderDiscount: d.orderDiscount ?? null, coupon: d.coupon ?? '', hold: d.hold ?? null } : EMPTY; } catch { return EMPTY; } };

export function TillProvider({ children }: { children: ReactNode }) {
  const me = useMe(); const user = me.user.id;
  const [cart, setCart] = useState<CartState>(() => readDraft(user));
  const [finished, finish] = useState<Finished | null>(null);
  const [lastLine, setLast] = useState<string | null>(null);
  // Scans can arrive faster than React draws, so decisions read this copy.
  const now = useRef(cart); const update = useCallback((fn: (c: CartState) => CartState) => { now.current = fn(now.current); setCart(now.current); }, []);
  useEffect(() => {
    const k = draftKey(user); if (!cart.lines.length || cart.exchange) { sessionStorage.removeItem(k); return; }
    sessionStorage.setItem(k, JSON.stringify({ lines: cart.lines.map((l) => ({ ...l, note: '' })), orderDiscount: cart.orderDiscount, coupon: cart.coupon, hold: cart.hold ? { ...cart.hold, nickname: '' } : null }));
  }, [cart, user]);

  const input = useMemo(() => JSON.stringify({ cart: toInput(cart), holdId: cart.hold?.id ?? null }), [cart]);
  const quote = useQuery<ServerQuote>({
    queryKey: ['quote', input], enabled: cart.lines.length > 0 && !!me.register, meta: { topics: ['variants', 'balances', 'promotions', 'settings', 'products'] }, placeholderData: (p) => p, staleTime: 60_000, gcTime: 60_000, retry: false,
    queryFn: ({ signal }) => api.post<ServerQuote>('/quotes', JSON.parse(input), { signal }),
  });
  const current = !!quote.data && !quote.isPlaceholderData && !quote.isError;

  // Another register may have sold an item: refresh what this cart shows without touching its lines.
  const shown = quote.data; useEffect(() => { if (!shown || !current) return; const short = new Map(shown.shortages.map((s) => [s.variantId, s.available])); if (!short.size) return; update((c) => (c.lines.some((l) => short.has(l.item.id) && short.get(l.item.id) !== l.item.available) ? { ...c, lines: c.lines.map((l) => (short.has(l.item.id) ? { ...l, item: { ...l.item, available: short.get(l.item.id)! } } : l)) } : c)); }, [shown, current, update]);

  const value = useMemo<TillApi>(() => {
    const set = (patch: Partial<CartState>) => update((c) => ({ ...c, ...patch }));
    const setLine = (id: string, patch: Partial<Line>) => { setLast(id); update((c) => ({ ...c, lines: c.lines.map((l) => (l.lineId === id ? { ...l, ...patch } : l)) })); };
    return {
      cart, set, setLine, quote, current, lastLine, finished, finish,
      removeLine: (id) => { const at = now.current.lines.findIndex((l) => l.lineId === id); const gone = now.current.lines[at]; if (!gone) return; update((c) => ({ ...c, lines: c.lines.filter((l) => l.lineId !== id) })); toast(`${gone.item.sku} removed.`, 'info', { label: 'Undo', run: () => update((c) => ({ ...c, lines: [...c.lines.slice(0, at), gone, ...c.lines.slice(at)] })) }); },
      clear: () => { update(() => EMPTY); setLast(null); },
      add: (item, qty, serials = [], box = false) => {
        const inBox = box ? item.boxQty : null; qty ??= inBox ?? 10 ** item.scale;
        if (!item.active) return { ok: false, why: 'inactive', message: `${item.productName} (${item.sku}) is not available for sale.` };
        const c = now.current; const have = c.lines.filter((l) => l.item.id === item.id).reduce((a, l) => a + l.qty, 0);
        if (item.available <= 0) return { ok: false, why: 'sold-out', message: `${item.productName} ${item.optionText} (${item.sku}) is sold out here.` };
        if (have + qty > item.available) return { ok: false, why: 'not-enough', message: `Only ${showQty(item.available, item.scale)} of ${item.sku} available${have ? `, and ${showQty(have, item.scale)} already in the cart` : ''}.` };
        // Identical plain lines are combined. Lines with their own discount, price, note or serials stay apart.
        const same = item.tracking === 'SERIAL' ? undefined : c.lines.find((l) => l.item.id === item.id && !l.discount && l.overrideMinor === null && !l.feeMinor && !l.note && !!l.box === !!inBox);
        const line: Line = same ? { ...same, item, qty: same.qty + qty } : { lineId: newKey(), item, qty, note: '', feeMinor: 0, discount: null, overrideMinor: null, serials, ...(inBox ? { box: true } : {}) };
        update((x) => ({ ...x, lines: same ? x.lines.map((l) => (l.lineId === same.lineId ? line : l)) : [...x.lines, line] })); setLast(line.lineId); finish(null); return { ok: true, line };
      },
    };
  }, [cart, quote, current, lastLine, finished, update]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** What one full box costs at this price. */
export const boxPrice = (item: VariantBrief, eachMinor = item.priceMinor) => mulDiv(eachMinor, item.boxQty ?? 0, 10 ** item.scale);
/** "24 (2 boxes)" for an item sold by the box, or just the quantity. */
export const amountText = (l: Pick<Line, 'item' | 'qty' | 'box'>) => (l.box && l.item.boxQty ? `${plural(l.qty / l.item.boxQty, 'box', 'boxes')} (${showQty(l.qty, l.item.scale)})` : showQty(l.qty, l.item.scale));

/* ---------- Sound ---------- */
let audio: AudioContext | null = null;
export function beep(good: boolean, on: boolean) {
  if (!on) return;
  try {
    audio ??= new AudioContext(); const t = audio.currentTime;
    for (const [at, hz, len] of good ? [[0, 1150, 0.07]] : [[0, 260, 0.13], [0.18, 200, 0.2]]) { const o = audio.createOscillator(); const g = audio.createGain(); o.type = good ? 'sine' : 'square'; o.frequency.value = hz!; g.gain.setValueAtTime(good ? 0.12 : 0.06, t + at!); g.gain.exponentialRampToValueAtTime(0.0001, t + at! + len!); o.connect(g).connect(audio.destination); o.start(t + at!); o.stop(t + at! + len!); }
  } catch { /* Sound is a bonus; the message on screen says the same. */ }
}
/**
 * A barcode scanner types very fast and ends with Enter. Inside a payment screen that Enter must never press a button.
 * Returns a capture handler that swallows such bursts.
 */
export function useScanGuard(onScan: () => void) {
  const keys = useRef<number[]>([]);
  return useCallback((e: React.KeyboardEvent) => {
    const t = performance.now(); if (e.key.length === 1 && !e.ctrlKey && !e.metaKey) { keys.current = [...keys.current.filter((x) => t - x < 400), t]; return; }
    if ((e.key === 'Enter' || e.key === 'Tab') && keys.current.filter((x) => t - x < 400).length >= 5) { e.preventDefault(); e.stopPropagation(); keys.current = []; onScan(); }
  }, [onScan]);
}
