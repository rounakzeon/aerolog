import test from 'node:test';
import assert from 'node:assert/strict';
import * as db from './db';
import { isSealedBox } from './vault';
import { validateFlightRecord } from '../utils/flightMath';
import { removeHallucinatedFlights } from '../utils/flightValidation';
import { CURATED_AIRPORTS } from '../data/airports';
import { CURATED_AIRLINES } from '../data/airlines';

// Node has no localStorage; a Map-backed stand-in is enough (IndexedDB calls no-op without it).
// db.ts only touches localStorage when called, so installing it after the imports is fine.
const backing = new Map<string, string>();
(globalThis as unknown as { localStorage: Storage }).localStorage = {
  getItem: (k: string) => (backing.has(k) ? (backing.get(k) as string) : null),
  setItem: (k: string, v: string) => void backing.set(k, String(v)),
  removeItem: (k: string) => void backing.delete(k),
  clear: () => backing.clear(),
  key: (i: number) => Array.from(backing.keys())[i] ?? null,
  get length() {
    return backing.size;
  }
} as Storage;


test('each Google account reads and writes its own keys; guests use the plain keys', () => {
  db.setStorageAccount(null);
  assert.equal(db.STORAGE_KEYS.FLIGHTS, 'aerolog_s24_flights_v1');
  db.setStorageAccount('110022');
  assert.equal(db.STORAGE_KEYS.FLIGHTS, 'u_110022:aerolog_s24_flights_v1');
  assert.equal(db.STORAGE_KEYS.ACCOUNTS, 'u_110022:aerolog_s24_accounts_v1');
  assert.equal(db.STORAGE_KEYS.OURAIRPORTS_CACHE, 'ourairports_v2', 'shared catalogs stay device-wide');
  db.setStorageAccount('../../evil');
  assert.equal(db.STORAGE_KEYS.FLIGHTS, 'aerolog_s24_flights_v1', 'malformed IDs never build odd keys');
  db.setStorageAccount(null);
});

test('signing up keeps the flights already on the device, and signing out hides them', async () => {
  backing.clear();
  const guestFlight = { id: 'g1', date: '2024-01-01', airline: '6E', flightNo: '6E 1', from: 'BLR', to: 'DEL' };
  backing.set('aerolog_s24_flights_v1', JSON.stringify([guestFlight]));
  backing.set('aerolog_s24_passenger_filter_v1', JSON.stringify({ enabled: true, keyword: 'Alex' }));

  const res = await db.adoptDeviceDataInto('42');
  assert.deepEqual(res, { moved: true, flights: 1 });
  assert.deepEqual(JSON.parse(backing.get('u_42:aerolog_s24_flights_v1') || '[]'), [guestFlight]);
  assert.equal(JSON.parse(backing.get('u_42:aerolog_s24_passenger_filter_v1') || '{}').keyword, 'Alex');
  assert.equal(backing.has('aerolog_s24_flights_v1'), false, 'nothing left behind for the next person');
  assert.equal(backing.has('aerolog_s24_passenger_filter_v1'), false);

  // a later guest's flights are added to an account that already has some
  backing.set('aerolog_s24_flights_v1', JSON.stringify([{ ...guestFlight, id: 'g2' }, guestFlight]));
  await db.adoptDeviceDataInto('42');
  assert.deepEqual(
    JSON.parse(backing.get('u_42:aerolog_s24_flights_v1') || '[]').map((f: { id: string }) => f.id),
    ['g1', 'g2']
  );
  assert.equal(JSON.parse(backing.get('u_42:aerolog_s24_passenger_filter_v1') || '{}').keyword, 'Alex', 'account settings kept');

  // nothing on the device: nothing moves
  assert.deepEqual(await db.adoptDeviceDataInto('42'), { moved: false, flights: 0 });
});

test('"sign out and erase" deletes only that account’s data', async () => {
  backing.clear();
  backing.set('u_7:aerolog_s24_flights_v1', '[]');
  backing.set('u_7:aerolog_s24_accounts_v1', '[]');
  backing.set('u_8:aerolog_s24_flights_v1', '[]');
  backing.set('ourairports_v2', 'x');
  await db.eraseAccountData('7', ['me@gmail.com']);
  assert.deepEqual(Array.from(backing.keys()).sort(), ['ourairports_v2', 'u_8:aerolog_s24_flights_v1']);
});

test('the old per-user client ID is removed', () => {
  backing.set(db.LEGACY_CLIENT_ID_KEY, '123-abc.apps.googleusercontent.com');
  db.removeLegacyClientId();
  assert.equal(backing.has(db.LEGACY_CLIENT_ID_KEY), false);
});

