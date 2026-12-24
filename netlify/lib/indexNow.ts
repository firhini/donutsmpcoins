/**
 * IndexNow: tell Bing & co. which pages changed instead of waiting to be crawled.
 * The build writes /indexnow.json (path → content hash); this compares it with what was last
 * submitted and sends only new or changed pages. Google ignores IndexNow.
 */
import { siteUrl } from './discord';
import { kvGet, kvSet } from './store';

/** Public by design: the same value is served at /<key>.txt to prove we own the site. */
export const INDEXNOW_KEY = '7f3c1e9ab25d4608b1d2c94e6a80f537';
const STATE = 'indexnow';

export interface IndexNowState {
  hashes: Record<string, string>;
  lastAt?: string;
  lastStatus?: number;
  lastCount?: number;
}

export function changedPaths(current: Record<string, string>, submitted: Record<string, string>): string[] {
  return Object.keys(current).filter((p) => p.startsWith('/') && current[p] !== submitted[p]);
}

export async function submitIndexNow(fetcher: typeof fetch = fetch): Promise<number> {
  const site = siteUrl();
  if (!site.startsWith('https://') || (process.env.CONTEXT && process.env.CONTEXT !== 'production')) return 0;
  const res = await fetcher(`${site}/indexnow.json`, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) return 0;
  const current = (await res.json()) as Record<string, string>;
  const state = (await kvGet<IndexNowState>('misc', STATE)) ?? { hashes: {} };
  const paths = changedPaths(current, state.hashes);
  if (!paths.length) return 0;
  const sent = await fetcher('https://api.indexnow.org/indexnow', {
    method: 'POST',
    headers: { 'content-type': 'application/json; charset=utf-8' },
    body: JSON.stringify({ host: new URL(site).host, key: INDEXNOW_KEY, keyLocation: `${site}/${INDEXNOW_KEY}.txt`, urlList: paths.map((p) => `${site}${p}`) }),
    signal: AbortSignal.timeout(8000),
  });
  // 200 = accepted, 202 = accepted while the key is still being checked; anything else is retried next hour
  const ok = sent.status === 200 || sent.status === 202;
  await kvSet('misc', STATE, { hashes: ok ? current : state.hashes, lastAt: new Date().toISOString(), lastStatus: sent.status, lastCount: paths.length } satisfies IndexNowState);
  return ok ? paths.length : 0;
}

export async function indexNowState(): Promise<Omit<IndexNowState, 'hashes'> & { pages: number }> {
  const s = (await kvGet<IndexNowState>('misc', STATE)) ?? { hashes: {} };
  return { lastAt: s.lastAt, lastStatus: s.lastStatus, lastCount: s.lastCount, pages: Object.keys(s.hashes).length };
}
