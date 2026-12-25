/**
 * Exact money and quantity arithmetic.
 * Money is always an integer number of minor units (PKR 1,590.00 === 159000).
 * Quantities are integers scaled by the unit's `scale` (1.250 kg === 1250 when scale is 3).
 */
export const MAX_MINOR = 1_000_000_000_000_00; // one trillion major units, far below 2^53

export type DecimalConvention = 'dot' | 'comma';
export type ParseResult = { ok: true; value: number } | { ok: false; reason: string };

/** Strict decimal parser. Never rounds: excess precision is an error. */
export function parseDecimal(input: string, scale: number, convention: DecimalConvention = 'dot'): ParseResult {
  let s = input.trim();
  if (s === '') return { ok: false, reason: 'is empty' };
  if (/^[+-]?\d+(?:[.,]\d+)?[eE][+-]?\d+$/.test(s)) return { ok: false, reason: 'uses scientific notation' };
  const thousands = convention === 'dot' ? ',' : '.';
  const point = convention === 'dot' ? '.' : ',';
  if (s.includes(thousands)) {
    const esc = thousands === '.' ? '\\.' : ',';
    const escPoint = point === '.' ? '\\.' : ',';
    if (!new RegExp(`^[+-]?\\d{1,3}(?:${esc}\\d{3})+(?:${escPoint}\\d+)?$`).test(s)) return { ok: false, reason: 'is not a valid number' };
    s = s.split(thousands).join('');
  }
  if (point === ',') s = s.replace(',', '.');
  const m = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(s);
  if (!m) return { ok: false, reason: 'is not a valid number' };
  const frac = (m[3] ?? '').replace(/0+$/, '');
  if (frac.length > scale) return { ok: false, reason: scale === 0 ? 'must be a whole number' : `has more than ${scale} decimal places` };
  const digits = BigInt(m[2]! + frac.padEnd(scale, '0'));
  if (digits > BigInt(MAX_MINOR)) return { ok: false, reason: 'is too large' };
  const n = Number(digits);
  return { ok: true, value: m[1] === '-' && n !== 0 ? -n : n };
}

export function formatScaled(value: number, scale: number): string {
  const neg = value < 0;
  const s = String(Math.abs(value)).padStart(scale + 1, '0');
  const whole = scale ? s.slice(0, -scale) : s;
  const frac = scale ? s.slice(-scale) : '';
  return `${neg ? '-' : ''}${whole}${frac ? `.${frac}` : ''}`;
}

/** 159000 -> "1,590.00" */
export function formatMoney(minor: number, decimals = 2): string {
  const [w, f] = formatScaled(minor, decimals).split('.');
  const neg = w!.startsWith('-');
  const g = (neg ? w!.slice(1) : w!).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${neg ? '-' : ''}${g}${f ? `.${f}` : ''}`;
}

/** Quantity without trailing zeros: 1250 @3 -> "1.25" */
export function formatQty(q: number, scale = 0): string {
  const s = formatScaled(q, scale);
  return scale ? s.replace(/\.?0+$/, '') : s;
}

/** round-half-up (away from zero) of a*b/c using exact integer arithmetic. */
export function mulDiv(a: number, b: number, c: number): number {
  if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b) || !Number.isSafeInteger(c) || c === 0) throw new RangeError('unsafe arithmetic');
  let n = BigInt(a) * BigInt(b);
  let d = BigInt(c);
  if (d < 0n) { n = -n; d = -d; }
  const neg = n < 0n;
  if (neg) n = -n;
  const q = Number((2n * n + d) / (2n * d));
  if (!Number.isSafeInteger(q)) throw new RangeError('amount exceeds safe range');
  return neg && q !== 0 ? -q : q;
}

/**
 * Split `total` over `weights` by largest remainder. Ties go to the earlier entry,
 * so callers pass weights in stable line-ID order. The parts always sum to `total`.
 */
export function allocate(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + BigInt(b), 0n);
  if (total === 0 || sum === 0n) return weights.map(() => 0);
  const t = BigInt(total);
  const parts = weights.map((w, i) => ({ i, q: (t * BigInt(w)) / sum, r: (t * BigInt(w)) % sum }));
  let left = Number(t - parts.reduce((a, p) => a + p.q, 0n));
  const out = parts.map((p) => Number(p.q));
  for (const p of [...parts].sort((a, b) => (a.r === b.r ? a.i - b.i : a.r > b.r ? -1 : 1))) {
    if (left <= 0) break;
    if (p.r === 0n) continue;
    out[p.i]! += 1;
    left -= 1;
  }
  return out;
}

export function addSafe(...xs: number[]): number {
  let t = 0;
  for (const x of xs) t += x;
  if (!Number.isSafeInteger(t)) throw new RangeError('amount exceeds safe range');
  return t;
}
