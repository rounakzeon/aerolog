import test from 'node:test';
import assert from 'node:assert/strict';
import { GmailAuthError, GmailForbiddenError, checkGmailResponse, runGmailScan, type CachedScan, type GmailScanDeps } from './gmailScanCore';
import { CURATED_AIRPORTS } from '../data/airports';
import { CURATED_AIRLINES } from '../data/airlines';
import { AIR_ASTANA_HTML, AIR_ASTANA_SUBJECT } from '../parsers/__fixtures__/airAstanaBoardingPass';

const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64url');

/**
 * In-memory Gmail API. The Air Astana boarding-pass email is the *last* message so a capped scan
 * can never reach it. `expireAfter` simulates the 1-hour OAuth token expiring after N message reads.
 */
function fakeGmail(totalMessages: number, opts: { failId?: string; expireAfter?: number } = {}) {
  const calls: string[] = [];
  const store = new Map<string, CachedScan>();
  const ids = Array.from({ length: totalMessages }, (_, i) => `m${i}`);
  const flightId = ids[ids.length - 1];
  let messageReads = 0;
  let tokenExpired = false;
  const deps: GmailScanDeps = {
    async fetchJson<T>(url: string): Promise<T> {
      calls.push(url);
      if (tokenExpired) throw new GmailAuthError();
      if (url.includes('/messages?')) {
        const token = new URL(url).searchParams.get('pageToken');
        const start = token ? parseInt(token, 10) : 0;
        const page = ids.slice(start, start + 500);
        const next = start + 500 < ids.length ? String(start + 500) : undefined;
        return { messages: page.map((id) => ({ id })), nextPageToken: next, resultSizeEstimate: ids.length } as T;
      }
      if (/\/attachments\//.test(url)) return { data: b64(AIR_ASTANA_HTML) } as T;
      const id = decodeURIComponent(url.match(/\/messages\/([^/?]+)/)![1]);
      messageReads++;
      if (opts.expireAfter !== undefined && messageReads > opts.expireAfter) {
        tokenExpired = true;
        throw new GmailAuthError();
      }
      if (id === opts.failId) throw new Error('boom');
      if (id === flightId) {
        // Boarding-pass email whose HTML body is delivered as a separate attachment (large body)
        return {
          id,
          internalDate: String(Date.parse('2025-12-31T06:22:53Z')),
          payload: {
            mimeType: 'multipart/mixed',
            headers: [{ name: 'Subject', value: AIR_ASTANA_SUBJECT }, { name: 'From', value: 'noreply@info.airastana.com' }],
            parts: [{ mimeType: 'text/html', filename: '', body: { attachmentId: 'big1' } }]
          }
        } as T;
      }
      return {
        id,
        internalDate: String(Date.parse('2026-06-01T00:00:00Z')),
        payload: { mimeType: 'text/plain', headers: [{ name: 'Subject', value: 'Newsletter' }], body: { data: b64('Nothing to see') } }
      } as T;
    },
    cache: {
      async loadAll(prefix) {
        const out = new Map<string, CachedScan>();
        for (const [k, v] of store) if (k.startsWith(prefix)) out.set(k, v);
        return out;
      },
      async set(key, value) {
        store.set(key, value);
      }
    },
    async extractPdfText() {
      return '';
    }
  };
  const renewToken = () => {
    tokenExpired = false;
    messageReads = 0;
    opts.expireAfter = undefined;
  };
  return { deps, calls, store, renewToken, messageUrlCount: () => calls.filter((u) => /\/messages\/m\d+\?/.test(u)).length };
}

const progress: string[] = [];
const baseOpts = {
  email: 'me@example.com',
  query: 'q',
  scanPdfs: true,
  incremental: true,
  existingFlights: [],
  airports: CURATED_AIRPORTS,
  airlines: CURATED_AIRLINES,
  todayIso: '2026-11-30',
  onProgress: (_v: boolean, text: string) => {
    progress.push(text);
  }
};

const summary = (c: { flightNo: string; from: string; to: string; date: string }) => `${c.flightNo} ${c.from}-${c.to} ${c.date}`;

test('Gmail scan has no message cap: all 12,345 matches are read, the last one included', async () => {
  progress.length = 0;
  const g = fakeGmail(12345, { failId: 'm5' });
  const { candidates, stats } = await runGmailScan(g.deps, baseOpts);
  assert.equal(stats.matched, 12345);
  assert.equal(g.messageUrlCount(), 12345);
  assert.equal(stats.failed, 1);
  assert.equal(stats.authExpired, false);
  assert.deepEqual(candidates.map(summary), ['KC 858 SCO-ALA 2026-01-01']);
  assert.ok(progress.some((p) => p.includes('12,345')), 'progress shows the real total');
  assert.ok(progress.some((p) => /1 flight/.test(p)), 'progress shows flights found so far');
});

test('Incremental scan replays cached results (one bulk cache read, nothing re-downloaded)', async () => {
  const g = fakeGmail(1200);
  const first = await runGmailScan(g.deps, baseOpts);
  const readsAfterFirst = g.messageUrlCount();
  const second = await runGmailScan(g.deps, baseOpts);
  assert.equal(g.messageUrlCount(), readsAfterFirst);
  assert.equal(second.stats.fromCache, 1200);
  assert.deepEqual(second.candidates.map(summary), first.candidates.map(summary));

  // Once imported, the replayed flight is recognised as a duplicate rather than lost
  const imported = second.candidates[0];
  const third = await runGmailScan(g.deps, { ...baseOpts, existingFlights: [{ ...imported, id: 'x', status: 'past' }] });
  assert.equal(third.candidates[0].isDuplicate, true);
});

test('Token expiry mid-scan stops cleanly, keeps progress, and the next scan resumes where it stopped', async () => {
  const g = fakeGmail(3000, { expireAfter: 700 });
  const partial = await runGmailScan(g.deps, baseOpts);
  assert.equal(partial.stats.authExpired, true);
  assert.ok(partial.stats.scanned >= 690 && partial.stats.scanned <= 700, `scanned ${partial.stats.scanned}`);
  assert.equal(partial.candidates.length, 0); // flight email is last, not reached yet

  g.renewToken();
  const before = g.messageUrlCount();
  const resumed = await runGmailScan(g.deps, baseOpts);
  assert.equal(resumed.stats.authExpired, false);
  assert.ok(resumed.stats.fromCache >= 690);
  assert.ok(g.messageUrlCount() - before <= 3000 - 690, 'already-scanned emails are not downloaded again');
  assert.deepEqual(resumed.candidates.map(summary), ['KC 858 SCO-ALA 2026-01-01']);
});

test("Gmail's answer: 401 means expired, 403 means refused, other failures keep their status", () => {
  assert.throws(() => checkGmailResponse({ status: 401, ok: false }), GmailAuthError);
  assert.throws(() => checkGmailResponse({ status: 403, ok: false }), GmailForbiddenError);
  assert.throws(
    () => checkGmailResponse({ status: 500, ok: false }),
    (err: unknown) => err instanceof Error && !(err instanceof GmailForbiddenError) && /\(500\)/.test(err.message)
  );
  assert.doesNotThrow(() => checkGmailResponse({ status: 200, ok: true }));
});
