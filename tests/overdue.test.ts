import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OrderIndexEntry } from '../src/shared/types';
import { overdueOrders } from '../netlify/lib/overdue';
import { usablePaymentMethods } from '../netlify/lib/settings';
import { CRYPTO_MIN_CENTS } from '../netlify/lib/payments/nowpayments';
import { defaultSettings } from '../src/data/settings';

const NOW = Date.parse('2026-12-24T12:00:00Z');
const entry = (id: string, hoursAgo: number, over: Partial<OrderIndexEntry> = {}): OrderIndexEntry => {
  const at = new Date(NOW - hoursAgo * 3_600_000).toISOString();
  return { id, createdAt: at, updatedAt: at, username: id, totalCents: 249, status: 'paid', paymentStatus: 'paid', methodId: 'stripe', itemsSummary: '1× 100M Money Pack', ...over };
};

describe('overdue deliveries', () => {
  it('lists paid money orders oldest first and leaves out free prizes, fresh and finished orders', () => {
    const list = overdueOrders(
      [entry('new', 0.5), entry('mid', 30), entry('prize', 90, { totalCents: 0, methodId: 'free' }), entry('old', 200, { status: 'delivering' }), entry('done', 300, { status: 'delivered' }), entry('open', 40, { status: 'awaiting_payment' })],
      NOW,
    );
    expect(list.map((o) => o.id)).toEqual(['old', 'mid']);
  });
});

describe('crypto minimum', () => {
  afterEach(() => vi.unstubAllEnvs());
  it('is applied even when the admin left it empty', () => {
    vi.stubEnv('NOWPAYMENTS_API_KEY', 'x');
    const settings = structuredClone(defaultSettings);
    for (const m of settings.paymentMethods) if (m.type === 'nowpayments') { m.enabled = true; m.minCents = undefined; }
    expect(usablePaymentMethods(settings).find((m) => m.type === 'nowpayments')?.minCents).toBe(CRYPTO_MIN_CENTS);
  });
});
