import { describe, expect, it } from 'vitest';
import { allocate, cleanBarcode, comboKeyOf, formatMoney, formatScaled, gtinValid, mulDiv, normKey, parseDecimal } from '@pos/contracts';
import { WordIndex, addDays, detectHeader, hasWord, spreadWords, stamp, suggestMapping, taxOf } from '@pos/domain';
import { receiptPdf, visualOrder } from '../../apps/api/src/services/receipts.ts';

const ok = (s: string, d = 2, c: 'dot' | 'comma' = 'dot') => { const r = parseDecimal(s, d, c); return r.ok ? r.value : r.reason; };

describe('receipt text in Urdu', () => {
  it('puts mixed words in reading order', () => {
    expect(visualOrder(['Tea', 'and', 'milk'])).toEqual(['Tea', 'and', 'milk']); expect(visualOrder(['سوتی', 'کرتا'])).toEqual(['کرتا', 'سوتی']);
    expect(visualOrder(['Kurta', 'سوتی', 'کرتا', 'new'])).toEqual(['Kurta', 'کرتا', 'سوتی', 'new']); expect(visualOrder(['شکریہ', 'Thank', 'you'])).toEqual(['Thank', 'you', 'شکریہ']);
  });
  it('embeds a font that has the letters, and only when they are needed', async () => {
    const view = (name: string) => ({ id: 'x', number: 'N-1', lookup: 'R1', at: '2026-01-01T00:00:00.000Z', registerName: 'R', cashierName: 'C', customerName: null, lines: [{ id: 'l', sku: 'S', productName: name, optionText: '', qty: 1, scale: 0, unit: 'piece', unitPriceMinor: 100, grossMinor: 100, discountMinor: 0, note: '', feeMinor: 0, serials: [] }], totals: { grossMinor: 100, discountMinor: 0, netMinor: 100, taxMinor: 0, totalMinor: 100 }, taxLines: [], cashReceivedMinor: null, changeMinor: 0, exchange: null, note: '', store: { name: 'Shop', address: '', phone: '', email: '', registrationFields: [], returnPolicy: '', footer: '', currency: 'PKR', decimals: 2 } }) as never;
    expect((await receiptPdf(view('کڑھائی والا کرتا'), '80', 'Asia/Karachi', false)).includes('NotoNaskhArabic')).toBe(true); expect((await receiptPdf(view('Kurta'), '58', 'Asia/Karachi', false)).includes('NotoNaskhArabic')).toBe(false);
  });
});
describe('money', () => {
  it('reads decimals exactly and refuses what it cannot keep', () => { expect([ok('1590'), ok('1590.5'), ok('0.1'), ok('1,590.00'), ok('1.590,50', 2, 'comma'), ok(' 12 ')]).toEqual([159_000, 159_050, 10, 159_000, 159_050, 1200]); for (const bad of ['1.234', '1e3', 'abc', '--1', '1.2.3', '99999999999999999999']) expect(typeof ok(bad)).toBe('string'); });
  it('formats', () => { expect(formatMoney(4_261_000, 2)).toBe('42,610.00'); expect(formatMoney(-1200, 2)).toBe('-12.00'); expect(formatScaled(1235, 3)).toBe('1.235'); });
  it('rounds half up and never overflows', () => { expect([mulDiv(5, 1, 2), mulDiv(25, 1, 10), mulDiv(24, 1, 10), mulDiv(100_000_000_000, 10_000, 10_000)]).toEqual([3, 3, 2, 100_000_000_000]); });
  it('shares an amount without losing a coin', () => { expect(allocate(100, [10, 10, 10])).toEqual([34, 33, 33]); expect(allocate(0, [1, 2])).toEqual([0, 0]); for (let i = 1; i < 300; i++) { const w = [i, i * 7 % 13, 3, i % 5]; const a = allocate(i * 3, w); expect(a.reduce((x, y) => x + y, 0)).toBe(i * 3); } });
  it('taxes', () => { expect(taxOf(10_000, 'EXCLUSIVE', 1000)).toEqual({ taxMinor: 1000, netMinor: 10_000, totalMinor: 11_000 }); expect(taxOf(11_000, 'INCLUSIVE', 1000)).toEqual({ taxMinor: 1000, netMinor: 10_000, totalMinor: 11_000 }); for (let n = 1; n < 2000; n += 7) { const t = taxOf(n, 'INCLUSIVE', 1700); expect(t.netMinor + t.taxMinor).toBe(n); } });
});
describe('codes and options', () => {
  it('keeps barcode text and compares names loosely', () => { expect(cleanBarcode(' 0000001001\r')).toBe('0000001001'); expect(normKey('  Navy   BLUE ')).toBe(normKey('navy blue')); expect(gtinValid('4006381333931')).toBe(true); expect(gtinValid('4006381333932')).toBe(false); });
  it('gives the same key whatever the option order', () => expect(comboKeyOf({ a: '1', b: '2' })).toBe(comboKeyOf({ b: '2', a: '1' })));
  it('suggests a mapping and finds a header in row 6', () => { expect(suggestMapping(['Colour', 'Colour Code', 'option:Capacity', 'Sale Rate', 'Mystery']).map((c) => c.field)).toEqual(['option:color', 'option:color_code', 'option:capacity', 'price', '']); expect(detectHeader([{ n: 2, c: ['', 'Product catalog import'] }, { n: 6, c: ['', 'product_code', 'sku', 'price'] }])).toBe(6); });
});
describe('business days', () => { it('changes day at local midnight', () => { expect(stamp(new Date('2026-06-30T18:59:59Z'), 'Asia/Karachi').businessDate).toBe('2026-06-30'); expect(stamp(new Date('2026-06-30T19:00:00Z'), 'Asia/Karachi')).toMatchObject({ businessDate: '2026-07-01', offset: '+05:00' }); expect(addDays('2026-02-28', 1)).toBe('2026-03-01'); }); });

