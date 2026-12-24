import { afterAll, describe, expect, it, vi } from 'vitest';
import { cleanupTestData } from './api-helpers';
import { countBonusSpins } from '../netlify/lib/bonusSpins';
import { MAX_INVITES_PER_WEEK, rewardInvite } from '../netlify/lib/invites';
import { INDEXNOW_KEY, changedPaths, submitIndexNow } from '../netlify/lib/indexNow';
import { readFileSync } from 'node:fs';

afterAll(cleanupTestData);
const fresh = (id: string) => ({ id, createdAt: new Date().toISOString() });

describe('invites', () => {
  it('rewards both players once per new account and Minecraft name, Bedrock names included', async () => {
    expect(await rewardInvite({ inviter: '.InviterPro', username: 'FriendOne', user: fresh('u1') })).toBe(true);
    expect(await countBonusSpins('.inviterpro')).toBe(1);
    expect(await countBonusSpins('friendone')).toBe(1);
    expect(await rewardInvite({ inviter: '.InviterPro', username: 'FriendTwo', user: fresh('u1') }), 'same account').toBe(false);
    expect(await rewardInvite({ inviter: '.InviterPro', username: 'FriendOne', user: fresh('u2') }), 'same name').toBe(false);
    expect(await countBonusSpins('.inviterpro')).toBe(1);
  });

  it('ignores self-invites, old accounts, guests and invalid names', async () => {
    const old = { id: 'u3', createdAt: new Date(Date.now() - 5 * 86_400_000).toISOString() };
    expect(await rewardInvite({ inviter: 'Same', username: 'same', user: fresh('u4') })).toBe(false);
    expect(await rewardInvite({ inviter: 'Someone', username: 'OldPlayer', user: old })).toBe(false);
    expect(await rewardInvite({ inviter: 'Someone', username: 'Guest1', user: null })).toBe(false);
    expect(await rewardInvite({ inviter: 'no spaces', username: 'Guest2', user: fresh('u5') })).toBe(false);
  });

  it('caps the rewards per inviter and week', async () => {
    for (let i = 0; i < MAX_INVITES_PER_WEEK + 2; i++) await rewardInvite({ inviter: 'BigInviter', username: `Pal${i}xx`, user: fresh(`cap${i}`) });
    expect(await countBonusSpins('BigInviter')).toBe(MAX_INVITES_PER_WEEK);
  });
});

describe('IndexNow', () => {
  it('serves the key file that proves ownership', () => {
    expect(readFileSync(new URL(`../public/${INDEXNOW_KEY}.txt`, import.meta.url), 'utf8').trim()).toBe(INDEXNOW_KEY);
  });

  it('announces only new or changed pages, once, and retries after a failure', async () => {
    expect(changedPaths({ '/': 'a', '/x': 'b' }, { '/': 'a' })).toEqual(['/x']);
    vi.stubEnv('SITE_URL', 'https://shop.example');
    let status = 500;
    const sent: string[][] = [];
    const fake = (async (url: string, init?: RequestInit) => {
      if (String(url).endsWith('/indexnow.json')) return new Response(JSON.stringify({ '/': 'a', '/x': 'b' }));
      sent.push(JSON.parse(String(init?.body)).urlList);
      return new Response(null, { status });
    }) as unknown as typeof fetch;
    vi.stubEnv('CONTEXT', '');
    expect(await submitIndexNow(fake)).toBe(0);
    status = 202;
    expect(await submitIndexNow(fake)).toBe(2);
    expect(sent.at(-1)).toEqual(['https://shop.example/', 'https://shop.example/x']);
    expect(await submitIndexNow(fake), 'nothing changed').toBe(0);
    vi.unstubAllEnvs();
  });
});
