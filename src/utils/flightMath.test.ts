import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFlightIcs,
  buildGmailFlightQuery,
  computeFlightStats,
  extractIataFromInput,
  formatDateShort,
  haversineKm,
  isFlightUpcoming,
  matchesFlightSearchLocally,
  normalizeManualFlightNo,
  parseCsvRow,
  validateFlightRecord
} from './flightMath';
import { CURATED_AIRPORTS } from '../data/airports';
import { CURATED_AIRLINES } from '../data/airlines';
import type { FlightRecord } from '../types';

test('haversineKm calculates accurate great-circle distance', () => {
  const km = haversineKm('BLR', 'DEL', CURATED_AIRPORTS);
  assert.ok(km >= 1690 && km <= 1760, `Expected BLR-DEL ~1740 km, got ${km}`);
  assert.equal(haversineKm('BLR', 'BLR', CURATED_AIRPORTS), 0);
  assert.equal(haversineKm('XXX', 'BLR', CURATED_AIRPORTS), 0);
});

test('isFlightUpcoming respects explicit status and auto date threshold', () => {
  const autoPast: FlightRecord = {
    id: '1',
    date: '2025-12-01',
    airline: 'AI',
    flightNo: 'AI 133',
    from: 'BLR',
    to: 'CCU',
    depTime: '',
    arrTime: '',
    pnr: '',
    seat: '',
    cabin: 'Economy',
    status: 'auto'
  };
  const autoFuture: FlightRecord = { ...autoPast, id: '2', date: '2027-01-10' };
  const forcedUpcoming: FlightRecord = { ...autoPast, id: '3', status: 'upcoming' };
  const forcedPast: FlightRecord = { ...autoFuture, id: '4', status: 'past' };

  assert.equal(isFlightUpcoming(autoPast, '2026-11-30'), false);
  assert.equal(isFlightUpcoming(autoFuture, '2026-11-30'), true);
  assert.equal(isFlightUpcoming(forcedUpcoming, '2026-11-30'), true);
  assert.equal(isFlightUpcoming(forcedPast, '2026-11-30'), false);
});

test('computeFlightStats excludes upcoming trips from flown distance and counts I5 toward IX while keeping UK separate', () => {
  const flights: FlightRecord[] = [
    {
      id: 'past-i5',
      date: '2024-03-10',
      airline: 'I5',
      flightNo: 'I5 1532',
      from: 'BLR',
      to: 'DEL',
      depTime: '08:00',
      arrTime: '10:45',
      pnr: 'ABC123',
      seat: '12A',
      cabin: 'Economy',
      status: 'past'
    },
    {
      id: 'past-uk',
      date: '2024-04-12',
      airline: 'UK',
      flightNo: 'UK 814',
      from: 'DEL',
      to: 'BLR',
      depTime: '17:00',
      arrTime: '19:45',
      pnr: 'UK814P',
      seat: '6A',
      cabin: 'Economy',
      status: 'past'
    },
    {
      id: 'upcoming-qp',
      date: '2027-04-01',
      airline: 'QP',
      flightNo: 'QP 1350',
      from: 'BLR',
      to: 'BOM',
      depTime: '06:00',
      arrTime: '07:50',
      pnr: 'XYZ789',
      seat: '4F',
      cabin: 'Economy',
      status: 'upcoming'
    }
  ];

  const withCatalog = {
    ...CURATED_AIRLINES,
    Z9: {
      code: 'Z9',
      icao: 'ZZZ',
      name: 'Catalog Charter IN',
      country: 'IN',
      type: 'Global Carrier',
      active: true,
      isCatalogOnly: true,
      color: '#334155',
      accent: '#38bdf8',
      textColor: '#ffffff'
    }
  };
  const stats = computeFlightStats(flights, CURATED_AIRPORTS, withCatalog, '2026-11-30');
  assert.equal(stats.total, 3);
  assert.equal(stats.upcomingCount, 1);
  assert.equal(stats.airportsCount, 2); // BOM is only on upcoming flight
  assert.equal(stats.countriesCount, 1);
  assert.equal(stats.indiaFlownCount, 1); // I5 counts toward IX; UK preserved separately
  assert.equal(stats.indiaTotalCount, 9);
  assert.equal(stats.worldAirlinesFlownCount, 1); // IX (from I5); UK is legacy/inactive, QP is upcoming
  assert.equal(
    stats.worldAirlinesTotalCount,
    Object.values(CURATED_AIRLINES).filter((a) => a.active && !a.countsAs && !a.isCatalogOnly).length
  );
  assert.equal(stats.worldAirlinesLeft, stats.worldAirlinesTotalCount - 1);

  const withGlobalStats = computeFlightStats(
    [
      ...flights,
      {
        id: 'past-sq',
        date: '2025-05-01',
        airline: 'SQ',
        flightNo: 'SQ 503',
        from: 'BLR',
        to: 'SIN',
        depTime: '23:05',
        arrTime: '06:05',
        pnr: 'SQ503A',
        seat: '19A',
        cabin: 'Economy',
        status: 'past'
      }
    ],
    CURATED_AIRPORTS,
    withCatalog,
    '2026-11-30'
  );
  assert.equal(withGlobalStats.worldAirlinesFlownCount, 2);
  assert.equal(stats.totalKm, haversineKm('BLR', 'DEL', CURATED_AIRPORTS) * 2);
});

