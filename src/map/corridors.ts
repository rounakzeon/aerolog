import type { CorridorGroup, FlightRecord } from '../types';
import { cabinRank, normalizeCabin } from '../data/cabins';
import { isFlightUpcoming } from '../utils/flightMath';

/**
 * Groups flights into the arcs drawn on the map: one arc per airport pair (either direction),
 * airline, travel class and past/upcoming, so every arc has a single class colour. Arcs are
 * returned in drawing order, Economy first and First last, so the rarer classes sit on top.
 */
export function buildCorridors(flights: FlightRecord[], todayIso: string): CorridorGroup[] {
  const corridorMap = new Map<string, CorridorGroup>();
  flights.forEach((f) => {
    const up = isFlightUpcoming(f, todayIso);
    const cabin = normalizeCabin(f.cabin);
    const key = `${[f.from, f.to].sort().join('-')}|${f.airline}|${cabin}|${up ? 'U' : 'P'}`;
    let group = corridorMap.get(key);
    if (!group) {
      group = { from: f.from, to: f.to, airline: f.airline, cabin, upcoming: up, flights: [] };
      corridorMap.set(key, group);
    }
    group.flights.push(f);
  });
  // Array.prototype.sort is stable, so arcs of the same class keep their first-seen order
  return Array.from(corridorMap.values()).sort((a, b) => cabinRank(a.cabin) - cabinRank(b.cabin));
}
