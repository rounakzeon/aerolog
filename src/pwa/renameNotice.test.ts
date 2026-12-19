import test from 'node:test';
import assert from 'node:assert/strict';
import { RENAME_NOTICE_KEY, takeRenameNotice, type KeyStore } from './renameNotice';

function store(entries: Record<string, string> = {}): KeyStore & { data: Map<string, string> } {
  const data = new Map(Object.entries(entries));
  return {
    data,
    get length() {
      return data.size;
    },
    key: (i) => [...data.keys()][i] ?? null,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v)
  };
}

test('someone who used the app before the rename sees the notice once', () => {
  const s = store({ aerolog_session_v1: 'sealed', aerolog_s24_flights_v1: '[]' });
  assert.equal(takeRenameNotice(s), true);
  assert.equal(takeRenameNotice(s), false);
  assert.ok(s.data.has(RENAME_NOTICE_KEY));
});

test('a new visitor never sees it, even after the app has saved data', () => {
  const s = store();
  assert.equal(takeRenameNotice(s), false);
  s.setItem('aerolog_guest_v1', '1');
  assert.equal(takeRenameNotice(s), false);
});

test('other sites’ keys on the same origin do not count as using the app', () => {
  assert.equal(takeRenameNotice(store({ theme: 'dark', ourairports_v2: '{}' })), false);
});

test('storage that refuses access shows nothing and does not throw', () => {
  const broken: KeyStore = {
    length: 0,
    key: () => null,
    getItem: () => {
      throw new Error('denied');
    },
    setItem: () => {
      throw new Error('denied');
    }
  };
  assert.equal(takeRenameNotice(broken), false);
});
