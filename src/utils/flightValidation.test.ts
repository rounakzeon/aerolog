import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CONTINENT_OPTIONS,
  applyPassengerFilterToCandidates,
  extractPassengerNames,
  getContinentForCountry,
  getContinentLabel,
  isLegitAirline,
  isLegitAirlineRoute,
  isValidPnr,
  matchesPassengerKeyword,
  removeHallucinatedFlights
} from './flightValidation';
import { CURATED_AIRLINES } from '../data/airlines';
import { CURATED_AIRPORTS } from '../data/airports';
import type { FlightRecord, ScannedCandidate } from '../types';

test('isValidPnr validates realistic booking codes and rejects numeric/stopword tokens', () => {
  assert.equal(isValidPnr('7K9M2P'), true);
  assert.equal(isValidPnr('SQ884K'), true);
  assert.equal(isValidPnr('123456'), false); // digits only
  assert.equal(isValidPnr('CONFIRM'), false);
  assert.equal(isValidPnr('BOOKING'), false);
  assert.equal(isValidPnr('ABCD'), false); // too short
  assert.equal(isValidPnr(''), false);
});

test('isLegitAirline rejects catalogOnly/unknown airlines and accepts curated carriers', () => {
  assert.equal(isLegitAirline('6E', CURATED_AIRLINES), true);
  assert.equal(isLegitAirline('SQ', CURATED_AIRLINES), true);
  assert.equal(isLegitAirline('XX', CURATED_AIRLINES), false);

  const withCatalogOnly = {
    ...CURATED_AIRLINES,
    Z9: {
      code: 'Z9',
      icao: 'ZZZ',
      name: 'Random Charter',
      country: 'US',
      type: 'Global Carrier',
      active: true,
      isCatalogOnly: true,
      color: '#000',
      accent: '#fff',
      textColor: '#fff'
    }
  };
  assert.equal(isLegitAirline('Z9', withCatalogOnly), false);
});

test('isLegitAirlineRoute validates home-hub, pan-European, and fifth-freedom routes while rejecting hallucinations', () => {
  assert.equal(isLegitAirlineRoute('6E', 'BLR', 'DEL', CURATED_AIRPORTS, CURATED_AIRLINES), true);
  assert.equal(isLegitAirlineRoute('6E', 'DEL', 'DXB', CURATED_AIRPORTS, CURATED_AIRLINES), true);
  assert.equal(isLegitAirlineRoute('6E', 'JFK', 'LHR', CURATED_AIRPORTS, CURATED_AIRLINES), false);
  assert.equal(isLegitAirlineRoute('9I', 'BLR', 'BOM', CURATED_AIRPORTS, CURATED_AIRLINES), true);
  assert.equal(isLegitAirlineRoute('9I', 'BLR', 'LHR', CURATED_AIRPORTS, CURATED_AIRLINES), false);
  // Pan-European single market
  assert.equal(isLegitAirlineRoute('FR', 'STN', 'BCN', CURATED_AIRPORTS, CURATED_AIRLINES), true);
  assert.equal(isLegitAirlineRoute('FR', 'JFK', 'LAX', CURATED_AIRPORTS, CURATED_AIRLINES), false);
  // Fifth-freedom SQ SIN->FRA->JFK
  assert.equal(isLegitAirlineRoute('SQ', 'FRA', 'JFK', CURATED_AIRPORTS, CURATED_AIRLINES), true);
  assert.equal(isLegitAirlineRoute('SQ', 'DEL', 'BOM', CURATED_AIRPORTS, CURATED_AIRLINES), false);
});

