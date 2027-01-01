import { TONES } from '@pos/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Server, uid, type Client } from '../support/server.ts';

const M = 100;
describe('Groups, box colors and quick colors', () => {
  const s = new Server(); let a: Client; let sh: any; const ids: Record<string, string> = {};
  const make = async (o: { code: string; [k: string]: unknown }) => (ids[o.code] = (await a.ok(a.post('/products', { attributes: [], ...o }, uid()))).id as string);
  const cards = async (q = '') => (await a.ok(a.get(`/catalog/search?pageSize=50${q}`))).items as any[];
  const edit = async (code: string, patch: object) => { const p = await a.ok(a.get(`/products/${ids[code]}`)); return a.patch(`/products/${ids[code]}`, { ...patch, expectedVersion: p.version }); };
  beforeAll(async () => {
    await s.start(); a = await s.setup(); sh = await a.openShift();
    for (const [n, price, qty] of [[10, 30, 0], [5, 20, 4], [3, 10, 7]] as const) await make({ code: `SEQ-${n}`, name: `Sequins ${n}mm`, category: 'Sequins', basePriceMinor: price * M, group: 'Sequence', variants: [{ sku: `SEQ-${n}`, options: {}, openingQty: qty }] });
    await make({ code: 'OIL', name: 'Oil', category: 'Parts', basePriceMinor: 400 * M, variants: [{ sku: 'OIL', options: {}, openingQty: 5 }] });
  }); afterAll(() => s.destroy());

  it('products of one group share a card that opens to show them, sizes in order', async () => {
    const all = await cards(); expect(all.map((c) => c.name)).toEqual(['Oil', 'Sequence']); expect(all[0]).toMatchObject({ group: null, only: { sku: 'OIL' } });
    expect(all[1]).toMatchObject({ productId: 'group:SEQUENCE', group: { products: 3, names: ['Sequins 3mm', 'Sequins 5mm', 'Sequins 10mm'] }, minPrice: 10 * M, maxPrice: 30 * M, stock: 11, only: null });
    const inside = await cards('&group=sequence'); expect(inside.map((c) => [c.name, c.only?.sku, c.group])).toEqual([['Sequins 3mm', 'SEQ-3', null], ['Sequins 5mm', 'SEQ-5', null], ['Sequins 10mm', 'SEQ-10', null]]); expect(await cards('&group=nothing')).toEqual([]);
  });
  it('searching, or a category that holds nothing but one group, shows the products at once', async () => {
    expect((await cards('&q=5mm')).map((c) => c.name)).toEqual(['Sequins 5mm']); expect((await cards('&q=sequence')).length).toBe(3); const home = await a.ok(a.get('/catalog/home')); const cat = home.categories.find((c: any) => c.name === 'Sequins').id;
    expect((await cards(`&categoryId=${cat}`)).map((c) => c.name)).toEqual(['Sequins 3mm', 'Sequins 5mm', 'Sequins 10mm']);
  });
  it('a group of one is an ordinary card, and a product can leave its group', async () => {
    await a.ok(edit('OIL', { group: '  Machine   oils ' })); expect((await cards()).map((c) => c.name)).toEqual(['Oil', 'Sequence']); expect((await a.ok(a.get('/lookups'))).groups).toEqual(['Machine oils', 'Sequence']);
    await a.ok(edit('OIL', { group: '' })); expect((await a.ok(a.get(`/products/${ids.OIL}`))).group).toBeNull(); expect((await a.ok(a.get('/products'))).items.map((p: any) => p.group).sort()).toEqual(['', 'Sequence', 'Sequence', 'Sequence']); expect((await edit('OIL', { group: 'x'.repeat(61) })).status).toBe(422);
  });
  it('every box has a color of its own, until somebody chooses one', async () => {
    const rows = async () => Object.fromEntries((await a.ok(a.get('/products'))).items.map((p: any) => [p.code, p.tone])); const was = await rows(); expect(new Set(Object.values(was)).size).toBe(4); for (const t of Object.values(was)) expect(TONES.map((x) => x.key)).toContain(t);
    await a.ok(edit('OIL', { tone: 'coral' })); expect(await rows()).toEqual({ ...was, OIL: 'coral' }); expect((await cards()).find((c) => c.name === 'Oil').tone).toBe('coral'); expect((await edit('OIL', { tone: 'url(x)' })).status).toBe(422); await a.ok(edit('OIL', { tone: null })); expect(await rows()).toEqual(was);
  });
  it('colors are added with what they look like, and a color that has a look keeps it', async () => {
    await make({ code: 'POLY', name: 'Polyester thread', unit: 'kg', basePriceMinor: 900 * M, attributes: [{ key: 'color', label: 'Color' }], variants: [{ options: { color: 'Light Brown' }, openingQty: 0 }] });
    const add = (colors: [string, string, number, number | null][]) => a.post(`/products/${ids.POLY}/variants`, { swatches: { color: Object.fromEntries(colors.map(([n, c]) => [n, c])) }, variants: colors.map(([color, , openingQty, priceMinor]) => ({ options: { color }, openingQty, priceMinor })) }, uid());
    await a.ok(add([['Brown', '#7B4A2B', 2500, null], ['White', '#ffffff', 1000, 950 * M]])); const look = async () => (await a.ok(a.get(`/products/${ids.POLY}`))).attributes[0].values.map((v: any) => [v.label, v.swatch]); expect(await look()).toEqual([['Light Brown', null], ['Brown', '#7b4a2b'], ['White', '#ffffff']]);
    expect((await a.ok(a.get('/products?q=POLY'))).items[0]).toMatchObject({ stock: 3500, unit: 'kg', scale: 3 });
    await make({ code: 'POLY2', name: 'Other', attributes: [{ key: 'color', label: 'Color' }] }); ids.POLY = ids.POLY2!; await a.ok(add([['brown', '#000000', 0, null]])); expect(await look()).toEqual([['Brown', '#7b4a2b']]); expect((await add([['Red', 'red', 0, null]])).status).toBe(422);
  });
  it('is sold by weight, also less than a kilogram', async () => {
    const rows = (await a.ok(a.post('/variants/query', { filter: { q: 'polyester brown' } }))).items; const v = rows.find((x: any) => x.optionText === 'Brown'); const r = (await a.ok(a.sell(a.cart([{ variantId: v.id, qty: 250 }]), sh.id))).receipt; expect(r.totals.totalMinor).toBe(22_500); expect(r.lines[0]).toMatchObject({ unit: 'kg', qty: 250, scale: 3 });
  });
  it('a product without options gets colors without losing what it has', async () => {
    await a.ok(a.post(`/products/${ids.OIL}/dimensions`, { attributes: [{ key: 'color', label: 'Color' }], fill: { color: 'White' }, commit: true })); await a.ok(a.post(`/products/${ids.OIL}/variants`, { variants: [{ options: { color: 'Yellow' }, openingQty: 3 }] }, uid())); expect((await a.scan('OIL'))).toMatchObject({ available: 5, optionText: 'White' }); expect((await a.ok(a.get(`/products/${ids.OIL}`))).stats).toMatchObject({ variants: 2, stock: 8 });
  });
  it('a copy of a product keeps the group and the color', async () => { const { id } = await a.ok(a.post(`/products/${ids['SEQ-3']}/duplicate`, { code: 'SEQ-7', name: 'Sequins 7mm' }, uid())); expect(await a.ok(a.get(`/products/${id}`))).toMatchObject({ group: 'Sequence', draft: true }); expect((await cards()).find((c) => c.group).group.products).toBe(3); });
});
