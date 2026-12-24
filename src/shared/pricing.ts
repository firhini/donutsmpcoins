import type {
  CartLineInput,
  Coupon,
  Product,
  Quote,
  QuoteLine,
  SpendingTier,
} from './types';

export const MAX_TOTAL_DISCOUNT_PERCENT = 60;

type SaleSettings = { enabled: boolean; percent: number; label?: string; endsAt?: string; categoryIds?: string[] };

/** True while the sale is switched on, has a percentage and has not ended yet. */
export function saleActive(sale: SaleSettings | undefined, now: Date = new Date()): boolean {
  if (!sale?.enabled || !(sale.percent > 0)) return false;
  if (sale.endsAt) {
    const end = new Date(sale.endsAt).getTime();
    if (Number.isFinite(end) && end <= now.getTime()) return false;
  }
  return true;
}

export interface MoneyBonus {
  kind: 'event' | 'first' | 'repeat';
  percent: number;
  label: string;
  endsAt?: string;
}
type BonusSettings = {
  firstOrderBonus?: { enabled: boolean; percent: number };
  repeatBonus?: { enabled: boolean; percent: number };
  bonusEvent?: { enabled: boolean; label: string; percent: number; endsAt?: string };
};

/** Codes worth more than this replace the bonus money – both together would sell money below cost. */
export const BONUS_MAX_COUPON_PERCENT = 10;

/** The best free-money bonus a player gets right now. Bonuses never add up. */
export function moneyBonusFor(s: BonusSettings, returning: boolean, now: Date = new Date()): MoneyBonus | null {
  const list: MoneyBonus[] = [];
  const own = returning ? s.repeatBonus : s.firstOrderBonus;
  if (own?.enabled && own.percent > 0) list.push({ kind: returning ? 'repeat' : 'first', percent: own.percent, label: returning ? 'Welcome-back bonus' : 'First-order bonus' });
  const e = s.bonusEvent;
  if (e?.enabled && e.percent > 0 && !(e.endsAt && Date.parse(e.endsAt) <= now.getTime())) list.push({ kind: 'event', percent: e.percent, label: e.label?.trim() || 'Bonus', endsAt: e.endsAt });
  return list.sort((a, b) => b.percent - a.percent)[0] ?? null;
}

const DAY_MS = 86_400_000;

/** Today's deal (UTC day) from the rotation pool, or null when switched off/empty. */
export function dealOfTheDay(deal: { enabled: boolean; maxPerPlayer: number; pool: { productId: string; priceCents: number }[] } | undefined, now: Date = new Date()) {
  if (!deal?.enabled || !deal.pool?.length) return null;
  const dayIndex = Math.floor(now.getTime() / DAY_MS);
  const pick = deal.pool[dayIndex % deal.pool.length];
  return { ...pick, date: new Date(dayIndex * DAY_MS).toISOString().slice(0, 10), endsAt: new Date((dayIndex + 1) * DAY_MS).toISOString(), maxPerPlayer: Math.max(1, Math.round(deal.maxPerPlayer || 3)) };
}

/** Apply today's deal price to its product (regular price becomes the strike-through, max quantity = per-player limit). */
export function applyDailyDeal(products: Product[], deal: Parameters<typeof dealOfTheDay>[0], now: Date = new Date()): Product[] {
  const d = dealOfTheDay(deal, now);
  if (!d) return products;
  return products.map((p) =>
    p.id !== d.productId || p.hidden || d.priceCents >= p.priceCents
      ? p
      : {
          ...p,
          priceCents: d.priceCents,
          compareAtCents: p.priceCents,
          // the first `maxPerPlayer` units are at the deal price, every further unit at the regular (bulk) price
          bulkPricing: undefined,
          minQty: 1,
          salePercent: undefined,
          saleEndsAt: undefined,
          dailyDeal: { endsAt: d.endsAt, maxPerPlayer: d.maxPerPlayer, regularCents: p.priceCents, regularBulk: p.bulkPricing },
        },
  );
}

/**
 * Bake a running sale into product prices (client display AND server quotes use this, so they always agree).
 * The regular price becomes the strike-through price; bulk tiers are reduced by the same percentage.
 */
export function applySale(products: Product[], sale: SaleSettings | undefined, now: Date = new Date()): Product[] {
  if (!sale || !saleActive(sale, now)) return products;
  const pct = Math.min(90, Math.round(sale.percent));
  const scope = sale.categoryIds?.length ? new Set(sale.categoryIds) : null;
  const cut = (c: number) => Math.max(1, Math.round((c * (100 - pct)) / 100));
  return products.map((p) => {
    if (scope && !scope.has(p.categoryId)) return p;
    return {
      ...p,
      priceCents: cut(p.priceCents),
      compareAtCents: p.priceCents,
      bulkPricing: p.bulkPricing?.map((t) => ({ ...t, priceCents: cut(t.priceCents) })),
      salePercent: pct,
      saleEndsAt: sale.endsAt || undefined,
    };
  });
}

