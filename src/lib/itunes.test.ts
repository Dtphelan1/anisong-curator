import { afterEach, describe, expect, it } from 'vitest';
import { noteThrottle, resetThrottle, retryNow, searchSongs, ThrottledError, throttleUntil } from './itunes';

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
const song = { wrapperType: 'track', kind: 'song', trackId: 1, trackName: 'Gurenge', artistName: 'LiSA' };

describe('iTunes throttling', () => {
  afterEach(() => resetThrottle());

  it('a 429 pauses every request until the pause ends or "Retry now"; success clears it', async () => {
    let calls = 0;
    const fetchImpl = (async () => (++calls === 1 ? json({}, 429) : json({ results: [song] }))) as typeof fetch;
    await expect(searchSongs('gurenge', 'us', 5, { fetchImpl, unlimited: true })).rejects.toBeInstanceOf(ThrottledError);
    expect(throttleUntil()).toBeGreaterThan(Date.now() + 20_000);

    const waiting = searchSongs('gurenge', 'us', 5, { fetchImpl, unlimited: true });
    await new Promise((r) => setTimeout(r, 20));
    expect(calls).toBe(1); // still paused
    retryNow();
    expect((await waiting).map((t) => t.trackName)).toEqual(['Gurenge']);
    expect(throttleUntil()).toBe(0);
  });

  it('treats 403 as throttling too, and honours Retry-After', async () => {
    const fetchImpl = (async () => json({}, 403, { 'Retry-After': '7' })) as typeof fetch;
    const t0 = Date.now();
    const err = await searchSongs('x', 'us', 5, { fetchImpl, unlimited: true }).catch((e) => e);
    expect(err).toBeInstanceOf(ThrottledError);
    expect(throttleUntil() - t0).toBeGreaterThanOrEqual(7000);
    expect(throttleUntil() - t0).toBeLessThan(9000);
  });

  it('backs off 30 s, then doubling to at most 2 min', () => {
    const now = 1_000_000;
    expect(noteThrottle(null, now) - now).toBe(30_000);
    resetThrottleUntilOnly();
    expect(noteThrottle(null, now) - now).toBe(60_000);
    resetThrottleUntilOnly();
    expect(noteThrottle(null, now) - now).toBe(120_000);
    resetThrottleUntilOnly();
    expect(noteThrottle(null, now) - now).toBe(120_000);
  });
});

/** Keep the backoff, drop the pause (as if it had run out). */
function resetThrottleUntilOnly() { retryNow(); }
