import test from 'node:test';
import assert from 'node:assert/strict';
import { sealScanCache } from './sealedScanCache';
import { createVault, isSealedBox, type Vault } from '../storage/vault';
import type { CachedScan } from './gmailScanCore';

function memoryStore() {
  const map = new Map<string, unknown>();
  return {
    map,
    async loadAll(prefix: string) {
      return new Map([...map].filter(([k]) => k.startsWith(prefix)));
    },
    async set(key: string, value: unknown) {
      map.set(key, value);
    }
  };
}

async function vault(): Promise<Vault> {
  let key: unknown;
  const v = await createVault({ load: async () => key, addIfAbsent: async (k) => void (key ??= k) }, globalThis.crypto.subtle);
  assert.ok(v);
  return v;
}

const leg = { airline: 'AI', flightNo: 'AI 101', from: 'DEL', to: 'JFK', date: '2024-01-01', depTime: '02:00' };
const withFlight = { ts: 1, legs: [leg] } as unknown as CachedScan;
const nothingFound: CachedScan = { ts: 2, legs: [] };
const P = 'v12:pdf:someone@example.com:';

test('entries with found flights are stored sealed and read back', async () => {
  const store = memoryStore();
  const cache = sealScanCache(store, await vault());
  await cache.set(P + 'm1', withFlight);
  assert.ok(isSealedBox(store.map.get(P + 'm1')));
  assert.deepEqual(await cache.loadAll(P), new Map([[P + 'm1', withFlight]]));
});

test('"nothing found" entries stay plain: they hold no email content', async () => {
  const store = memoryStore();
  const cache = sealScanCache(store, await vault());
  await cache.set(P + 'm2', nothingFound);
  assert.deepEqual(store.map.get(P + 'm2'), nothingFound);
  assert.deepEqual(await cache.loadAll(P), new Map([[P + 'm2', nothingFound]]));
});

test('older plain entries with flights are read, then sealed', async () => {
  const store = memoryStore();
  store.map.set(P + 'old', withFlight);
  store.map.set(P + 'empty', nothingFound);
  const cache = sealScanCache(store, await vault());
  assert.deepEqual(await cache.loadAll(P), new Map<string, CachedScan>([[P + 'old', withFlight], [P + 'empty', nothingFound]]));
  assert.ok(isSealedBox(store.map.get(P + 'old')));
  assert.deepEqual(store.map.get(P + 'empty'), nothingFound);
});

test('an entry that will not open is left out, so that email is read again', async () => {
  const store = memoryStore();
  await sealScanCache(store, await vault()).set(P + 'm3', withFlight);
  // a different key, as after the browser lost the old one
  assert.deepEqual(await sealScanCache(store, await vault()).loadAll(P), new Map());
});

test('without a vault everything is plain, and sealed entries are left out', async () => {
  const store = memoryStore();
  await sealScanCache(store, await vault()).set(P + 'sealed', withFlight);
  const cache = sealScanCache(store, null);
  await cache.set(P + 'plain', withFlight);
  assert.deepEqual(store.map.get(P + 'plain'), withFlight);
  assert.deepEqual(await cache.loadAll(P), new Map([[P + 'plain', withFlight]]));
});
