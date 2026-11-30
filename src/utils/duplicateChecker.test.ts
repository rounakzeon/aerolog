import test from 'node:test';
import assert from 'node:assert/strict';
import {
  autoRemoveExactDuplicates,
  findAmbiguousDuplicateGroups,
  makePairKey
} from './duplicateChecker';
import { BASELINE_FLIGHTS } from '../data/baseline';
import type { FlightRecord } from '../types';

function makeFlight(overrides: Partial<FlightRecord> = {}): FlightRecord {
  return {
    id: overrides.id || 'f_1',
    date: '2026-05-10',
    airline: '6E',
    flightNo: '6E 975',
    from: 'BLR',
    to: 'CCU',
    depTime: '20:45',
    arrTime: '23:15',
    pnr: 'ABC123',
    seat: '2A',
    cabin: 'Economy',
    aircraft: 'A321',
    operatingAirline: '',
    status: 'past',
    ...overrides
  };
}

test('autoRemoveExactDuplicates removes exact duplicates and merges richer fields', () => {
  const sparse = makeFlight({
    id: 'f_sparse',
    pnr: '',
    seat: '',
    depTime: '',
    arrTime: '',
    aircraft: ''
  });
  const rich = makeFlight({
    id: 'f_rich',
    pnr: 'XYZ999',
    seat: '4F',
    depTime: '20:45',
    arrTime: '23:15',
    aircraft: 'Airbus A321neo'
  });
  const distinct = makeFlight({
    id: 'f_return',
    from: 'CCU',
    to: 'BLR',
    flightNo: '6E 976',
    pnr: 'XYZ999'
  });

  const res = autoRemoveExactDuplicates([sparse, rich, distinct]);
  assert.equal(res.removedCount, 1);
  assert.equal(res.flights.length, 2);
  const kept = res.flights.find((f) => f.from === 'BLR');
  assert.ok(kept);
  assert.equal(kept.id, 'f_rich');
  assert.equal(kept.pnr, 'XYZ999');
  assert.equal(kept.seat, '4F');
  assert.equal(kept.aircraft, 'Airbus A321neo');
});

test('autoRemoveExactDuplicates keeps flights with conflicting PNR or time for manual review', () => {
  const f1 = makeFlight({ id: 'f1', pnr: 'PNR111', seat: '4A', depTime: '09:00' });
  const f2 = makeFlight({ id: 'f2', pnr: 'PNR222', seat: '4B', depTime: '09:00' });

  const dedup = autoRemoveExactDuplicates([f1, f2]);
  assert.equal(dedup.removedCount, 0);
  assert.equal(dedup.flights.length, 2);

  const groups = findAmbiguousDuplicateGroups(dedup.flights);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].reason, 'exact_conflict_meta');
  assert.match(groups[0].explanation, /PNR111 vs PNR222/);
});

test('findAmbiguousDuplicateGroups detects same-route-same-date, adjacent dates, and same-PNR different dates', () => {
  const sameRouteA = makeFlight({
    id: 'sr_1',
    date: '2026-06-01',
    airline: 'AI',
    flightNo: 'AI 133',
    from: 'BLR',
    to: 'DEL',
    depTime: '09:00',
    arrTime: '11:45',
    pnr: 'P11111'
  });
  const sameRouteB = makeFlight({
    id: 'sr_2',
    date: '2026-06-01',
    airline: 'SQ',
    flightNo: 'SQ 503',
    from: 'BLR',
    to: 'DEL',
    depTime: '09:10',
    arrTime: '11:55',
    pnr: ''
  });

  const adjA = makeFlight({
    id: 'adj_1',
    date: '2026-08-14',
    airline: 'EK',
    flightNo: 'EK 569',
    from: 'BLR',
    to: 'DXB',
    depTime: '23:55',
    pnr: 'EK1234'
  });
  const adjB = makeFlight({
    id: 'adj_2',
    date: '2026-08-15',
    airline: 'EK',
    flightNo: 'EK 569',
    from: 'BLR',
    to: 'DXB',
    depTime: '00:15',
    pnr: ''
  });

  const pnrA = makeFlight({
    id: 'pnr_1',
    date: '2026-09-10',
    airline: 'FR',
    flightNo: 'FR 101',
    from: 'STN',
    to: 'DUB',
    pnr: 'RESCHD',
    seat: '12A'
  });
  const pnrB = makeFlight({
    id: 'pnr_2',
    date: '2026-09-18',
    airline: 'FR',
    flightNo: 'FR 105',
    from: 'STN',
    to: 'DUB',
    pnr: 'RESCHD',
    seat: ''
  });

  const groups = findAmbiguousDuplicateGroups([sameRouteA, sameRouteB, adjA, adjB, pnrA, pnrB]);
  assert.equal(groups.length, 3);
  assert.deepEqual(
    groups.map((g) => g.reason).sort(),
    ['adjacent_date_flight', 'same_pnr_route', 'same_route_date']
  );

  // Recommended keep should be the richer record in each group
  const srGroup = groups.find((g) => g.reason === 'same_route_date')!;
  assert.equal(srGroup.recommendedKeepId, 'sr_1');
  assert.deepEqual(srGroup.suggestedRemoveIds, ['sr_2']);
});

test('findAmbiguousDuplicateGroups respects dismissed pairs and ignores round-trips', () => {
  const out = makeFlight({
    id: 'rt_1',
    date: '2026-10-01',
    from: 'BLR',
    to: 'SIN',
    pnr: 'ROUND1'
  });
  const ret = makeFlight({
    id: 'rt_2',
    date: '2026-10-01',
    from: 'SIN',
    to: 'BLR',
    pnr: 'ROUND1'
  });

  assert.equal(findAmbiguousDuplicateGroups([out, ret]).length, 0);

  const dupA = makeFlight({ id: 'd_1', date: '2026-10-02', flightNo: '6E 101', from: 'DEL', to: 'BOM', pnr: 'A1' });
  const dupB = makeFlight({ id: 'd_2', date: '2026-10-02', flightNo: '6E 205', from: 'DEL', to: 'BOM', pnr: 'B2' });

  assert.equal(findAmbiguousDuplicateGroups([dupA, dupB]).length, 1);
  assert.equal(
    findAmbiguousDuplicateGroups([dupA, dupB], [makePairKey('d_1', 'd_2')]).length,
    0
  );
});

test('BASELINE_FLIGHTS contains zero exact or ambiguous duplicates', () => {
  const dedup = autoRemoveExactDuplicates(BASELINE_FLIGHTS);
  assert.equal(dedup.removedCount, 0);
  const groups = findAmbiguousDuplicateGroups(BASELINE_FLIGHTS);
  assert.equal(groups.length, 0);
});
