import test from 'node:test';
import assert from 'node:assert/strict';
import * as db from './db';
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
