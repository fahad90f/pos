import { AppError, allocate, invalid, mulDiv, normKey, type CartRec, type Need, type PromotionRec, type Quote, type QuoteLine, type TaxVersionRec, type TotalsRec } from '@pos/contracts';
import { createHash } from 'node:crypto';
import { canonicalJson } from '@pos/contracts';
import { extend, shortages, unitOf } from './stock.ts';
import { stamp } from './time.ts';
import { availableOf, type View } from './state.ts';

/*
 * Price resolution order (documented in docs/PRICING.md):
 *   customer price list -> variant price (explicit or inherited) -> quantity tier -> automatic promotion
 *   -> manual line discount -> order discount -> tax. Each line is rounded once, half up.
 */
export function activeTax(view: View, businessDate: string): TaxVersionRec | null {
  const t = view.state.settings!.tax;
  if (!t.configured) return null;
  // Of two versions that start on the same day, the one added last wins.
  return [...t.versions].reverse().filter((v) => v.effectiveFrom <= businessDate).sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom))[0] ?? null;
}
export function optionsOf(view: View, variantId: string) {
  const v = view.get('variants', variantId)!; const p = view.get('products', v.productId)!;
  return p.attributeIds.map((aid) => { const a = view.get('attributes', aid)!; return { key: a.key, label: a.label, value: a.values.find((x) => x.id === v.options[aid])?.label ?? '?' }; });
}
export const optionText = (o: { value: string }[]) => o.map((x) => x.value).join(' / ');

/** Exclusive: tax on top of the discounted amount. Inclusive: tax contained in it. */
export function taxOf(discounted: number, mode: string, bps: number) {
  if (mode === 'EXCLUSIVE') { const tax = mulDiv(discounted, bps, 10_000); return { taxMinor: tax, netMinor: discounted, totalMinor: discounted + tax }; }
  if (mode === 'INCLUSIVE') { const tax = mulDiv(discounted, bps, 10_000 + bps); return { taxMinor: tax, netMinor: discounted - tax, totalMinor: discounted }; }
  return { taxMinor: 0, netMinor: discounted, totalMinor: discounted };
}
const inScope = (p: PromotionRec, v: { id: string; productId: string }, categoryId: string | null, brandId: string | null) =>
  p.scope === 'ALL' || p.scopeIds.includes(p.scope === 'PRODUCT' ? v.productId : p.scope === 'VARIANT' ? v.id : p.scope === 'CATEGORY' ? (categoryId ?? '') : (brandId ?? ''));
const reduction = (d: { type: string; value: number } | null, base: number, path: string) => {
  if (!d) return 0;
  if (d.type === 'PERCENT') { if (d.value > 10_000) throw invalid(path, 'A discount cannot be more than 100%.'); return mulDiv(base, d.value, 10_000); }
  if (d.value > base) throw invalid(path, 'A discount cannot be larger than the amount it applies to.');
  return d.value;
};