/** Unit price for a product at a given quantity (bulk tiers applied). */
export function unitPriceCents(product: Product, qty: number): { price: number; bulk: boolean } {
  let price = product.priceCents;
  let bulk = false;
  if (product.bulkPricing && product.bulkPricing.length) {
    const tiers = [...product.bulkPricing].sort((a, b) => a.minQty - b.minQty);
    for (const t of tiers) {
      if (qty >= t.minQty) {
        price = t.priceCents;
        bulk = true;
      }
    }
  }
  return { price, bulk };
}

export function spendingTierFor(subtotalCents: number, tiers: SpendingTier[]): { current?: SpendingTier; next?: SpendingTier } {
  const sorted = [...tiers].sort((a, b) => a.minCents - b.minCents);
  let current: SpendingTier | undefined;
  let next: SpendingTier | undefined;
  for (const t of sorted) {
    if (subtotalCents >= t.minCents) current = t;
    else if (!next) next = t;
  }
  return { current, next };
}

export function clampQty(product: Product, qty: number): number {
  const min = product.minQty ?? 1;
  const max = product.maxQty ?? 10000;
  let q = Math.floor(Number.isFinite(qty) ? qty : min);
  if (q < min) q = min;
  if (q > max) q = max;
  if (product.stock !== null && product.stock !== undefined && q > product.stock) q = product.stock;
  return q;
}

export interface QuoteOptions {
  /** deal units a player may still buy today, per product id (server knows; storefront assumes the full limit) */
  dealAllowance?: Record<string, number>;
  salePercent?: number;
  tiers?: SpendingTier[];
  coupon?: Coupon | null;
  couponCode?: string;
  /** referral code accepted → friendPercent applies (only when no coupon) */
  referralPercent?: number;
  referralCode?: string;
  /** store credit available to apply */
  creditAvailableCents?: number;
  applyCredit?: boolean;
  /** username (lowercase) for bound coupons */
  username?: string;
  now?: Date;
  /** free orders (spin/gift/admin) may include products hidden from the shop */
  allowHidden?: boolean;
}

/**
 * Deterministic quote computation. The SERVER result is authoritative; the
 * client uses the same function for the live preview.
 */
