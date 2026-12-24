import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import type { Coupon, SpinPrize } from '../../shared/types';
import { BONUS_MAX_COUPON_PERCENT, computeQuote, formatMillions } from '../../shared/pricing';
import { useCart } from '../../context/CartContext';
import { useStore } from '../../context/StoreContext';
import { track } from '../../lib/track';
import { Icon } from '../ui/Icons';

const PACKS = ['money-100m', 'money-250m', 'money-500m', 'money-1b'];

/**
 * Money packs right after a spin, priced with what the player just won (coupon or store credit).
 * One tap puts the pack and the code into the checkout.
 */
export function SpinOffer({ prize, code, creditCents = 0, source }: { prize?: Omit<SpinPrize, 'weight'>; code?: string; creditCents?: number; source: string }) {
  const { products, config, fmt, bonusEvent } = useStore();
  const { add, setDiscountCode } = useCart();
  const navigate = useNavigate();
  const percent = code && prize?.type === 'coupon' ? (prize.percent ?? 0) : 0;

  const offers = useMemo(() => {
    const coupon: Coupon | null = percent && code ? { code, type: 'percent', value: percent, minOrderCents: prize?.minOrderCents, uses: 0, source: 'spin', active: true, createdAt: '' } : null;
    const minCharge = Math.min(...config.paymentMethods.map((m) => m.minCents ?? 0), Infinity);
    return PACKS.flatMap((id) => {
      const p = products.find((x) => x.id === id && !x.hidden);
      if (!p || (prize?.minOrderCents && p.priceCents < prize.minOrderCents)) return [];
      // same math as the checkout, so the price shown here is the price charged
      const q = computeQuote(products, [{ productId: id, qty: 1 }], { tiers: config.spendingTiers, coupon, couponCode: code, creditAvailableCents: creditCents, applyCredit: creditCents > 0 });
      if (q.totalCents <= 0 || (Number.isFinite(minCharge) && q.totalCents < minCharge)) return [];
      return [{ product: p, millions: p.moneyMillions ?? 0, totalCents: q.totalCents, cheaper: q.totalCents < p.priceCents }];
    }).slice(0, 3);
  }, [products, config.paymentMethods, config.spendingTiers, percent, code, creditCents, prize?.minOrderCents]);

  if (!offers.length) return null;
  const event = bonusEvent && percent <= BONUS_MAX_COUPON_PERCENT ? bonusEvent : null;
  const title = percent ? `Use your ${percent}% now` : creditCents > 0 ? `Your ${fmt(creditCents)} already taken off` : prize?.type === 'free_item' ? 'Top up while we deliver your prize' : 'Skip the wait – top up now';

  const buy = (id: string, millions: number) => {
    if (code && percent) setDiscountCode(code);
    add(id, 1, { silent: true, open: false });
    track('click', `${source} › Buy ${formatMillions(millions)}`);
    navigate('/checkout');
  };

  return (
    <div className="spin-offer">
      <strong className="spin-offer-title">{title}</strong>
      <div className="spin-offer-list">
        {offers.map((o) => (
          <button key={o.product.id} type="button" className="spin-offer-item" onClick={() => buy(o.product.id, o.millions)}>
            <span className="spin-offer-amount">
              {formatMillions(o.millions)}
              {event && <em>+{formatMillions(Math.floor((o.millions * event.percent) / 100))} free</em>}
            </span>
            <span className="spin-offer-price">
              {o.cheaper && <s>{fmt(o.product.priceCents)}</s>}
              <b>{fmt(o.totalCents)}</b>
              <Icon name="arrowRight" size={15} />
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
