/** Orders a customer paid real money for that nobody has delivered yet. */
import type { OrderIndexEntry } from '../../src/shared/types';
import { COLORS, notifyDiscord, siteUrl } from './discord';
import { listOrderIndex } from './orders';
import { kvUpdate } from './store';

const HOUR = 3_600_000;
/** the store promises delivery within minutes – after this long something is wrong */
export const OVERDUE_AFTER_MS = 2 * HOUR;
const REMIND_EVERY_MS = 23 * HOUR;
const REMIND_KEY = '_overdue-reminder';

/** Oldest first; free prizes are left out so paying customers never drown in them. */
export function overdueOrders(idx: OrderIndexEntry[], now = Date.now()): OrderIndexEntry[] {
  return idx
    .filter((o) => (o.status === 'paid' || o.status === 'delivering') && o.totalCents > 0 && now - Date.parse(o.createdAt) > OVERDUE_AFTER_MS)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/**
 * Discord reminder, at most once a day, while paid orders are waiting. Returns how many are listed.
 * Only runs with DISCORD_STAFF_WEBHOOK_URL: the normal order channel may be visible to customers.
 */
export async function remindOverdue(now = Date.now()): Promise<number> {
  const staff = process.env.DISCORD_STAFF_WEBHOOK_URL;
  if (!staff) return 0;
  const due = overdueOrders(await listOrderIndex(), now);
  if (!due.length) return 0;
  let send = false;
  await kvUpdate<{ at: number }>('ratelimit', REMIND_KEY, (cur) => {
    send = !cur || now - cur.at >= REMIND_EVERY_MS;
    return send || !cur ? { at: now } : cur;
  });
  if (!send) return 0;
  const total = due.reduce((n, o) => n + o.totalCents, 0);
  const lines = due.slice(0, 15).map((o) => {
    const h = Math.floor((now - Date.parse(o.createdAt)) / HOUR);
    return `• **${o.id}** · ${o.username} · $${(o.totalCents / 100).toFixed(2)} · waiting ${h >= 48 ? `${Math.floor(h / 24)} days` : `${h} h`}`;
  });
  if (due.length > 15) lines.push(`…and ${due.length - 15} more`);
  await notifyDiscord({
    title: `⏰ ${due.length} paid order${due.length === 1 ? '' : 's'} not delivered yet ($${(total / 100).toFixed(2)})`,
    color: COLORS.red,
    url: `${siteUrl()}/admin/orders?status=paid`,
    description: `${lines.join('\n')}\n\nDeliver or refund them, then set the status – the customer sees it live.`,
  }, undefined, staff);
  return due.length;
}
