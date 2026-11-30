import test from 'node:test';
import assert from 'node:assert/strict';
import { CABIN_CLASSES, CABIN_COLORS, normalizeCabin } from './cabins';
import { validateFlightRecord } from '../utils/flightMath';
import { buildCorridors } from '../map/corridors';
import type { FlightRecord } from '../types';

test('there are exactly four classes, each with its own colour', () => {
  assert.deepEqual([...CABIN_CLASSES], ['Economy', 'Premium Economy', 'Business', 'First']);
  const colors = CABIN_CLASSES.map((c) => CABIN_COLORS[c].toLowerCase());
  assert.equal(new Set(colors).size, 4);
});

test('normalizeCabin folds every cabin wording into the four classes', () => {
  const cases: Array<[unknown, string]> = [
    ['Economy', 'Economy'],
    ['economy', 'Economy'],
    ['Basic Economy', 'Economy'],
    ['Economy Plus', 'Economy'],
    ['Comfort+', 'Economy'],
    ['Private / Charter', 'Economy'],
    ['', 'Economy'],
    [undefined, 'Economy'],
    [null, 'Economy'],
    ['Y', 'Economy'],
    ['Premium Economy', 'Premium Economy'],
    ['premium_economy', 'Premium Economy'],
    ['Prem. Eco', 'Premium Economy'],
    ['PREMIUM ECONOMY CLASS', 'Premium Economy'],
    ['Premium Select', 'Premium Economy'],
    ['World Traveller Plus', 'Premium Economy'],
    ['Premium', 'Premium Economy'],
    ['W', 'Premium Economy'],
    ['Business', 'Business'],
    ['Business Class', 'Business'],
    ['Club World', 'Business'],
    ['Upper Class', 'Business'],
    ['Polaris', 'Business'],
    ['Delta One', 'Business'],
    ['J', 'Business'],
    ['C', 'Business'],
    ['First', 'First'],
    ['First Class', 'First'],
    ['Suites', 'First'],
    ['La Première', 'First'],
    ['F', 'First']
  ];
  for (const [raw, want] of cases) {
    assert.equal(normalizeCabin(raw), want, `normalizeCabin(${JSON.stringify(raw)})`);
  }
});

test('stored flights with old cabin values load as one of the four classes', () => {
  const base = { id: 'x', date: '2025-01-01', airline: '6E', flightNo: '6E 1', from: 'BLR', to: 'CCU', status: 'past' };
  assert.equal(validateFlightRecord({ ...base, cabin: 'Basic Economy' })?.cabin, 'Economy');
  assert.equal(validateFlightRecord({ ...base, cabin: 'Private / Charter' })?.cabin, 'Economy');
  assert.equal(validateFlightRecord({ ...base })?.cabin, 'Economy');
  assert.equal(validateFlightRecord({ ...base, cabin: 'business' })?.cabin, 'Business');
  assert.equal(validateFlightRecord({ ...base, cabin: 'Premium Economy' })?.cabin, 'Premium Economy');
});

function flight(id: string, from: string, to: string, cabin: FlightRecord['cabin'], date = '2025-01-01', airline = '6E'): FlightRecord {
  return { id, date, airline, flightNo: `${airline} 1`, from, to, depTime: '', arrTime: '', pnr: '', seat: '', cabin, status: 'auto' };
}

test('map routes are split by class so each arc has a single class colour', () => {
  const corridors = buildCorridors(
    [
      flight('a', 'BLR', 'CCU', 'Economy'),
      flight('b', 'CCU', 'BLR', 'Economy'),
      flight('c', 'BLR', 'CCU', 'Business'),
      flight('d', 'BLR', 'CCU', 'First'),
      flight('e', 'BLR', 'CCU', 'Premium Economy', '2099-01-01')
    ],
    '2026-01-01'
  );
  const summary = corridors.map((c) => `${c.cabin}:${c.upcoming ? 'U' : 'P'}:${c.flights.map((f) => f.id).join('')}`);
  // Economy drawn first and First last, so premium arcs sit on top
  assert.deepEqual(summary, ['Economy:P:ab', 'Premium Economy:U:e', 'Business:P:c', 'First:P:d']);
});
