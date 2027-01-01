import { toneColor, type CatalogCard, type Page, type VariantBrief } from '@pos/contracts';
import { ArrowLeft, Barcode, Search, ShoppingCart, Star, Tag, X } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { ApiError, api, qs } from '../lib/api.ts';
import { cash, plural, priceRange, qty } from '../lib/format.ts';
import { useDebounced, useGet } from '../lib/query.ts';
import { useMe, useSession } from '../lib/session.tsx';
import { Pager } from '../ui/table.tsx';
import { Button, Empty, Loaded, Thumb, ask, cx, toast } from '../ui/kit.tsx';
import { CartPane, Key } from './Cart.tsx';
import { PayDialog } from './Pay.tsx';
import { VariantPicker } from './Picker.tsx';
import { CustomerDialog, HelpDialog, HoldDialog, HoldsDialog, PriceCheck, ReviewDialog, SerialDialog } from './dialogs.tsx';
import { amountText, beep, useTill } from './state.tsx';

export type Open = 'pay' | 'customer' | 'hold' | 'holds' | 'price' | 'help' | null;
type Heard = { tone: 'ok' | 'bad' | 'busy'; text: string; code?: string };
const editable = (el: Element | null) => !!el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName);
const anyDialog = () => !!document.querySelector('dialog[open]');

