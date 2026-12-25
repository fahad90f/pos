/** Display text: trimmed, NFC, single spaces. */
export const cleanText = (s: string) => s.normalize('NFC').replace(/\s+/g, ' ').trim();
/** Match key for product codes, SKUs, option labels and usernames. */
export const normKey = (s: string) => s.normalize('NFKC').replace(/\s+/g, ' ').trim().toUpperCase();
/** Barcodes are exact strings. Only surrounding whitespace / control characters are removed. */
// oxlint-disable-next-line no-control-regex
export const cleanBarcode = (s: string) => s.replace(/^[\s\u0000-\u001f]+|[\s\u0000-\u001f]+$/g, '');
export const slugCode = (s: string) =>
  s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-+|-+$/g, '');

/** Collision-safe identity of a variant inside its family. */
export const comboKeyOf = (options: Record<string, string>) =>
  JSON.stringify(Object.entries(options).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

export function gtinValid(code: string): boolean {
  if (!/^(\d{8}|\d{12,14})$/.test(code)) return false;
  const d = [...code].map(Number);
  const check = d.pop()!;
  const sum = d.reverse().reduce((a, n, i) => a + n * (i % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === check;
}

/** Canonical JSON (sorted keys) for digests. */
export function canonicalJson(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  if (Array.isArray(v)) return `[${v.map((x) => canonicalJson(x === undefined ? null : x)).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(',')}}`;
}
