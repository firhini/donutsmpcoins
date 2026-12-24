/**
 * "Invite a friend": the first spin of a brand-new account that came through a player's link gives
 * both players one extra spin. Every invited account counts once, and so does its Minecraft name.
 * The friend also has to pass the normal per-connection and per-device cooldown, so spinning with
 * extra accounts from the same place earns nothing.
 */
import { MC_USERNAME_RE } from '../../src/shared/mcName';
import { grantBonusSpin } from './bonusSpins';
import { kvUpdate } from './store';

const DAY = 86_400_000;
/** accounts older than this are existing players, not invited ones */
const NEW_ACCOUNT_MS = 2 * DAY;
/** rewards per inviter and week */
export const MAX_INVITES_PER_WEEK = 5;

class Taken extends Error {}

async function claimOnce(key: string): Promise<boolean> {
  try {
    await kvUpdate<{ at: string }>('spins', key, (cur) => {
      if (cur) throw new Taken();
      return { at: new Date().toISOString() };
    });
    return true;
  } catch (err) {
    if (err instanceof Taken) return false;
    throw err;
  }
}

/** Returns true when both players were rewarded. */
export async function rewardInvite(input: { inviter: string | undefined; username: string | undefined; user: { id: string; createdAt: string } | null; now?: number }): Promise<boolean> {
  const now = input.now ?? Date.now();
  const inviter = input.inviter?.trim();
  const name = input.username?.trim().toLowerCase();
  if (!input.user || !name || !inviter || !MC_USERNAME_RE.test(inviter) || inviter.toLowerCase() === name) return false;
  if (now - Date.parse(input.user.createdAt) > NEW_ACCOUNT_MS) return false;
  if (!(await claimOnce(`invited:${input.user.id}`)) || !(await claimOnce(`invited-name:${name}`))) return false;

  let allowed = false;
  await kvUpdate<{ since: number; count: number }>('spins', `inviter:${inviter.toLowerCase()}`, (cur) => {
    const week = cur && now - cur.since < 7 * DAY ? cur : { since: now, count: 0 };
    allowed = week.count < MAX_INVITES_PER_WEEK;
    return allowed ? { ...week, count: week.count + 1 } : week;
  });
  if (allowed) await grantBonusSpin(inviter);
  await grantBonusSpin(name);
  return true;
}