export function Sell({ open, setOpen }: { open: Open; setOpen: (o: Open) => void }) {
  const t = useTill(); const me = useMe(); const { online } = useSession(); const nav = useNavigate(); const { scanner, shortcuts } = me.config;
  const [scan, setScan] = useState(''); const [heard, setHeard] = useState<Heard | null>(null); const [review, setReview] = useState<string | null>(null);
  const [text, setText] = useState(''); const [filter, setFilter] = useState(''); const [page, setPage] = useState(1); const [group, setGroup] = useState('');
  const [family, setFamily] = useState<CatalogCard | null>(null); const [serial, setSerial] = useState<VariantBrief | null>(null); const [showCart, setShowCart] = useState(false);
  const scanBox = useRef<HTMLInputElement>(null); const searchBox = useRef<HTMLInputElement>(null); const grid = useRef<HTMLDivElement>(null);

  const focusScan = useCallback(() => { if (matchMedia('(pointer: fine)').matches && !anyDialog()) scanBox.current?.focus({ preventScroll: true }); }, []);
  useEffect(focusScan, [focusScan]);
  const clean = useCallback((raw: string) => { let c = raw.trim(); if (scanner.prefix && c.startsWith(scanner.prefix)) c = c.slice(scanner.prefix.length); if (scanner.suffix && c.endsWith(scanner.suffix)) c = c.slice(0, -scanner.suffix.length); return c.trim(); }, [scanner.prefix, scanner.suffix]);

  const put = useCallback((item: VariantBrief, serials: string[] = [], box = false) => {
    if (item.tracking === 'SERIAL' && !serials.length) { if (item.available <= 0) { beep(false, scanner.beep); setHeard({ tone: 'bad', text: `${item.sku} is sold out here.` }); } else setSerial(item); return; }
    if (serials.length && t.cart.lines.some((l) => l.item.id === item.id && l.serials.includes(serials[0]!))) { beep(false, scanner.beep); setHeard({ tone: 'bad', text: `Serial ${serials[0]} is already in the cart.` }); return; }
    const r = t.add(item, undefined, serials, box); beep(r.ok, scanner.beep);
    setHeard(r.ok ? { tone: 'ok', text: `${[item.productName, item.optionText].filter(Boolean).join(' ')}, ${amountText(r.line)} in cart` } : { tone: 'bad', text: r.message });
  }, [t, scanner.beep]);
  const putRef = useRef(put); putRef.current = put;

  /* Scans wait their turn, so they land in the cart in the order they were made. */
  const queue = useRef<Promise<void>>(Promise.resolve());
  const lookup = useCallback((code: string) => {
    queue.current = queue.current.then(async () => {
      setHeard({ tone: 'busy', text: `Looking up ${code}` });
      try { putRef.current(await api.get<VariantBrief>(`/catalog/resolve${qs({ code })}`)); }
      catch (e) {
        const x = e as ApiError;
        if (x.code === 'CODE_UNKNOWN' && /^R[0-9A-F]{18}$/i.test(code)) { const r = await api.get<Page<{ id: string }>>(`/sales${qs({ q: code })}`).catch(() => null); if (r?.items[0]) { setHeard(null); await nav(`/cashier/receipts/${r.items[0].id}`); return; } }
        beep(false, scanner.beep); setHeard({ tone: 'bad', text: x.code === 'CODE_UNKNOWN' ? 'No item has this code' : x.message, ...(x.code === 'CODE_UNKNOWN' || x.code === 'NETWORK' ? { code } : {}) });
      }
    });
  }, [nav, scanner.beep]);
  const submitScan = () => { const c = clean(scan); setScan(''); if (c) lookup(c); };

  /* Search */
  const q = useDebounced(text.trim(), 150); const home = useGet<{ categories: { id: string; name: string; products: number }[]; hasFavorites: boolean }>('/catalog/home', ['products', 'categories']);
  /** Searching looks through everything, so a group stays closed while there are words. */ const inside = q ? '' : group;
  const results = useGet<Page<CatalogCard>>(`/catalog/search${qs({ q, page, ...(inside ? { group: inside } : {}), pageSize: 24, ...(filter === 'fav' ? { favorites: true } : { categoryId: filter }) })}`, ['products', 'variants', 'balances']);
  useEffect(() => setPage(1), [q, filter, group]);
  /** Opening a group takes the pressed box off the screen. The first button there gets the focus as soon as there is one, unless somebody went elsewhere meanwhile. */
  const refocus = useRef(false); useLayoutEffect(() => { const box = grid.current; if (!refocus.current || !box) return; const at = document.activeElement; if (at && at !== document.body && !box.contains(at)) { refocus.current = false; return; } const first = box.querySelector<HTMLElement>('button'); if (first) { refocus.current = false; first.focus({ preventScroll: true }); } });
  const openGroup = (name: string) => { refocus.current = true; setGroup(name); if (grid.current) grid.current.scrollTop = 0; };
  const choose = (c: CatalogCard) => { if (c.group) openGroup(c.name); else if (c.only) put(c.only); else setFamily(c); };
  /** Words that did not match the product itself narrow the picker straight away. */
  const familyWords = useMemo(() => { if (!family) return ''; const own = `${family.code} ${family.name} ${family.brand} ${family.category}`.toLowerCase(); return family.matched < family.variants ? q.split(/\s+/).filter((w) => !own.includes(w.toLowerCase())).join(' ') : ''; }, [family, q]);

  /* Keys. Typing outside a field goes to the scan box, so a scan is never lost and never presses a button. They follow the cart in the same step as the screen: a moment later, F9 straight after a scan would still find the empty cart and do nothing. */
  useLayoutEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (anyDialog() || e.defaultPrevented) return; const el = document.activeElement;
      if (e.key === shortcuts.search) { e.preventDefault(); setShowCart(false); searchBox.current?.focus(); searchBox.current?.select(); }
      else if (e.key === shortcuts.quantity) { e.preventDefault(); const id = t.lastLine ?? t.cart.lines.at(-1)?.lineId; const box = document.querySelector<HTMLInputElement>(`[data-qty="${id}"]`); box?.focus(); box?.select(); }
      else if (e.key === shortcuts.customer) { e.preventDefault(); setOpen('customer'); }
      else if (e.key === shortcuts.hold) { e.preventDefault(); setOpen(t.cart.lines.length && !t.cart.exchange ? 'hold' : 'holds'); }
      else if (e.key === shortcuts.complete) { e.preventDefault(); if (t.cart.lines.length) setOpen('pay'); }
      else if (e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey && !e.altKey && !editable(el)) scanBox.current?.focus({ preventScroll: true });
    };
    window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key);
  }, [shortcuts, t, setOpen]);
  const close = () => { setOpen(null); setTimeout(focusScan, 0); };
  const units = t.cart.lines.length; const total = t.quote.data?.totals.totalMinor;

  return (
    <div className="flex min-h-0 flex-1">
      <section aria-label="Products" className={cx('min-h-0 min-w-0 flex-1 flex-col', showCart || t.finished ? 'hidden md:flex' : 'flex')}>
        <div className="flex-none space-y-2 border-b border-line bg-paper p-3">
          <div className="flex flex-wrap gap-2">
            <form className="relative min-w-0 flex-1 basis-40" onSubmit={(e) => { e.preventDefault(); submitScan(); }}>
              <Barcode size={20} aria-hidden className="pointer-events-none absolute top-3 left-3 text-accent" />
              <input ref={scanBox} data-testid="scan" aria-label="Scan or type a barcode or SKU" placeholder="Scan barcode or SKU" className="input code border-accent! pl-10!" autoComplete="off" autoCapitalize="off" spellCheck={false} enterKeyHint="done" value={scan} onChange={(e) => setScan(e.target.value)} onKeyDown={(e) => { if (e.key === 'Tab' && scanner.submitKey === 'Tab' && scan.trim() && !e.shiftKey) { e.preventDefault(); submitScan(); } }} />
            </form>
            <div className="relative order-3 min-w-0 basis-full lg:order-2 lg:flex-[1.3] lg:basis-0">
              <Search size={18} aria-hidden className="pointer-events-none absolute top-3 left-3 text-soft" />
              <input ref={searchBox} data-testid="search" type="text" aria-label="Search products" title="Words from the name, code or options, such as tee black m" placeholder="Search" className="input pr-11! pl-10!" autoComplete="off" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape' && text) { e.preventDefault(); setText(''); } }} />
              {!text && <span aria-hidden className="pointer-events-none absolute top-0 right-3 flex h-11 items-center"><Key k={shortcuts.search} /></span>}
              {text && <button type="button" aria-label="Clear search" className="absolute top-0 right-0 grid size-11 place-items-center text-soft" onClick={() => { setText(''); searchBox.current?.focus(); }}><X size={18} aria-hidden /></button>}
            </div>
            <Button className="order-2 lg:order-3" icon={<Tag size={18} aria-hidden />} onClick={() => setOpen('price')}>Price check</Button>
          </div>
          <div role="status" aria-live="assertive" data-testid="scan-status">
            {heard && <div className={cx('flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg px-3 py-1.5', heard.tone === 'ok' ? 'bg-ok-wash text-ok' : heard.tone === 'bad' ? 'bg-bad-wash text-bad' : 'bg-page text-soft')}>
              <span className="min-w-0 flex-1 py-1 font-medium break-words">{heard.text}{heard.code && <strong className="code ml-2 break-all text-ink">{heard.code}</strong>}</span>
              {heard.code && <span className="flex flex-wrap gap-2"><Button small onClick={() => lookup(heard.code!)}>Try again</Button><Button small onClick={() => { setText(heard.code!); setHeard(null); searchBox.current?.focus(); }}>Search for it</Button><Button small onClick={() => setReview(heard.code!)}>Tell an admin</Button></span>}
              {heard.tone === 'bad' && <button type="button" aria-label="Dismiss" className="grid size-9 place-items-center" onClick={() => { setHeard(null); focusScan(); }}><X size={16} aria-hidden /></button>}
            </div>}
          </div>
          {(home.data?.categories.length || home.data?.hasFavorites) ? <div role="group" aria-label="Categories" className="-mx-3 flex gap-1.5 overflow-x-auto px-3 pb-0.5">
            {[{ id: '', name: 'All' }, ...(home.data.hasFavorites ? [{ id: 'fav', name: 'Favorites' }] : []), ...home.data.categories].map((c) => <button key={c.id} type="button" aria-pressed={filter === c.id} onClick={() => { setFilter(c.id); setGroup(''); }} className={cx('flex min-h-11 flex-none items-center gap-1.5 rounded-lg px-3.5 font-medium', filter === c.id ? 'bg-ink text-white' : 'bg-page hover:bg-[#e2e8e6]')}>{c.id === 'fav' && <Star size={15} aria-hidden />}{c.name}</button>)}
          </div> : null}
        </div>
        <div ref={grid} className="min-h-0 flex-1 overflow-y-auto p-3">
          {inside && <div className="mb-3 flex flex-wrap items-center gap-3"><Button icon={<ArrowLeft size={18} aria-hidden />} onClick={() => openGroup('')}>All products</Button><h2 className="min-w-0 break-words">{inside}</h2></div>}
          <Loaded q={results}>{(r) => r.items.length ? (
            <div>
              <ul className="grid grid-cols-[repeat(auto-fill,minmax(168px,1fr))] gap-2.5">
                {r.items.map((c) => { const out = c.stock <= 0; return (
                  <li key={c.productId}><button type="button" data-testid="card" onClick={() => choose(c)} style={{ background: toneColor(c.tone) }} className="flex h-full min-h-[132px] w-full flex-col rounded-lg border border-black/15 p-3 text-left hover:border-accent hover:shadow-[inset_0_0_0_1px_var(--color-accent)]">
                    <span className="flex items-start gap-2.5"><Thumb id={c.imageId} name={c.name} size={44} /><span className="line-clamp-3 min-w-0 flex-1 leading-snug font-semibold break-words">{c.name}</span></span>
                    <span className={cx('mt-1 text-[0.88rem] text-soft', c.group ? 'line-clamp-2' : 'truncate')}>{c.group ? c.group.names.join(', ') : c.only && c.variants > 1 ? c.only.optionText : [c.code, c.brand].filter(Boolean).join(', ')}</span>
                    <span className="mt-auto flex flex-wrap items-baseline justify-between gap-x-2 pt-1.5"><span className="font-semibold tab-nums">{c.only ? priceRange(c.only.priceMinor, null) : priceRange(c.minPrice, c.maxPrice)}</span><span className={cx('text-[0.88rem] tab-nums', out ? 'font-medium text-bad' : 'text-soft')}>{out ? 'Sold out' : c.group ? plural(c.group.products, 'product') : c.only ? `${qty(c.only.available, c.only.scale)}${c.only.unit === 'piece' ? '' : ` ${c.only.unit}`} in stock` : c.matched < c.variants ? `${plural(c.matched, 'match', 'matches')}` : plural(c.variants, 'option')}</span></span>
                  </button></li>); })}
              </ul>
              <div className="mt-2"><Pager {...r} onPage={setPage} noun={r.total === 1 ? 'product' : 'products'} /></div>
            </div>
          ) : q || filter ? <Empty title={q ? `Nothing matches “${q}”` : 'Nothing here'}>Check the spelling, or search by code, color or size.{filter && <span className="mt-3 block"><Button onClick={() => setFilter('')}>Search all categories</Button></span>}</Empty> : <Empty title="No products yet">An admin can add products or import a spreadsheet from the back office.</Empty>}</Loaded>
        </div>
        <button type="button" className="flex min-h-16 flex-none items-center gap-3 bg-accent px-4 text-left text-white md:hidden" onClick={() => setShowCart(true)} data-testid="open-cart"><ShoppingCart aria-hidden /><span className="flex-1 font-medium">{units ? `Cart, ${plural(units, 'line')}` : 'Cart is empty'}</span><span className="text-xl font-semibold tab-nums">{units && total !== undefined ? cash(total) : ''}</span></button>
      </section>
      <aside aria-label="Cart" className={cx('min-h-0 w-full flex-col border-line bg-paper md:w-[430px] md:border-l xl:w-[500px] 2xl:w-[560px]', showCart || t.finished ? 'flex' : 'hidden md:flex')}>
        <button type="button" className="flex min-h-12 flex-none items-center gap-2 border-b border-line px-3 font-medium text-accent md:hidden" onClick={() => { setShowCart(false); t.finish(null); }}><ArrowLeft size={18} aria-hidden />Back to products</button>
        <CartPane setOpen={setOpen} online={online} onSerial={setSerial} focusScan={focusScan} onNext={() => { t.finish(null); setShowCart(false); setHeard(null); setTimeout(focusScan, 0); }}
          onClear={async () => { if (await ask('Clear this cart?', t.cart.hold ? `${t.cart.hold.ref} stays in the held carts list.` : 'All lines are removed. Nothing was sold.', 'Clear cart', true)) { t.clear(); setHeard(null); toast('Cart cleared.', 'info'); focusScan(); } }} />
      </aside>
      {family && <VariantPicker productId={family.productId} name={family.name} start={familyWords} onClose={() => { setFamily(null); setTimeout(focusScan, 0); }} onPick={(v, box) => { setFamily(null); setTimeout(() => { put(v, [], box); focusScan(); }, 0); }} />}
      {serial && <SerialDialog item={serial} onClose={() => setSerial(null)} onDone={(s) => { const item = serial; setSerial(null); put(item, [s]); }} />}
      {review && <ReviewDialog code={review} onClose={() => { setReview(null); setHeard(null); }} />}
      {open === 'pay' && <PayDialog onClose={close} />}{open === 'customer' && <CustomerDialog onClose={close} />}{open === 'hold' && <HoldDialog onClose={close} />}{open === 'holds' && <HoldsDialog onClose={close} />}{open === 'price' && <PriceCheck clean={clean} onClose={close} />}{open === 'help' && <HelpDialog onClose={close} />}
    </div>
  );
}
