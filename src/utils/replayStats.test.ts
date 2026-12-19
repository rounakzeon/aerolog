import test from 'node:test';
import assert from 'node:assert/strict';
import { computeReplayStats, formatYearMonth, replayStatTiles } from './replayStats';
import { haversineKm } from './flightMath';
import { CURATED_AIRPORTS } from '../data/airports';
import { CURATED_AIRLINES } from '../data/airlines';
import type { FlightRecord } from '../types';

const fl = (id: string, date: string, airline: string, from: string, to: string, status: FlightRecord['status'] = 'auto'): FlightRecord => ({
  id, date, airline, flightNo: `${airline} 1`, from, to, depTime: '', arrTime: '', pnr: '', seat: '', cabin: 'Economy', status
});

test('computeReplayStats sums distance, laps and picks the top route, airline and month', () => {
  const flights = [
    fl('1', '2024-03-02', 'AI', 'DEL', 'BLR'),
    fl('2', '2024-03-20', 'AI', 'BLR', 'DEL'),
    fl('3', '2024-07-01', '6E', 'DEL', 'SIN'),
    fl('4', '2027-01-05', 'AI', 'DEL', 'BLR')
  ];
  const s = computeReplayStats(flights, CURATED_AIRPORTS, CURATED_AIRLINES, '2026-12-19');
  const km = haversineKm('DEL', 'BLR', CURATED_AIRPORTS) * 3 + haversineKm('DEL', 'SIN', CURATED_AIRPORTS);
  assert.equal(s.flights, 4);
  assert.equal(s.upcoming, 1);
  assert.equal(s.distanceKm, km);
  assert.ok(Math.abs(s.earthLaps - km / 40075) < 1e-9);
  assert.equal(s.airports, 3);
  assert.equal(s.countries, 2);
  assert.equal(s.airlines, 2);
  assert.equal(s.routes, 2);
  assert.equal(s.domestic, 3);
  assert.equal(s.international, 1);
  assert.deepEqual(s.longest && [s.longest.from, s.longest.to], ['DEL', 'SIN']);
  assert.deepEqual(s.topRoute, { a: 'BLR', b: 'DEL', count: 3 });
  assert.equal(s.topAirline?.code, 'AI');
  assert.equal(s.topAirline?.count, 3);
  assert.equal(s.topAirport?.code, 'DEL');
  assert.deepEqual(s.busiestMonth, { month: '2024-03', count: 2 });
  assert.equal(s.firstDate, '2024-03-02');
  assert.equal(s.lastDate, '2027-01-05');
});

test('computeReplayStats on no flights is all zero', () => {
  const s = computeReplayStats([], CURATED_AIRPORTS, CURATED_AIRLINES, '2026-12-19');
  assert.equal(s.flights, 0);
  assert.equal(s.distanceKm, 0);
  assert.equal(s.hoursAirborne, 0);
  assert.equal(s.longest, null);
  assert.equal(s.topRoute, null);
});

test('replayStatTiles shows Earth laps and the upcoming count', () => {
  const s = computeReplayStats(
    [fl('1', '2024-03-02', 'AI', 'DEL', 'BLR'), fl('2', '2027-01-05', 'AI', 'BLR', 'DEL')],
    CURATED_AIRPORTS, CURATED_AIRLINES, '2026-12-19'
  );
  const { hero, facts } = replayStatTiles(s);
  assert.equal(hero[0].label, 'Distance flown');
  assert.match(hero[0].note || '', /× around Earth/);
  assert.equal(hero[1].value, '2');
  assert.equal(hero[1].note, '1 still upcoming');
  assert.ok(facts.some((t) => t.label === 'Top route'));
  assert.equal(formatYearMonth('2024-03'), 'Mar 2024');
});