export function computeQuote(products: Product[], items: CartLineInput[], opts: QuoteOptions = {}): Quote {
  const byId = new Map(products.map((p) => [p.id, p]));
  const warnings: string[] = [];
  const lines: QuoteLine[] = [];

  // merge duplicate product lines (sum quantities) so per-product limits apply once
  const merged = new Map<string, number>();
  for (const it of items) {
    if (!it || typeof it.productId !== 'string') continue;
    const q = Number(it.qty);
    merged.set(it.productId, (merged.get(it.productId) ?? 0) + (Number.isFinite(q) ? q : 0));
  }
  const mergedItems: CartLineInput[] = [...merged.entries()].map(([productId, qty]) => ({ productId, qty }));

  for (const it of mergedItems) {
    const p = byId.get(it.productId);
    if (!p || (p.hidden && !opts.allowHidden)) {
      warnings.push(`Item ${it.productId} is no longer available.`);
      continue;
    }
    if (p.stock !== null && p.stock <= 0) {
      warnings.push(`${p.name} is sold out.`);
      continue;
    }
    const qty = clampQty(p, it.qty);
    if (qty <= 0) continue;
    if (p.dailyDeal) {
      // deal of the day: first N units at the deal price, the rest at the regular price (bulk tiers by total qty)
      const allowance = Math.max(0, Math.min(p.dailyDeal.maxPerPlayer, opts.dealAllowance?.[p.id] ?? p.dailyDeal.maxPerPlayer));
      const dealQty = Math.min(qty, allowance);
      const restQty = qty - dealQty;
      const regular = unitPriceCents({ ...p, priceCents: p.dailyDeal.regularCents, bulkPricing: p.dailyDeal.regularBulk }, qty);
      const lineTotal = dealQty * p.priceCents + restQty * regular.price;
      lines.push({
        productId: p.id,
        name: p.name,
        image: p.image,
        qty,
        unitPriceCents: restQty ? Math.round(lineTotal / qty) : p.priceCents,
        basePriceCents: p.dailyDeal.regularCents,
        lineTotalCents: lineTotal,
        bulkApplied: restQty > 0 && regular.bulk,
        kind: p.kind,
        dealQty,
      });
      continue;
    }
    const { price, bulk } = unitPriceCents(p, qty);
    lines.push({
      productId: p.id,
      name: p.name,
      image: p.image,
      qty,
      unitPriceCents: price,
      basePriceCents: p.priceCents,
      lineTotalCents: price * qty,
      bulkApplied: bulk,
      kind: p.kind,
    });
  }

  const subtotalCents = lines.reduce((s, l) => s + l.lineTotalCents, 0);

  // 1) site-wide sale
  const salePercent = Math.max(0, Math.min(90, opts.salePercent ?? 0));
  let saleDiscountCents = Math.round((subtotalCents * salePercent) / 100);
  let running = subtotalCents - saleDiscountCents;

  // 2) spending tier (based on subtotal before coupons)
  const tiers = opts.tiers ?? [];
  const { current, next } = spendingTierFor(subtotalCents, tiers);
  const tierPercent = current?.percent ?? 0;
  let tierDiscountCents = Math.round((running * tierPercent) / 100);
  running -= tierDiscountCents;

  // 3) coupon OR referral (coupon wins)
  let couponDiscountCents = 0;
  let referralDiscountCents = 0;
  let couponCode: string | undefined;
  let referralCode: string | undefined;
  const now = opts.now ?? new Date();

  if (opts.coupon) {
    const c = opts.coupon;
    const problems: string[] = [];
    if (!c.active) problems.push('This code is no longer active.');
    if (c.expiresAt && new Date(c.expiresAt).getTime() < now.getTime()) problems.push('This code has expired.');
    if (c.maxUses !== undefined && c.uses >= c.maxUses) problems.push('This code has already been used.');
    if (c.boundUsername && opts.username && c.boundUsername !== opts.username.toLowerCase())
      problems.push('This code belongs to a different Minecraft account.');
    if (c.minOrderCents && subtotalCents < c.minOrderCents)
      problems.push(`This code needs a minimum order of ${formatUsd(c.minOrderCents)}.`);
    if (problems.length) {
      warnings.push(...problems);
    } else {
      couponCode = c.code;
      couponDiscountCents = c.type === 'percent' ? Math.round((running * c.value) / 100) : Math.min(running, c.value);
    }
  } else if (opts.couponCode) {
    warnings.push('Unknown discount code.');
  }

  if (!couponCode && opts.referralPercent && opts.referralCode) {
    referralCode = opts.referralCode;
    referralDiscountCents = Math.round((running * opts.referralPercent) / 100);
  } else if (couponCode && opts.referralCode) {
    warnings.push('Referral discount cannot be combined with a coupon – the coupon was applied.');
  }
  running -= couponDiscountCents + referralDiscountCents;

  // cap total discount – trim coupon, then referral, then tier, then sale
  const maxDiscount = Math.round((subtotalCents * MAX_TOTAL_DISCOUNT_PERCENT) / 100);
  const totalDiscount = saleDiscountCents + tierDiscountCents + couponDiscountCents + referralDiscountCents;
  if (totalDiscount > maxDiscount) {
    let overflow = totalDiscount - maxDiscount;
    const trim = (v: number) => {
      const cut = Math.min(v, overflow);
      overflow -= cut;
      return v - cut;
    };
    couponDiscountCents = trim(couponDiscountCents);
    referralDiscountCents = trim(referralDiscountCents);
    tierDiscountCents = trim(tierDiscountCents);
    saleDiscountCents = trim(saleDiscountCents);
    running = subtotalCents - (saleDiscountCents + tierDiscountCents + couponDiscountCents + referralDiscountCents);
    warnings.push(`Discounts are capped at ${MAX_TOTAL_DISCOUNT_PERCENT}%.`);
  }

  // 4) store credit
  let creditAppliedCents = 0;
  if (opts.applyCredit && (opts.creditAvailableCents ?? 0) > 0) {
    creditAppliedCents = Math.min(running, opts.creditAvailableCents ?? 0);
    running -= creditAppliedCents;
  }

  const totalCents = Math.max(0, running);

  return {
    lines,
    subtotalCents,
    salePercent,
    saleDiscountCents,
    tierPercent,
    tierDiscountCents,
    nextTier: next ? { minCents: next.minCents, percent: next.percent, missingCents: Math.max(0, next.minCents - subtotalCents) } : undefined,
    couponCode,
    couponDiscountCents,
    referralCode,
    referralDiscountCents,
    creditAppliedCents,
    totalCents,
    warnings,
  };
}

export function formatUsd(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

/** Format cents in a display currency (rate = 1 USD in that currency). */
export function formatMoney(cents: number, currency?: { code: string; symbol: string; rate: number } | null): string {
  if (!currency || currency.code === 'USD') return formatUsd(cents);
  const v = (cents / 100) * currency.rate;
  const zeroDecimal = ['JPY', 'KRW'].includes(currency.code);
  return `${currency.symbol}${zeroDecimal ? Math.round(v).toLocaleString('en-US') : v.toFixed(2)}`;
}

/** "25M", "1.5B", "250K" style formatter for in-game money */
export function formatMillions(millions: number): string {
  if (millions >= 1000) {
    const b = millions / 1000;
    return `${Number.isInteger(b) ? b : b.toFixed(1)}B`;
  }
  if (millions < 1) return `${Math.round(millions * 1000)}K`;
  return `${Number.isInteger(millions) ? millions : millions.toFixed(1)}M`;
}
