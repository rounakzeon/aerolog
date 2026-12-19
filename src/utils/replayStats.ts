import type { Airline, Airport, FlightRecord } from '../types';
import { getAirlineMeta } from '../data/airlines';
import { getTodayIso, haversineKm, isFlightUpcoming } from './flightMath';

export const EARTH_CIRCUMFERENCE_KM = 40075;
export const EARTH_MOON_KM = 384400;
/** Typical airliner cruise speed used for the time-in-the-air estimate. */
const CRUISE_KMH = 800;
/** Taxi, climb and descent time added to every flight. */
const GROUND_HOURS_PER_FLIGHT = 0.5;

export interface ReplayStats {
  flights: number;
  upcoming: number;
  distanceKm: number;
  earthLaps: number;
  /** Share of the Earth–Moon distance covered (1 = reached the Moon). */
  moonShare: number;
  hoursAirborne: number;
  airports: number;
  countries: number;
  airlines: number;
  routes: number;
  domestic: number;
  international: number;
  longest: { from: string; to: string; km: number } | null;
  shortest: { from: string; to: string; km: number } | null;
  topRoute: { a: string; b: string; count: number } | null;
  topAirline: { code: string; name: string; count: number } | null;
  topAirport: { code: string; city: string; visits: number } | null;
  busiestMonth: { month: string; count: number } | null;
  firstDate: string;
  lastDate: string;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2024-03" → "Mar 2024" */
export function formatYearMonth(ym: string): string {
  const [y, m] = ym.split('-');
  return `${MONTHS[parseInt(m, 10) - 1] || m} ${y}`;
}

function topEntry<K>(counts: Map<K, number>): [K, number] | null {
  let best: [K, number] | null = null;
  counts.forEach((n, k) => {
    if (!best || n > best[1]) best = [k, n];
  });
  return best;
}

/** Recap figures for the flights a replay showed, for the stats panel at its end. */
export function computeReplayStats(
  flights: FlightRecord[],
  airports: Record<string, Airport>,
  airlines: Record<string, Airline>,
  todayIso = getTodayIso()
): ReplayStats {
  let distanceKm = 0;
  let upcoming = 0;
  let domestic = 0;
  let international = 0;
  let longest: ReplayStats['longest'] = null;
  let shortest: ReplayStats['shortest'] = null;
  const airportVisits = new Map<string, number>();
  const countrySet = new Set<string>();
  const airlineCounts = new Map<string, number>();
  const routeCounts = new Map<string, number>();
  const monthCounts = new Map<string, number>();
  let firstDate = '';
  let lastDate = '';

  flights.forEach((f) => {
    if (isFlightUpcoming(f, todayIso)) upcoming += 1;
    const km = haversineKm(f.from, f.to, airports);
    distanceKm += km;
    if (km > 0 && (!longest || km > longest.km)) longest = { from: f.from, to: f.to, km };
    if (km > 0 && (!shortest || km < shortest.km)) shortest = { from: f.from, to: f.to, km };

    [f.from, f.to].forEach((c) => {
      airportVisits.set(c, (airportVisits.get(c) || 0) + 1);
      if (airports[c]) countrySet.add(airports[c].country);
    });
    const fromCountry = airports[f.from]?.country;
    const toCountry = airports[f.to]?.country;
    if (fromCountry && toCountry) {
      if (fromCountry === toCountry) domestic += 1;
      else international += 1;
    }

    const airline = getAirlineMeta(f.airline, airlines).countsAs || f.airline;
    airlineCounts.set(airline, (airlineCounts.get(airline) || 0) + 1);
    const pair = [f.from, f.to].sort().join('-');
    routeCounts.set(pair, (routeCounts.get(pair) || 0) + 1);
    const month = f.date.slice(0, 7);
    monthCounts.set(month, (monthCounts.get(month) || 0) + 1);
    if (!firstDate || f.date < firstDate) firstDate = f.date;
    if (!lastDate || f.date > lastDate) lastDate = f.date;
  });

  const route = topEntry(routeCounts);
  const airline = topEntry(airlineCounts);
  const airport = topEntry(airportVisits);
  const month = topEntry(monthCounts);

  return {
    flights: flights.length,
    upcoming,
    distanceKm,
    earthLaps: distanceKm / EARTH_CIRCUMFERENCE_KM,
    moonShare: distanceKm / EARTH_MOON_KM,
    hoursAirborne: flights.length ? distanceKm / CRUISE_KMH + flights.length * GROUND_HOURS_PER_FLIGHT : 0,
    airports: airportVisits.size,
    countries: countrySet.size,
    airlines: airlineCounts.size,
    routes: routeCounts.size,
    domestic,
    international,
    longest,
    shortest,
    topRoute: route ? { a: route[0].split('-')[0], b: route[0].split('-')[1], count: route[1] } : null,
    topAirline: airline
      ? { code: airline[0], name: getAirlineMeta(airline[0], airlines).name, count: airline[1] }
      : null,
    topAirport: airport
      ? { code: airport[0], city: airports[airport[0]]?.city || airport[0], visits: airport[1] }
      : null,
    busiestMonth: month ? { month: month[0], count: month[1] } : null,
    firstDate,
    lastDate
  };
}

export interface StatTile {
  label: string;
  value: string;
  note?: string;
}

/** The recap as display tiles, shared by the on-screen panel and the replay video. */
export function replayStatTiles(s: ReplayStats): { hero: StatTile[]; facts: StatTile[] } {
  const n = (v: number) => Math.round(v).toLocaleString('en-US');
  const laps = s.earthLaps >= 10 ? s.earthLaps.toFixed(0) : s.earthLaps.toFixed(1);
  const hours = Math.round(s.hoursAirborne);
  const hero: StatTile[] = [
    {
      label: 'Distance flown',
      value: `${n(s.distanceKm)} km`,
      note:
        s.moonShare >= 1
          ? `${laps}× around Earth · ${s.moonShare.toFixed(1)}× to the Moon`
          : `${laps}× around Earth`
    },
    {
      label: 'Flights',
      value: n(s.flights),
      note: s.upcoming ? `${s.upcoming} still upcoming` : `${s.domestic} domestic · ${s.international} international`
    },
    {
      label: 'Time in the air',
      value: hours >= 48 ? `≈ ${(hours / 24).toFixed(1)} days` : `≈ ${hours} h`,
      note: hours >= 48 ? `about ${n(hours)} hours` : undefined
    }
  ];
  const facts: StatTile[] = [
    { label: 'Airports', value: n(s.airports) },
    { label: 'Countries', value: n(s.countries) },
    { label: 'Airlines', value: n(s.airlines) },
    { label: 'Routes', value: n(s.routes) }
  ];
  if (s.longest) {
    facts.push({ label: 'Longest flight', value: `${s.longest.from} → ${s.longest.to}`, note: `${n(s.longest.km)} km` });
  }
  if (s.topRoute && s.topRoute.count > 1) {
    facts.push({ label: 'Top route', value: `${s.topRoute.a} ⇄ ${s.topRoute.b}`, note: `${s.topRoute.count} flights` });
  }
  if (s.topAirline) {
    facts.push({ label: 'Top airline', value: s.topAirline.name, note: `${s.topAirline.count} flights` });
  }
  if (s.topAirport) {
    facts.push({ label: 'Home base', value: `${s.topAirport.city} (${s.topAirport.code})`, note: `${s.topAirport.visits} visits` });
  }
  if (s.busiestMonth && s.flights > 1) {
    facts.push({ label: 'Busiest month', value: formatYearMonth(s.busiestMonth.month), note: `${s.busiestMonth.count} flights` });
  }
  return { hero, facts };
}