test('starter flights saved by older versions are kept by the automatic clean-up', () => {
  const legacy = validateFlightRecord({
    id: 'f_20221215_6e975',
    date: '2022-12-15',
    airline: '6E',
    flightNo: '6E 975',
    from: 'BLR',
    to: 'CCU',
    pnr: '',
    status: 'past'
  });
  assert.equal(legacy?.source, 'baseline');
  const unverifiedScan = validateFlightRecord({
    id: 'f_1733000000000_ab12',
    date: '2022-12-15',
    airline: '6E',
    flightNo: '6E 975',
    from: 'BLR',
    to: 'CCU',
    pnr: '',
    status: 'past'
  });
  assert.equal(unverifiedScan?.source, undefined);
  const res = removeHallucinatedFlights([legacy!, unverifiedScan!], CURATED_AIRPORTS, CURATED_AIRLINES);
  assert.deepEqual(res.flights.map((f) => f.id), ['f_20221215_6e975']);
});

// ---------------------------------------------------------------- encrypted storage (with IndexedDB)

/**
 * Runs `fn` with a Map standing in for IndexedDB, so the device vault works as in a browser.
 * Values are kept by reference, as IndexedDB's structured clone keeps a CryptoKey usable.
 */
async function withFakeIndexedDb(fn: (idb: Map<string, unknown>) => Promise<void>, opts: { keyStoreWorks?: boolean } = {}) {
  const idb = new Map<string, unknown>();
  const real = { get: db.AeroDB.get, set: db.AeroDB.set, add: db.AeroDB.add, delete: db.AeroDB.delete };
  const fake = db.AeroDB as unknown as Record<string, unknown>;
  const keyStoreWorks = opts.keyStoreWorks !== false;
  fake.get = async (store: string, key: string) =>
    !keyStoreWorks && key === db.DEVICE_KEY_NAME ? undefined : idb.get(`${store}|${key}`);
  fake.set = async (store: string, key: string, value: unknown) => {
    idb.set(`${store}|${key}`, value);
    return true;
  };
  fake.add = async (store: string, key: string, value: unknown) => {
    if (keyStoreWorks && !idb.has(`${store}|${key}`)) idb.set(`${store}|${key}`, value);
  };
  fake.delete = async (store: string, key: string) => void idb.delete(`${store}|${key}`);
  db.resetDeviceVaultForTests();
  try {
    await fn(idb);
  } finally {
    Object.assign(db.AeroDB, real);
    db.resetDeviceVaultForTests();
  }
}

const FLIGHTS_KEY = 'u_9:aerolog_s24_flights_v1';
const flight = (id: string) => ({ id, date: '2024-01-01', airline: '6E', flightNo: '6E 1', from: 'BLR', to: 'DEL' });

async function openSealed(idb: Map<string, unknown>, key: string) {
  const box = idb.get(`kv|${db.sealedStorageKey(key)}`);
  assert.ok(isSealedBox(box), `${key} is not stored sealed`);
  const vault = await db.getDeviceVault();
  assert.ok(vault);
  return vault.open(box);
}

test('older plaintext data is sealed on first load, and the plaintext copies go', async () => {
  const cases: Array<[string, { local?: unknown; idb?: unknown }, unknown]> = [
    ['localStorage only', { local: [flight('a')] }, [flight('a')]],
    ['IndexedDB only', { idb: [flight('b')] }, [flight('b')]],
    ['both: localStorage wins, as in older versions', { local: [flight('c')], idb: [flight('old')] }, [flight('c')]]
  ];
  for (const [name, saved, expected] of cases) {
    backing.clear();
    await withFakeIndexedDb(async (idb) => {
      if (saved.local) backing.set(FLIGHTS_KEY, JSON.stringify(saved.local));
      if (saved.idb) idb.set(`kv|${FLIGHTS_KEY}`, saved.idb);
      assert.deepEqual(await db.loadUserValue(FLIGHTS_KEY), expected, name);
      assert.equal(backing.has(FLIGHTS_KEY), false, `${name}: plaintext left in localStorage`);
      assert.equal(idb.has(`kv|${FLIGHTS_KEY}`), false, `${name}: plaintext left in IndexedDB`);
      assert.deepEqual(await openSealed(idb, FLIGHTS_KEY), expected, name);
      assert.deepEqual(await db.loadUserValue(FLIGHTS_KEY), expected, `${name}: second load`);
    });
  }
});

