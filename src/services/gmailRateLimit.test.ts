import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GMAIL_BURST_UNITS,
  GMAIL_PACED_UNITS_PER_MINUTE,
  createGmailRateLimiter,
  fetchWithBackoff,
  gmailQuotaCost
} from './gmailRateLimit';

const API = 'https://gmail.googleapis.com/gmail/v1/users/me';

/** A clock that only moves when the limiter sleeps (or when the test moves it). */
function fakeClock(advanceOnSleep = true) {
  const clock = { t: 0, slept: [] as number[] };
  return {
    clock,
    now: () => clock.t,
    sleep: async (ms: number) => {
      clock.slept.push(ms);
      if (advanceOnSleep) clock.t += ms;
    }
  };
}

test('gmailQuotaCost uses the units in Google’s Gmail quota table', () => {
  assert.equal(gmailQuotaCost(`${API}/profile`), 1);
  assert.equal(gmailQuotaCost(`${API}/messages?maxResults=500&q=x`), 5);
  assert.equal(gmailQuotaCost(`${API}/messages/abc?format=full`), 60);
  assert.equal(gmailQuotaCost(`${API}/messages/abc`), 60);
  assert.equal(gmailQuotaCost(`${API}/messages/abc?format=metadata`), 20);
  assert.equal(gmailQuotaCost(`${API}/messages/abc/attachments/def`), 20);
});

test('the limiter starts unpaced: requests are not delayed', async () => {
  const { clock, now, sleep } = fakeClock();
  const limiter = createGmailRateLimiter({ now, sleep });
  for (let i = 0; i < 100; i++) await limiter.take(60);
  assert.deepEqual(clock.slept, []);
  assert.equal(limiter.paced, false);
});

test('after slowDown, requests are paced to unitsPerMinute from an empty bucket', async () => {
  const { clock, now, sleep } = fakeClock();
  const limiter = createGmailRateLimiter({ unitsPerMinute: 6000, burstUnits: 600, now, sleep });
  limiter.slowDown();
  for (let i = 0; i < 10; i++) await limiter.take(60);
  const total = clock.slept.reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(total - 6000) <= 1, `slept ${total} ms`);
  assert.equal(limiter.paced, true);
});

test('concurrent callers queue in call order', async () => {
  const { clock, now, sleep } = fakeClock(false);
  const limiter = createGmailRateLimiter({ unitsPerMinute: 6000, burstUnits: 600, now, sleep });
  limiter.slowDown();
  await Promise.all([limiter.take(60), limiter.take(60), limiter.take(60)]);
  assert.deepEqual(clock.slept, [600, 1200, 1800]);
});

test('paced mode never grants more than unitsPerMinute + burstUnits in any minute', async () => {
  const { clock, now, sleep } = fakeClock();
  const limiter = createGmailRateLimiter({ now, sleep });
  limiter.slowDown();
  clock.t += 120_000; // idle long enough for the bucket to fill (it must stop at burstUnits)
  const granted: number[] = [];
  for (let i = 0; i < 300; i++) {
    await limiter.take(60);
    granted.push(clock.t);
  }
  const limit = GMAIL_PACED_UNITS_PER_MINUTE + GMAIL_BURST_UNITS;
  for (let i = 0; i < granted.length; i++) {
    let units = 0;
    for (let j = i; j < granted.length && granted[j] < granted[i] + 60_000; j++) units += 60;
    assert.ok(units <= limit, `window from ${granted[i]} ms granted ${units} units`);
  }
});

test('a second slowDown drops saved-up units but keeps queued callers in order', async () => {
  const { clock, now, sleep } = fakeClock(false);
  const limiter = createGmailRateLimiter({ unitsPerMinute: 6000, burstUnits: 600, now, sleep });
  limiter.slowDown();
  clock.t += 6000; // bucket refills to 600
  limiter.slowDown();
  await Promise.all([limiter.take(60), limiter.take(60)]);
  assert.deepEqual(clock.slept, [600, 1200]);
});

/** Replaces global fetch with canned responses for one test. */
function stubFetch(t: { after: (fn: () => void) => void }, responses: Array<() => Response>) {
  const original = globalThis.fetch;
  const calls: string[] = [];
  globalThis.fetch = (async (url: string) => {
    calls.push(url);
    const next = responses.shift();
    if (!next) throw new Error('unexpected fetch');
    return next();
  }) as typeof fetch;
  t.after(() => {
    globalThis.fetch = original;
  });
  return calls;
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) => () =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
const quotaError = (reason: string) => ({ error: { code: 403, errors: [{ reason }] } });

/** Lets pending promise callbacks run (the mocked setTimeout doesn't touch setImmediate). */
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

test('fetchWithBackoff reports a 429 or a 403 rate limit and retries', async (t) => {
  const calls = stubFetch(t, [
    json(429, {}, { 'retry-after': '0.001' }),
    json(403, quotaError('userRateLimitExceeded'), { 'retry-after': '0.001' }),
    json(200, { ok: true })
  ]);
  let reported = 0;
  const res = await fetchWithBackoff(`${API}/profile`, {}, 4, () => reported++);
  assert.equal(res.status, 200);
  assert.equal(calls.length, 3);
  assert.equal(reported, 2);
});

test('fetchWithBackoff does not report server errors or other 403s as rate limits', async (t) => {
  const calls = stubFetch(t, [json(503, {}, { 'retry-after': '0.001' }), json(403, quotaError('forbidden'))]);
  let reported = 0;
  const res = await fetchWithBackoff(`${API}/profile`, {}, 4, () => reported++);
  assert.equal(res.status, 403);
  assert.equal(calls.length, 2);
  assert.equal(reported, 0);
});

test('fetchWithBackoff waits 2 s, then 4 s after rate limits but 0.6 s after a server error', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const calls = stubFetch(t, [json(429, {}), json(429, {}), json(200, {}), json(500, {}), json(200, {})]);
  const pending = fetchWithBackoff(`${API}/profile`, {});
  await settle();
  t.mock.timers.tick(1999);
  await settle();
  assert.equal(calls.length, 1);
  t.mock.timers.tick(1);
  await settle();
  assert.equal(calls.length, 2);
  t.mock.timers.tick(3999);
  await settle();
  assert.equal(calls.length, 2);
  t.mock.timers.tick(1);
  assert.equal((await pending).status, 200);

  const retried = fetchWithBackoff(`${API}/profile`, {});
  await settle();
  t.mock.timers.tick(599);
  await settle();
  assert.equal(calls.length, 4);
  t.mock.timers.tick(1);
  assert.equal((await retried).status, 200);
  assert.equal(calls.length, 5);
});