describe('Word index', () => {
  const texts = new Map<string, string>(); const idx = new WordIndex(); const put = (id: string, t: string) => { texts.set(id, spreadWords(t)); idx.touch(id); }; const read = (id: string) => texts.get(id)!;
  const slow = (tokens: string[]) => [...texts].filter(([, t]) => tokens.every((x) => hasWord(t, x))).map(([id]) => id); const fast = (tokens: string[]) => { idx.catchUp(read); const c = idx.candidates(tokens, 1e9); return c!.filter((id) => tokens.every((x) => hasWord(read(id), x))); };
  it('finds the same items as reading every one, also after names change', () => {
    const colors = ['Black', 'Blue', 'Navy']; const sizes = ['S', 'M', 'XL']; let n = 0; for (const c of colors) for (const z of sizes) for (const m of ['Cotton', 'Linen']) put(`v${++n}`, `TEE-${c.slice(0, 3)}-${z} 77000${n} Everyday Tee ${c} ${z} ${m}`);
    const asks = [['bl'], ['m'], ['black', 'm'], ['tee', 'lin'], ['nav', 'xl', 'cotton'], ['770001'], ['tee-bla-s'], ['zzz'], ['x'], ['xl', 'xl']]; for (const q of asks) expect(fast(q), q.join(' ')).toEqual(slow(q));
    put('v1', 'NEW-1 Renamed Thing Black'); put('v2', texts.get('v2')!); put('v3', 'TEE-GRN Everyday Tee Green M'); put('v1', 'TEE-BLA-S 770001 Everyday Tee Black S Cotton'); for (const q of [...asks, ['green'], ['renamed'], ['thing', 'black']]) expect(fast(q), q.join(' ')).toEqual(slow(q));
  });
  it('gives up when it would have to check too many', () => { idx.catchUp(read); expect(idx.candidates(['tee'], 3)).toBeNull(); expect(idx.candidates(['tee', '770001'], 20)!.length).toBeLessThan(20); });
});
