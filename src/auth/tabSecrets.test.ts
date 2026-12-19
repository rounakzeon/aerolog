import test from 'node:test';
import assert from 'node:assert/strict';
import { createSecretSlot } from './tabSecrets';
import { createVault, isSealedText, type Vault } from '../storage/vault';

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k: string) => (map.has(k) ? (map.get(k) as string) : null),
    setItem: (k: string, v: string) => void map.set(k, String(v)),
    removeItem: (k: string) => void map.delete(k)
  };
}

let sharedKey: unknown;
async function vault(): Promise<Vault> {
  const v = await createVault(
    { load: async () => sharedKey, addIfAbsent: async (k) => void (sharedKey ??= k) },
    globalThis.crypto.subtle
  );
  assert.ok(v);
  return v;
}

const TOKENS = [{ accessToken: 'ya29.secret-token', scopes: ['openid'], expiresAt: 4102444800000 }];

test('a written value is stored sealed and reads back', async () => {
  const storage = memoryStorage();
  const slot = createSecretSlot(storage, 'aerolog_tab_tokens_v1', vault);
  await slot.write(TOKENS);
  const stored = storage.map.get('aerolog_tab_tokens_v1') || '';
  assert.ok(isSealedText(stored));
  assert.ok(!stored.includes('ya29'));
  assert.deepEqual(await slot.read(), TOKENS);
  // another page of the same browser (the sign-in callback, a reload) reads it too
  assert.deepEqual(await createSecretSlot(storage, 'aerolog_tab_tokens_v1', vault).read(), TOKENS);
});

test('older plain JSON still reads', async () => {
  const storage = memoryStorage();
  storage.map.set('aerolog_oauth_result', JSON.stringify({ hash: '#access_token=x&state=s', search: '' }));
  const slot = createSecretSlot(storage, 'aerolog_oauth_result', vault);
  assert.deepEqual(await slot.read(), { hash: '#access_token=x&state=s', search: '' });
});

test('writes land in order, and null removes the value', async () => {
  const storage = memoryStorage();
  const slot = createSecretSlot(storage, 'k', vault);
  const writes = [slot.write([1]), slot.write([1, 2]), slot.write(null), slot.write([3])];
  await Promise.all(writes);
  assert.deepEqual(await slot.read(), [3]);
  await slot.write(null);
  assert.equal(storage.map.has('k'), false);
  assert.equal(await slot.read(), null);
});

test('without a vault the value is kept as plain JSON, as before', async () => {
  const storage = memoryStorage();
  const slot = createSecretSlot(storage, 'k', async () => null);
  await slot.write(TOKENS);
  assert.deepEqual(JSON.parse(storage.map.get('k') || 'null'), TOKENS);
  assert.deepEqual(await slot.read(), TOKENS);
});

test('unreadable values read as null', async () => {
  const storage = memoryStorage();
  const slot = createSecretSlot(storage, 'k', vault);
  storage.map.set('k', 'aerolog-sealed:1:AAAA:BBBB');
  assert.equal(await slot.read(), null);
  storage.map.set('k', '{not json');
  assert.equal(await slot.read(), null);
  const blocked = {
    getItem: () => {
      throw new Error('SecurityError');
    },
    setItem: () => {
      throw new Error('SecurityError');
    },
    removeItem: () => undefined
  };
  const blockedSlot = createSecretSlot(blocked, 'k', vault);
  assert.equal(await blockedSlot.read(), null);
  await blockedSlot.write(TOKENS); // storage blocked: nothing thrown
});
