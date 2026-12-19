import test from 'node:test';
import assert from 'node:assert/strict';
import { createVault, isSealedBox, isSealedText, type KeyStore } from './vault';

const subtle = globalThis.crypto.subtle;
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** A key store like IndexedDB's: async, and `addIfAbsent` keeps the first key it is given. */
function memoryKeyStore(): KeyStore & { saved: () => unknown } {
  let key: unknown;
  return {
    async load() {
      await tick();
      return key;
    },
    async addIfAbsent(k) {
      await tick();
      if (key === undefined) key = k;
    },
    saved: () => key
  };
}

test('values round-trip through seal and open', async () => {
  const vault = await createVault(memoryKeyStore(), subtle);
  assert.ok(vault);
  for (const value of [{ a: 1, list: [1, 'two', null] }, ['x'], 'plain text', 'Zürich ✈ 東京', 0, false]) {
    const box = await vault.seal(value);
    assert.ok(isSealedBox(box));
    assert.deepEqual(await vault.open(box), value);
  }
});

test('each seal uses a fresh 12-byte IV', async () => {
  const vault = await createVault(memoryKeyStore(), subtle);
  assert.ok(vault);
  const a = await vault.seal({ same: true });
  const b = await vault.seal({ same: true });
  assert.equal(a.iv.byteLength, 12);
  assert.notDeepEqual(a.iv, b.iv);
  assert.notDeepEqual(new Uint8Array(a.data), new Uint8Array(b.data));
});

test('the key cannot be exported', async () => {
  const store = memoryKeyStore();
  await createVault(store, subtle);
  const key = store.saved() as CryptoKey;
  assert.equal(key.extractable, false);
  await assert.rejects(subtle.exportKey('raw', key));
});

test('a tampered box does not open', async () => {
  const vault = await createVault(memoryKeyStore(), subtle);
  assert.ok(vault);
  const box = await vault.seal({ flight: 'AI 101' });
  const data = new Uint8Array(box.data.slice(0));
  data[3] ^= 0xff;
  await assert.rejects(vault.open({ ...box, data: data.buffer }));
});

test('two vaults created at once share the first key', async () => {
  const store = memoryKeyStore();
  const [a, b] = await Promise.all([createVault(store, subtle), createVault(store, subtle)]);
  assert.ok(a && b);
  assert.deepEqual(await b.open(await a.seal('from tab A')), 'from tab A');
  assert.deepEqual(await a.open(await b.seal('from tab B')), 'from tab B');
});

test('no vault without Web Crypto or a key that persists', async () => {
  assert.equal(await createVault(memoryKeyStore(), undefined), null);
  const forgetful: KeyStore = { load: async () => undefined, addIfAbsent: async () => undefined };
  assert.equal(await createVault(forgetful, subtle), null);
  const broken: KeyStore = { load: async () => ({ not: 'a key' }), addIfAbsent: async () => undefined };
  assert.equal(await createVault(broken, subtle), null);
  const failing: KeyStore = {
    load: async () => {
      throw new Error('IndexedDB unavailable');
    },
    addIfAbsent: async () => undefined
  };
  assert.equal(await createVault(failing, subtle), null);
});

test('sealed text round-trips and is recognised', async () => {
  const vault = await createVault(memoryKeyStore(), subtle);
  assert.ok(vault);
  const text = await vault.sealText([{ accessToken: 'ya29.example', scopes: ['openid'] }]);
  assert.ok(isSealedText(text));
  assert.ok(!text.includes('ya29'));
  assert.deepEqual(await vault.openText(text), [{ accessToken: 'ya29.example', scopes: ['openid'] }]);
  assert.equal(isSealedText('[{"accessToken":"x"}]'), false);
  await assert.rejects(vault.openText('aerolog-sealed:1:bad'));
});

test('the IV comes from the random source given with the crypto, not a global one', async () => {
  let calls = 0;
  const random = (bytes: Uint8Array<ArrayBuffer>) => {
    calls++;
    bytes.fill(calls);
    return bytes;
  };
  const vault = await createVault(memoryKeyStore(), subtle, random);
  assert.ok(vault);
  const before = calls;
  const box = await vault.seal({ flights: 1 });
  assert.equal(calls, before + 1);
  assert.deepEqual(Array.from(box.iv), new Array(12).fill(calls));
  assert.deepEqual(await vault.open(box), { flights: 1 });
});