test('buildFlightIcs handles overnight arrivals cleanly without CR/LF injection', () => {
  const redEye: FlightRecord = {
    id: 'redeye_1',
    date: '2026-12-18',
    airline: 'SQ',
    flightNo: 'SQ 503',
    from: 'BLR',
    to: 'SIN',
    depTime: '23:05',
    arrTime: '06:05',
    pnr: 'ABCDEF',
    seat: '19A',
    cabin: 'Economy',
    status: 'upcoming'
  };

  const ics = buildFlightIcs(redEye, '2026-11-30');
  assert.match(ics, /DTSTART:20261218T230500/);
  assert.match(ics, /DTEND:20261219T060500/);
  assert.match(ics, /SUMMARY:SQ 503 \(BLR to SIN\)/);
});

test('extractIataFromInput and validateFlightRecord sanitize formatted combobox values', () => {
  assert.equal(extractIataFromInput('BLR — Bengaluru, India', 3), 'BLR');
  assert.equal(extractIataFromInput('6e — IndiGo', 2), '6E');

  const valid = validateFlightRecord({
    from: 'blr',
    to: 'sin',
    airline: 'sq',
    flightNo: 'sq 503',
    date: '2026-12-18',
    depTime: '23:05',
    arrTime: '06:05',
    status: 'auto'
  });
  assert.ok(valid);
  if (!valid) throw new Error('Expected valid flight');
  assert.equal(valid.from, 'BLR');
  assert.equal(valid.airline, 'SQ');

  assert.equal(normalizeManualFlightNo('FR FR 1234', 'FR'), 'FR 1234');
  assert.equal(normalizeManualFlightNo('1234', 'FR'), 'FR 1234');
  assert.equal(normalizeManualFlightNo('6E975', '6E'), '6E 975');

  assert.equal(validateFlightRecord({ from: 'BLR', to: 'BLR', airline: 'AI', date: '2026-12-18' }), null);
  assert.equal(validateFlightRecord({ from: 'BLR', to: 'DEL', airline: 'INVALID', date: '2026-12-18' }), null);
});

test('parseCsvRow and buildGmailFlightQuery handle quoted fields cleanly', () => {
  const row = parseCsvRow('3024,"Bengaluru, Kempegowda Intl","India","BLR"');
  assert.deepEqual(row, ['3024', 'Bengaluru, Kempegowda Intl', 'India', 'BLR']);

  const q = buildGmailFlightQuery({
    tickets: ['e-ticket', 'PNR', 'trip summary'],
    airlines: ['IndiGo', 'Air India']
  });
  // Ticket phrases and airline names are alternatives (OR), never both required
  assert.ok(q.startsWith('{"boarding pass" "e-ticket" '));
  assert.ok(q.includes('"trip summary"}'));
  assert.ok(q.endsWith('OR ((IndiGo OR "Air India") (flight OR booking OR ticket OR itinerary OR reservation OR PNR))'));
  assert.equal((q.match(/"e-ticket"/g) || []).length, 1);
});

test('matchesFlightSearchLocally mirrors the Gmail flight search', () => {
  const none = { tickets: [], airlines: [] };
  assert.equal(matchesFlightSearchLocally('Your Boarding Pass Confirmation', none), true);
  assert.equal(matchesFlightSearchLocally('Monthly newsletter: 20% off shoes', none), false);
  assert.equal(matchesFlightSearchLocally('Your flight booking is confirmed', none), true);
  assert.equal(matchesFlightSearchLocally('Flights on sale this weekend', none), false);
  const vistara = { tickets: [], airlines: ['Vistara'] };
  assert.equal(matchesFlightSearchLocally('Vistara: your ticket for Friday', vistara), true);
  assert.equal(matchesFlightSearchLocally('Vistara: your ticket for Friday', none), false);
  assert.equal(matchesFlightSearchLocally('Vistara lounge offers', vistara), false);
  assert.equal(matchesFlightSearchLocally('Your TICKET NUMBER is 123', { tickets: ['ticket number'], airlines: [] }), true);
});

test('formatDateShort formats ISO dates and never passes other text through', () => {
  assert.equal(formatDateShort('2024-03-07'), '07 Mar 2024');
  assert.equal(formatDateShort(''), '—');
  assert.equal(formatDateShort('<img src=x onerror=alert(1)>'), '—');
  assert.equal(formatDateShort('2024-<b>-01'), '—');
});