test('a sealed value wins over a plaintext copy left beside it', async () => {
  backing.clear();
  await withFakeIndexedDb(async (idb) => {
    await db.saveUserValue(FLIGHTS_KEY, [flight('sealed')]);
    backing.set(FLIGHTS_KEY, JSON.stringify([]));
    idb.set(`kv|${FLIGHTS_KEY}`, []);
    assert.deepEqual(await db.loadUserValue(FLIGHTS_KEY), [flight('sealed')]);
    assert.equal(backing.has(FLIGHTS_KEY), false);
    assert.equal(idb.has(`kv|${FLIGHTS_KEY}`), false);
  });
});

test('flights an old version of the app saved in plain beside the sealed log are added to it', async () => {
  backing.clear();
  await withFakeIndexedDb(async (idb) => {
    await db.saveUserValue(FLIGHTS_KEY, [flight('a'), flight('b')]);
    // a tab still running the version before encryption saves its whole log, with one new flight
    backing.set(FLIGHTS_KEY, JSON.stringify([flight('a'), { ...flight('b'), seat: '1A' }, flight('added in old tab')]));
    const expected = [flight('a'), flight('b'), flight('added in old tab')];
    assert.deepEqual(await db.loadUserValue(FLIGHTS_KEY), expected);
    assert.equal(backing.has(FLIGHTS_KEY), false);
    assert.deepEqual(await openSealed(idb, FLIGHTS_KEY), expected, 're-sealed with the added flight');
  });
});

test('settings in plain beside sealed ones are still dropped (the sealed copy is the record)', async () => {
  backing.clear();
  const KEY = db.STORAGE_KEYS.KEYWORDS;
  await withFakeIndexedDb(async () => {
    await db.saveUserValue(KEY, { tickets: ['sealed'], airlines: [] });
    backing.set(KEY, JSON.stringify({ tickets: ['plain'], airlines: [] }));
    assert.deepEqual(await db.loadUserValue(KEY), { tickets: ['sealed'], airlines: [] });
  });
});

test('a sealed value that no longer opens falls back to a plaintext copy', async () => {
  backing.clear();
  await withFakeIndexedDb(async (idb) => {
    await db.saveUserValue(FLIGHTS_KEY, [flight('x')]);
    const box = idb.get(`kv|${db.sealedStorageKey(FLIGHTS_KEY)}`) as { data: ArrayBuffer };
    new Uint8Array(box.data)[0] ^= 0xff;
    backing.set(FLIGHTS_KEY, JSON.stringify([flight('plain')]));
    assert.deepEqual(await db.loadUserValue(FLIGHTS_KEY), [flight('plain')]);
    assert.deepEqual(await openSealed(idb, FLIGHTS_KEY), [flight('plain')], 're-sealed');
  });
});

test('quick saves land in order', async () => {
  backing.clear();
  await withFakeIndexedDb(async (idb) => {
    const first = db.saveUserValue(FLIGHTS_KEY, [flight('1'), flight('2')]);
    const second = db.saveUserValue(FLIGHTS_KEY, [flight('1')]);
    const third = db.saveUserValue(FLIGHTS_KEY, []);
    assert.deepEqual(await db.loadUserValue(FLIGHTS_KEY), []);
    await Promise.all([first, second, third]);
    assert.deepEqual(await openSealed(idb, FLIGHTS_KEY), []);
  });
});

test('a change whose sealed write is refused survives the next load', async () => {
  await withFakeIndexedDb(async (idb) => {
    await db.saveUserValue(FLIGHTS_KEY, [flight('old')]);
    const fake = db.AeroDB as unknown as Record<string, unknown>;
    const workingSet = fake.set;
    fake.set = async () => false; // IndexedDB refuses the write, e.g. storage is full
    await db.saveUserValue(FLIGHTS_KEY, [flight('old'), flight('new')]);
    fake.set = workingSet;
    assert.deepEqual(await db.loadUserValue(FLIGHTS_KEY), [flight('old'), flight('new')]);
    assert.deepEqual(await openSealed(idb, FLIGHTS_KEY), [flight('old'), flight('new')]);
  });
});