export function priceCart(view: View, cart: CartRec, o: { now: Date; locationId: string; canOverride: boolean }): Quote {
  const settings = view.state.settings!; const st = stamp(o.now, settings.timeZone); const at = o.now.toISOString();
  const tax = activeTax(view, st.businessDate);
  if (!tax) throw new AppError(409, 'TAX_NOT_CONFIGURED', 'Choose a tax profile or "no tax" in Settings before selling.');
  const customer = cart.customerId ? view.get('customers', cart.customerId) : null;
  if (cart.customerId && (!customer || !customer.active)) throw invalid('customerId', 'That customer is no longer available.');
  const coupon = cart.coupon ? normKey(cart.coupon) : null; let couponMatched = false;
  const promos = [...view.state.all('promotions')].filter((p) => p.active && (!p.startsAt || p.startsAt <= at) && (!p.endsAt || at < p.endsAt) && (!p.coupon || normKey(p.coupon) === coupon));
  const totalQty = new Map<string, number>();
  for (const l of cart.lines) totalQty.set(l.variantId, (totalQty.get(l.variantId) ?? 0) + l.qty);
  if (new Set(cart.lines.map((l) => l.lineId)).size !== cart.lines.length) throw invalid('lines', 'Two cart lines share an ID.');

  let overridden = false;
  const lines = cart.lines.map((l, i): QuoteLine => {
    const v = view.get('variants', l.variantId); const p = v && view.get('products', v.productId);
    if (!v || !p) throw invalid(`lines.${i}.variantId`, 'An item in the cart no longer exists.');
    if (!v.active || !p.active || p.draft) throw new AppError(409, 'ITEM_INACTIVE', `${v.sku} is not available for sale.`, { details: { lineId: l.lineId } });
    const unit = unitOf(view, p.unit);
    if (l.qty % unit.step !== 0) throw invalid(`lines.${i}.qty`, `${v.sku} is sold in steps of ${unit.step / 10 ** unit.scale} ${unit.label.toLowerCase()}.`);
    if (l.box && (!p.boxQty || l.qty % p.boxQty !== 0)) throw invalid(`lines.${i}.qty`, p.boxQty ? `${v.sku} comes in boxes of ${p.boxQty / 10 ** unit.scale}.` : `${v.sku} is not sold by the box any more. Change this line to single pieces.`);
    let unitPrice = v.priceMinor; let source: QuoteLine['price']['source'] = v.priceSource; let detail = v.priceSource === 'EXPLICIT' ? 'Item price' : 'Base price plus surcharges';
    const listId = customer?.priceListId; const listName = settings.priceLists.find((x) => x.id === listId)?.name;
    if (listId && v.listPrices[listId] !== undefined) { unitPrice = v.listPrices[listId]!; source = 'LIST'; detail = `${listName ?? listId} price list`; }
    const tier = [...v.tiers].filter((t) => t.minQty <= totalQty.get(v.id)!).sort((a, b) => a.priceMinor - b.priceMinor || b.minQty - a.minQty)[0];
    if (tier && tier.priceMinor < unitPrice) { unitPrice = tier.priceMinor; source = 'TIER'; detail = `Quantity price from ${tier.minQty / 10 ** unit.scale}`; }
    const listMinor = unitPrice;
    if (l.overrideMinor !== null && l.overrideMinor !== unitPrice) { unitPrice = l.overrideMinor; source = 'OVERRIDE'; detail = `Changed from ${listMinor / 10 ** settings.currency.decimals}`; overridden = true; }
    const goods = extend(unitPrice, l.qty, unit.scale); const gross = goods + l.feeMinor;

    const offers = promos.filter((x) => inScope(x, v, p.categoryId, p.brandId) && totalQty.get(v.id)! >= x.minQty).map((x) => {
      const off = x.kind === 'PERCENT' ? mulDiv(goods, x.valueBpsOrMinor, 10_000) : x.kind === 'FIXED' ? extend(x.valueBpsOrMinor, l.qty, unit.scale) : goods - extend(x.valueBpsOrMinor, l.qty, unit.scale);
      return { x, off: Math.max(0, Math.min(goods, off)) };
    }).filter((f) => f.off > 0).sort((a, b) => b.x.priority - a.x.priority || b.off - a.off || a.x.id.localeCompare(b.x.id));
    if (coupon && offers.some((f) => f.x.coupon)) couponMatched = true;
    let promo = source === 'OVERRIDE' ? undefined : offers[0];
    let promoOff = promo?.off ?? 0;
    let manual = reduction(l.discount, settings.discounts.stackManualOnPromotion ? gross - promoOff : gross, `lines.${i}.discount`);
    // Offers do not stack unless the owner has said so: keep whichever is worth more to the customer.
    if (!settings.discounts.stackManualOnPromotion && manual > 0 && promoOff > 0) { if (manual > promoOff) { promoOff = 0; promo = undefined; } else manual = 0; }
    const options = optionsOf(view, v.id);
    return {
      lineId: l.lineId, variantId: v.id, productId: p.id, sku: v.sku, productName: p.name, optionText: optionText(options), options, qty: l.qty, unit: p.unit, scale: unit.scale, unitPriceMinor: unitPrice,
      price: { source, detail, listMinor, version: v.version }, feeMinor: l.feeMinor, note: l.note, grossMinor: gross, promoDiscountMinor: promoOff, lineDiscountMinor: manual, orderDiscountMinor: 0, discountMinor: 0,
      promotionId: promo?.x.id ?? null, promotionName: promo?.x.name ?? null, taxMode: p.taxClass === 'EXEMPT' && tax.mode !== 'NONE' ? 'EXEMPT' : tax.mode, taxBps: p.taxClass === 'EXEMPT' ? 0 : tax.rateBps,
      taxMinor: 0, netMinor: 0, totalMinor: 0, serials: l.serials, imageId: p.imageIds[0] ?? null, tracking: p.tracking, ...(l.box ? { boxQty: p.boxQty! } : {}),
    };
  });
  if (coupon && !couponMatched) throw invalid('coupon', 'That coupon is not valid for this cart.');

  // Order discount: proportional to each line's remaining value, ties broken by line ID.
  const order = lines.map((l, i) => ({ l, i })).sort((a, b) => (a.l.lineId < b.l.lineId ? -1 : 1));
  const remaining = order.map(({ l }) => l.grossMinor - l.promoDiscountMinor - l.lineDiscountMinor);
  const orderOff = reduction(cart.orderDiscount, remaining.reduce((a, b) => a + b, 0), 'orderDiscount');
  allocate(orderOff, remaining).forEach((x, k) => { order[k]!.l.orderDiscountMinor = x; });

  const totals: TotalsRec = { grossMinor: 0, discountMinor: 0, netMinor: 0, taxMinor: 0, totalMinor: 0 };
  const byItem = new Map<string, { list: number; given: number; all: number; sku: string }>();
  for (const l of lines) {
    l.discountMinor = l.promoDiscountMinor + l.lineDiscountMinor + l.orderDiscountMinor;
    Object.assign(l, taxOf(l.grossMinor - l.discountMinor, l.taxMode, l.taxBps));
    totals.grossMinor += l.grossMinor; totals.discountMinor += l.discountMinor; totals.netMinor += l.netMinor; totals.taxMinor += l.taxMinor; totals.totalMinor += l.totalMinor;
    const list = extend(l.price.listMinor, l.qty, l.scale) + l.feeMinor; const cut = Math.max(0, list - l.grossMinor);
    const g = byItem.get(l.variantId) ?? { list: 0, given: 0, all: 0, sku: l.sku };
    g.list += list; g.given += l.lineDiscountMinor + l.orderDiscountMinor + cut; g.all += l.discountMinor + cut; byItem.set(l.variantId, g);
  }
  // Caps look at everything given on one item together, so splitting lines or stacking small discounts cannot get round them.
  const needs: Need[] = [];
  for (const g of byItem.values()) {
    if (g.all > Math.ceil((g.list * settings.discounts.maxCombinedBps) / 10_000)) throw invalid('discount', `${g.sku}: total discount is above the store maximum of ${settings.discounts.maxCombinedBps / 100}%.`);
    if (!o.canOverride && !needs.length && g.given > Math.ceil((g.list * settings.discounts.cashierMaxBps) / 10_000)) needs.push({ action: 'DISCOUNT', text: `Discount on ${g.sku} is above the cashier limit of ${settings.discounts.cashierMaxBps / 100}%.` });
  }
  const unpriced = lines.find((l) => l.price.listMinor === 0);
  if ((overridden || unpriced) && !o.canOverride) needs.push({ action: 'PRICE_OVERRIDE', text: unpriced ? `${unpriced.sku} has no price in the catalog.` : 'A price was changed by hand.' });
  const fingerprint = createHash('sha256').update(canonicalJson({ c: cart, l: lines.map((l) => [l.lineId, l.variantId, l.qty, l.unitPriceMinor, l.discountMinor, l.taxMinor, l.totalMinor, l.promotionId]), t: totals, loc: o.locationId, tax: tax.id })).digest('hex');
  return { lines, totals, taxName: tax.name, shortages: shortages(view, cart.lines, o.locationId), stock: Object.fromEntries([...totalQty.keys()].map((id) => [id, availableOf(view, id, o.locationId)])), needs, fingerprint };
}
