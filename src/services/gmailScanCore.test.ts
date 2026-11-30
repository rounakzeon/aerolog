import test from 'node:test';
import assert from 'node:assert/strict';
import { runGmailScan, scanCacheKey, type CachedScan, type GmailScanDeps } from './gmailScanCore';
import { CURATED_AIRPORTS } from '../data/airports';
import { CURATED_AIRLINES } from '../data/airlines';
import {
  AIR_ASTANA_HTML,
  AIR_ASTANA_SUBJECT
} from '../parsers/__fixtures__/airAstanaBoardingPass';

const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64url');

function fakeGmail(totalMessages: number, opts: { failId?: string } = {}) {
  const calls: string[] = [];
  const store = new Map<string, CachedScan>();
  const ids = Array.from({ length: totalMessages }, (_, i) => `m${i}`);
  const deps: GmailScanDeps = {
    async fetchJson<T>(url: string): Promise<T> {
      calls.push(url);
      if (url.includes('/messages?')) {
        const token = new URL(url).searchParams.get('pageToken');
        const start = token ? parseInt(token, 10) : 0;
        const page = ids.slice(start, start + 300);
        const next = start + 300 < ids.length ? String(start + 300) : undefined;
        return { messages: page.map((id) => ({ id })), nextPageToken: next } as T;
      }
      const att = url.match(/\/attachments\/([^/?]+)/);
      if (att) {
        return { data: b64(AIR_ASTANA_HTML) } as T;
      }
      const id = decodeURIComponent(url.match(/\/messages\/([^/?]+)/)![1]);
      if (id === opts.failId) throw new Error('boom');
      if (id === 'm0') {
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
      async get(key) {
        return store.get(key);
      },
      async set(key, value) {
        store.set(key, value);
      }
    },
    async extractPdfText() {
      return '';
    }
  };
  return { deps, calls, store };
}

const baseOpts = {
  email: 'me@example.com',
  query: 'q',
  scanPdfs: true,
  incremental: true,
  existingFlights: [],
  airports: CURATED_AIRPORTS,
  airlines: CURATED_AIRLINES,
  todayIso: '2026-11-30',
  onProgress: () => {}
};

test('Gmail scan reads every matching message (no 250 cap) and isolates per-message failures', async () => {
  const { deps, store } = fakeGmail(700, { failId: 'm5' });
  const { candidates, stats } = await runGmailScan(deps, baseOpts);
  assert.equal(stats.matched, 700);
  assert.equal(stats.failed, 1);
  assert.equal(stats.truncated, false);
  assert.equal(store.has(scanCacheKey('me@example.com', 'm5', true)), false); // retried next time
  assert.deepEqual(
    candidates.map((c) => `${c.flightNo} ${c.from}-${c.to} ${c.date} ${c.evidence}`),
    ['KC 858 SCO-ALA 2026-01-01 structured']
  );
});

test('Incremental scan replays cached results instead of skipping them', async () => {
  const { deps, calls } = fakeGmail(3);
  const first = await runGmailScan(deps, baseOpts);
  const fetchesAfterFirst = calls.filter((u) => /\/messages\/m\d/.test(u)).length;
  const second = await runGmailScan(deps, baseOpts);
  const fetchesAfterSecond = calls.filter((u) => /\/messages\/m\d/.test(u)).length;
  assert.equal(fetchesAfterSecond, fetchesAfterFirst); // nothing re-downloaded
  assert.equal(second.stats.fromCache, 3);
  assert.deepEqual(
    second.candidates.map((c) => c.flightNo),
    first.candidates.map((c) => c.flightNo)
  ); // the flight is offered again, not silently skipped

  // Once imported, the replayed flight is recognised as a duplicate rather than lost
  const imported = second.candidates[0];
  const third = await runGmailScan(deps, {
    ...baseOpts,
    existingFlights: [{ ...imported, id: 'x', status: 'past' }]
  });
  assert.equal(third.candidates[0].isDuplicate, true);
});