test('without a vault, saves stay in localStorage and never replace a sealed value', async () => {
  backing.clear();
  const idb = new Map<string, unknown>();
  await withFakeIndexedDb(async (store) => {
    await db.saveUserValue(FLIGHTS_KEY, [flight('kept')]);
    for (const [k, v] of store) idb.set(k, v);
  });
  // the same IndexedDB, but this time the browser can't keep a key (e.g. a storage error)
  await withFakeIndexedDb(
    async (store) => {
      for (const [k, v] of idb) store.set(k, v);
      assert.equal(await db.getDeviceVault(), null);
      await db.saveUserValue(FLIGHTS_KEY, [flight('session only')]);
      assert.deepEqual(JSON.parse(backing.get(FLIGHTS_KEY) || 'null'), [flight('session only')]);
      assert.equal(store.get(`kv|${db.sealedStorageKey(FLIGHTS_KEY)}`), idb.get(`kv|${db.sealedStorageKey(FLIGHTS_KEY)}`));
      for (const [k, v] of store) idb.set(k, v);
    },
    { keyStoreWorks: false }
  );
  // the key works again: the sealed log is the record, and the flight logged meanwhile is added to it
  await withFakeIndexedDb(async (store) => {
    for (const [k, v] of idb) store.set(k, v);
    assert.deepEqual(await db.loadUserValue(FLIGHTS_KEY), [flight('kept'), flight('session only')]);
  });
});

test('signing up moves guest data into the account, sealed', async () => {
  backing.clear();
  await withFakeIndexedDb(async (idb) => {
    backing.set('aerolog_s24_flights_v1', JSON.stringify([flight('g1')]));
    await db.saveUserValue('aerolog_s24_passenger_filter_v1', { enabled: true, keyword: 'Alex' });
    backing.set('aerolog_gmail_choice_v1', 'declined');

    assert.deepEqual(await db.adoptDeviceDataInto('42'), { moved: true, flights: 1 });
    assert.deepEqual(await openSealed(idb, 'u_42:aerolog_s24_flights_v1'), [flight('g1')]);
    assert.deepEqual(await db.loadUserValue('u_42:aerolog_s24_passenger_filter_v1'), { enabled: true, keyword: 'Alex' });
    assert.equal(backing.get('u_42:aerolog_gmail_choice_v1'), 'declined');
    const leftovers = [...backing.keys(), ...idb.keys()].filter((k) => /aerolog_s24|gmail_choice/.test(k) && !k.includes('u_42:'));
    assert.deepEqual(leftovers, [], 'nothing left behind for the next person');
    assert.equal(backing.has('u_42:aerolog_s24_flights_v1'), false, 'no plaintext copy for the account');
  });
});

test('erasing removes the account’s sealed values and nobody else’s', async () => {
  backing.clear();
  await withFakeIndexedDb(async (idb) => {
    await db.saveUserValue('u_7:aerolog_s24_flights_v1', [flight('mine')]);
    await db.saveUserValue('u_7:aerolog_s24_accounts_v1', [{ email: 'a@example.com' }]);
    await db.saveUserValue('u_8:aerolog_s24_flights_v1', [flight('theirs')]);
    await db.eraseAccountData('7');
    assert.equal(await db.loadUserValue('u_7:aerolog_s24_flights_v1'), null);
    assert.equal(await db.loadUserValue('u_7:aerolog_s24_accounts_v1'), null);
    assert.deepEqual(await db.loadUserValue('u_8:aerolog_s24_flights_v1'), [flight('theirs')]);
    assert.deepEqual([...idb.keys()].filter((k) => k.includes('u_7:')), []);
  });
});

test('each account keeps its own Google key, sealed, and erasing the account removes it', async () => {
  backing.clear();
  const KEY = '222222222222-ownclientxyz.apps.googleusercontent.com';
  await withFakeIndexedDb(async (idb) => {
    db.setStorageAccount('7');
    const aKey = db.STORAGE_KEYS.GMAIL_KEY;
    assert.equal(aKey, 'u_7:aerolog_gmail_own_client_id_v1');
    assert.notEqual(aKey, `u_7:${db.LEGACY_CLIENT_ID_KEY}`, 'not the old key name that start-up deletes');
    await db.saveUserValue(aKey, KEY);
    assert.equal(await openSealed(idb, aKey), KEY);
    assert.equal(backing.has(aKey), false, 'no plaintext copy');

    db.setStorageAccount('8');
    assert.equal(await db.loadUserValue(db.STORAGE_KEYS.GMAIL_KEY), null, "another account never sees it");

    db.setStorageAccount('7');
    assert.equal(await db.loadUserValue(db.STORAGE_KEYS.GMAIL_KEY), KEY);
    await db.eraseAccountData('7');
    assert.equal(await db.loadUserValue(db.STORAGE_KEYS.GMAIL_KEY), null);
    db.setStorageAccount(null);
  });
});
