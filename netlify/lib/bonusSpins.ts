/** Extra wheel spins earned with paid orders. They skip the daily cooldown and belong to a Minecraft name. */
import { kvGet, kvUpdate } from './store';

interface BonusRecord {
  count: number;
}

/** nobody needs a stockpile – also limits the damage if something ever grants in a loop */
const MAX_BONUS_SPINS = 10;
const key = (username: string) => `bonus:${username.trim().toLowerCase()}`;

export async function countBonusSpins(username: string): Promise<number> {
  return Math.max(0, (await kvGet<BonusRecord>('spins', key(username)))?.count ?? 0);
}

export async function grantBonusSpin(username: string): Promise<void> {
  await kvUpdate<BonusRecord>('spins', key(username), (cur) => ({ count: Math.min(MAX_BONUS_SPINS, Math.max(0, cur?.count ?? 0) + 1) }));
}

/** Atomically use one bonus spin. Returns how many are left, or null when there was none. */
export async function takeBonusSpin(username: string): Promise<number | null> {
  let left: number | null = null;
  await kvUpdate<BonusRecord>('spins', key(username), (cur) => {
    const have = Math.max(0, cur?.count ?? 0);
    left = have > 0 ? have - 1 : null;
    return { count: left ?? 0 };
  });
  return left;
}
