import { toneColor, type AdminProductRow, type AdminVariantRow, type Page as PageOf } from '@pos/contracts';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { api, qs } from '../lib/api.ts';
import { count, money, priceRange, qty } from '../lib/format.ts';
import { useGet } from '../lib/query.ts';
import { Badge, Button, Empty, Loaded, Segments, Spinner, Thumb, cx } from '../ui/kit.tsx';
import { Pager, Table, type Col } from '../ui/table.tsx';
import { ColumnMenu, ExportMenu, LocationSelect, Menu, MenuItem, Page, SavedViews, SearchBox, Select, named, useFilters, useHome, useLookups, usePref } from './common.tsx';
import { VariantGrid } from './grid.tsx';

const KEYS = ['view', 'q', 'status', 'categoryId', 'brandId', 'stock', 'sort', 'dir', 'locationId'];
const COLS: [string, string][] = [['category', 'Category'], ['brand', 'Brand'], ['items', 'Items on sale'], ['price', 'Price'], ['stock', 'Stock'], ['low', 'Low items'], ['state', 'State']];

/** One catalog, two ways to look at it: families with their items folded in, or every item in a grid. */
export function Products() {
  const f = useFilters(); const nav = useNavigate(); const lk = useLookups(); const home = useHome(); const view = f.get('view', 'products') as 'products' | 'items'; const loc = f.get('locationId') || home; const status = f.get('status', 'active'); const stock = f.get('stock', 'all'); const dir = (f.get('dir', 'asc') === 'desc' ? 'desc' : 'asc') as 'asc' | 'desc';
  const filtered = ['q', 'categoryId', 'brandId', 'stock', 'status'].some((k) => f.get(k)); const params = { q: f.get('q'), status, categoryId: f.get('categoryId'), brandId: f.get('brandId'), stock };
  return (
    <Page title="Products" actions={<><ExportMenu path="/exports/catalog" params={{ ...params, status: status === 'draft' ? 'all' : status }} /><Menu label="More"><MenuItem onClick={() => void nav('/admin/imports/new')}>Import a spreadsheet</MenuItem><MenuItem onClick={() => void nav('/admin/lists')}>Options, categories and brands</MenuItem><MenuItem onClick={() => void nav('/admin/labels')}>Print labels</MenuItem></Menu><Button look="main" onClick={() => void nav('/admin/products/new')}>Add a product</Button></>}>
      <div className="flex flex-wrap items-end gap-3">
        <SearchBox value={f.get('q')} onChange={(v) => f.set({ q: v })} placeholder="Name, code, SKU, barcode, brand or option" />
        <Select label="Status" value={status} onChange={(v) => f.set({ status: v === 'active' ? null : v })} options={[['active', 'On sale'], ...(view === 'products' ? [['draft', 'Drafts'] as [string, string]] : []), ['archived', 'Archived'], ['all', 'All']]} />
        <Select label="Category" any="All" value={f.get('categoryId')} onChange={(v) => f.set({ categoryId: v })} options={named(lk?.categories)} /><Select label="Brand" any="All" value={f.get('brandId')} onChange={(v) => f.set({ brandId: v })} options={named(lk?.brands)} />
        <Select label="Stock" value={stock} onChange={(v) => f.set({ stock: v === 'all' ? null : v })} options={[['all', 'Any'], ['in', 'In stock'], ['low', 'Low'], ['out', 'Sold out']]} /><LocationSelect value={loc} onChange={(v) => f.set({ locationId: v })} /><SavedViews prefKey="products" keys={KEYS} />
      </div>
      <Segments label="Show" value={view} onChange={(v) => f.set({ view: v === 'products' ? null : v, sort: null, dir: null, status: v === 'items' && status === 'draft' ? null : f.get('status') })} options={[['products', 'Products'], ['items', 'Every item']]} />
      {view === 'items' ? <VariantGrid loc={loc} filter={{ q: f.get('q'), status: status as 'active', stock, ...(f.get('categoryId') ? { categoryId: f.get('categoryId') } : {}), ...(f.get('brandId') ? { brandId: f.get('brandId') } : {}) }} sort={f.get('sort', 'product')} dir={dir} onSort={(sort, d) => f.set({ sort, dir: d })} /> : <Families params={params} loc={loc} filtered={filtered} dir={dir} />}
    </Page>
  );
}
function Families({ params, loc, filtered, dir }: { params: Record<string, string>; loc: string; filtered: boolean; dir: 'asc' | 'desc' }) {
  const f = useFilters(); const nav = useNavigate(); const sort = f.get('sort', 'name'); const [shown, setShown] = usePref<string[]>('products.cols', COLS.map((c) => c[0])); const q = useGet<PageOf<AdminProductRow>>(`/products${qs({ ...params, sort, dir, locationId: loc, page: f.page, pageSize: 50 })}`, ['products', 'variants', 'balances', 'categories', 'brands']);
  const cols: Col<AdminProductRow>[] = [
    { key: 'name', label: 'Product', sort: 'name', cell: (p) => <span className="flex items-center gap-3"><Thumb id={p.imageId} name={p.name} size={36} /><span className="min-w-0"><span className="block break-words">{p.name}</span><span className="block text-soft no-underline"><span className="code">{p.code}</span>{p.group && `, in ${p.group}`}</span></span></span> },
    { key: 'category', label: 'Category', sort: 'category', cell: (p) => p.category }, { key: 'brand', label: 'Brand', sort: 'brand', cell: (p) => p.brand },
    { key: 'items', label: 'Items on sale', sort: 'activeVariants', num: true, cell: (p) => (p.activeVariants === p.variants ? count(p.variants) : `${count(p.activeVariants)} of ${count(p.variants)}`) },
    { key: 'price', label: 'Price', sort: 'minPrice', num: true, cell: (p) => priceRange(p.minPrice, p.maxPrice) }, { key: 'stock', label: 'Stock', sort: 'stock', num: true, cell: (p) => <span className={p.stock <= 0 && p.active && !p.draft ? 'font-semibold text-bad' : ''}>{qty(p.stock, p.scale)}{p.scale ? ` ${p.unit}` : ''}</span> }, { key: 'low', label: 'Low items', sort: 'low', num: true, cell: (p) => (p.low ? <span className="font-semibold text-warn">{count(p.low)}</span> : '') },
    { key: 'state', label: 'State', cell: (p) => (p.draft ? <Badge tone="warn">Draft</Badge> : !p.active ? <Badge>Archived</Badge> : p.favorite ? <Badge tone="ok">Favorite</Badge> : null) },
  ];
  return (
    <section className="panel"><div className="flex justify-end border-b border-line px-3 py-2"><ColumnMenu all={COLS} shown={shown} onChange={setShown} /></div>
      <Loaded q={q}>{(r) => <><Table caption="Products" rows={r.items} id={(p) => p.id} label={(p) => p.name} tint={(p) => toneColor(p.tone)} onOpen={(p) => void nav(`/admin/products/${p.id}`)} sort={{ by: sort, dir }} onSort={(by, d) => f.set({ sort: by, dir: d })} cols={cols.filter((c) => c.key === 'name' || shown.includes(c.key))} detail={(p) => <Inside p={p} loc={loc} q={params.q ?? ''} stock={params.stock ?? 'all'} />}
        empty={filtered ? <Empty title="No product matches">Try fewer words or clear a filter.</Empty> : <Empty title="No products yet"><span className="block">Import a spreadsheet to add many at once, or add the first product by hand.</span><Button className="mt-3" look="main" onClick={() => void nav('/admin/imports/new')}>Import a spreadsheet</Button></Empty>} />{r.total > 0 && <Pager {...r} onPage={(p) => f.set({ page: p })} noun="products" />}</>}</Loaded></section>
  );
}
/** The first items of a family, shown under its row. The full list opens in the product. */
function Inside({ p, loc, q, stock }: { p: AdminProductRow; loc: string; q: string; stock: string }) {
  const nav = useNavigate(); const ask = (text: string) => api.post<PageOf<AdminVariantRow>>('/variants/query', { filter: { productId: p.id, status: 'all', stock, ...(text ? { q: text } : {}) }, locationId: loc, pageSize: 12 });
  // Words that only match the product itself, such as its brand, would hide every item, so then all of them are shown.
  const r = useQuery({ queryKey: ['/variants/query', 'inside', p.id, loc, q, stock], queryFn: async () => { const hit = await ask(q); return hit.total || !q ? hit : ask(''); }, meta: { topics: ['variants', 'balances', 'products'] } });
  if (!r.data) return <Spinner />;
  return <div className="py-1 pr-3 pl-12"><Table caption={`Items of ${p.name}`} rows={r.data.items} id={(v) => v.id} onOpen={(v) => void nav(`/admin/items/${v.id}`)} empty="No items yet" cols={[{ key: 's', label: 'SKU', cell: (v) => <span className="code">{v.sku}</span> }, { key: 'o', label: 'Options', cell: (v) => v.optionText }, { key: 'p', label: 'Price', num: true, cell: (v) => money(v.priceMinor) }, { key: 'q', label: 'Sellable', num: true, cell: (v) => <span className={cx(v.stock <= 0 && 'font-semibold text-bad')}>{qty(v.stock, v.scale)}</span> }, { key: 'a', label: '', cell: (v) => (v.active ? null : <Badge>Archived</Badge>) }]} /><p className="px-3 pb-2">{r.data.total > r.data.items.length && <span className="mr-3 text-soft">{count(r.data.items.length)} of {count(r.data.total)} shown.</span>}<Button small look="quiet" onClick={() => void nav(`/admin/products/${p.id}?tab=items`)}>Open all items</Button></p></div>;
}