test('removeHallucinatedFlights removes unverified missing-PNR, bogus routes, and generic flight numbers while keeping starter & manual flights', () => {
  const starter = (id: string, flightNo: string, from: string, to: string): FlightRecord => ({
    id,
    date: '2022-06-12',
    airline: flightNo.slice(0, 2),
    flightNo,
    from,
    to,
    depTime: '',
    arrTime: '',
    pnr: '',
    seat: '',
    cabin: 'Economy',
    status: 'past',
    source: 'baseline'
  });
  const flights: FlightRecord[] = [
    starter('starter_a', '6E 101', 'BLR', 'DEL'),
    starter('starter_b', 'AI 202', 'DEL', 'BOM'),
    {
      id: 'manual_no_pnr',
      date: '2025-10-01',
      airline: 'AI',
      flightNo: 'AI 505',
      from: 'BLR',
      to: 'DEL',
      depTime: '10:00',
      arrTime: '12:45',
      pnr: '',
      seat: '',
      cabin: 'Economy',
      status: 'past',
      source: 'manual'
    },
    {
      id: 'hall_no_pnr',
      date: '2025-10-02',
      airline: '6E',
      flightNo: '6E 312',
      from: 'BLR',
      to: 'DEL',
      depTime: '',
      arrTime: '',
      pnr: '',
      seat: '',
      cabin: 'Economy',
      status: 'past',
      source: 'scan'
    },
    {
      id: 'hall_bogus_route',
      date: '2025-10-03',
      airline: '9I',
      flightNo: '9I 811',
      from: 'JFK',
      to: 'LHR',
      depTime: '',
      arrTime: '',
      pnr: 'ABC123',
      seat: '',
      cabin: 'Economy',
      status: 'past',
      source: 'scan'
    },
    {
      id: 'hall_generic_fn',
      date: '2025-10-04',
      airline: '6E',
      flightNo: '6E FLIGHT',
      from: 'BLR',
      to: 'DEL',
      depTime: '',
      arrTime: '',
      pnr: 'XYZ987',
      seat: '',
      cabin: 'Economy',
      status: 'past',
      source: 'scan'
    }
  ];

  const res = removeHallucinatedFlights(flights, CURATED_AIRPORTS, CURATED_AIRLINES);
  assert.equal(res.removedCount, 3);
  assert.deepEqual(
    res.flights.map((f) => f.id),
    ['starter_a', 'starter_b', 'manual_no_pnr']
  );
});

test('All curated airline countries map cleanly to continents', () => {
  assert.equal(CONTINENT_OPTIONS.length, 7);
  assert.equal(getContinentLabel('EU'), 'Europe');
  for (const al of Object.values(CURATED_AIRLINES)) {
    assert.ok(
      getContinentForCountry(al.country),
      `Expected continent mapping for airline ${al.code} country ${al.country}`
    );
  }
});

test('extractPassengerNames & matchesPassengerKeyword handle titles, IATA slashes, greetings, and case-insensitive multi-token search', () => {
  const email = `
    Dear Traveller,
    Booking Reference: 7K9M2P
    Passenger: Mr. Jordan Lee, SHARMA/ALEXANDER MS
    2. Dr. Priya Nair
  `;
  const names = extractPassengerNames(email);
  assert.equal(names.length, 3);
  assert.equal(matchesPassengerKeyword(names, 'jordan'), 'matched');
  assert.equal(matchesPassengerKeyword(names, 'ALEXANDER SHARMA'), 'matched');
  assert.equal(matchesPassengerKeyword(names, 'john, priya'), 'matched');
  assert.equal(matchesPassengerKeyword(names, 'rahul'), 'mismatch');
  assert.equal(matchesPassengerKeyword([], 'jordan'), 'unknown');

  const greetingOnly = extractPassengerNames('Dear Traveller, Your booking is confirmed.');
  assert.deepEqual(greetingOnly, []);

  const candidates: ScannedCandidate[] = [
    {
      cid: 'c1',
      source: 'Gmail',
      airline: 'SQ',
      flightNo: 'SQ 503',
      from: 'BLR',
      to: 'SIN',
      routeMissing: false,
      date: '2027-03-28',
      depTime: '23:05',
      arrTime: '06:05',
      pnr: 'SQ884K',
      seat: '19A',
      cabin: 'Economy',
      status: 'upcoming',
      isCancelled: false,
      passengers: ['Alex Sharma']
    },
    {
      cid: 'c2',
      source: 'Gmail',
      airline: 'AI',
      flightNo: 'AI 2806',
      from: 'BLR',
      to: 'DEL',
      routeMissing: false,
      date: '2027-12-18',
      depTime: '06:45',
      arrTime: '09:30',
      pnr: '7K9M2P',
      seat: '11F',
      cabin: 'Economy',
      status: 'upcoming',
      isCancelled: false,
      passengers: []
    }
  ];

  const filtered = applyPassengerFilterToCandidates(candidates, { enabled: true, keyword: 'alex' });
  assert.equal(filtered[0].passengerMatchStatus, 'matched');
  assert.equal(filtered[0].selected, true);
  assert.equal(filtered[1].passengerMatchStatus, 'unknown');
  assert.equal(filtered[1].selected, false);
});
