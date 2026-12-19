import test from 'node:test';
import assert from 'node:assert/strict';
import { createChangeSignal } from './changeSignal';

const nextTick = () => new Promise((r) => setTimeout(r, 30));

test('a change announced in one tab reaches the other tabs, not itself', async () => {
  const seenA: string[] = [];
  const seenB: string[] = [];
  const a = createChangeSignal('test-signal-1', (k) => seenA.push(k));
  const b = createChangeSignal('test-signal-1', (k) => seenB.push(k));
  a.announce('aerolog_gmail_own_client_id_v1::abc');
  await nextTick();
  assert.deepEqual(seenB, ['aerolog_gmail_own_client_id_v1::abc']);
  assert.deepEqual(seenA, []);
  a.close();
  b.close();
});

test('messages that are not a key name are ignored', async () => {
  const seen: unknown[] = [];
  const b = createChangeSignal('test-signal-2', (k) => seen.push(k));
  const raw = new BroadcastChannel('test-signal-2');
  raw.postMessage({ evil: true });
  raw.postMessage(42);
  await nextTick();
  assert.deepEqual(seen, []);
  raw.close();
  b.close();
});

test('without BroadcastChannel it does nothing and does not throw', () => {
  const s = createChangeSignal('x', () => assert.fail('no call'), () => {
    throw new Error('not supported');
  });
  s.announce('k');
  s.close();
});
