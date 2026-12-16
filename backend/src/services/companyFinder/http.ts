import { FetchLike } from './types';

// Nominatim and Overpass block clients that do not identify themselves.
export const USER_AGENT = 'GreatodealCompanyFinder/1.0 (+https://greatodeal.com/contact)';

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Returns a wait() that lets callers through one at a time, at least `gapMs`
 * apart. Shared by every Nominatim and Overpass call (their limit: 1 a second).
 */
export function createRateLimiter(gapMs: number, now: () => number = Date.now, pause: (ms: number) => Promise<void> = sleep) {
  let chain: Promise<void> = Promise.resolve();
  let last = Number.NEGATIVE_INFINITY;
  return function wait(): Promise<void> {
    const turn = chain.then(async () => {
      const due = last + gapMs - now();
      if (due > 0) await pause(due);
      last = now();
    });
    chain = turn.catch(() => undefined);
    return turn;
  };
}

/** fetch with a time limit. Returns null on timeout or network error. */
export async function fetchWithTimeout(fetchImpl: FetchLike, url: string, init: RequestInit, timeoutMs: number): Promise<Response | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
