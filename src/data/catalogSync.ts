import type { Airline, Airport } from '../types';
import { BASELINE_PLANES, CURATED_AIRPORTS, resolveCountryName } from './airports';
import { CURATED_AIRLINES } from './airlines';
import { AeroDB, STORAGE_KEYS } from '../storage/db';
import { hashColorForCode, parseCsvRow } from '../utils/flightMath';

const CATALOG_TTL_MS = 14 * 24 * 60 * 60 * 1000;

interface CachedOurAirports {
  ts: number;
  data: Airport[];
}

interface CachedOpenFlights {
  ts: number;
  airlines: Airline[];
  planes: string[];
}

export function mergeAirportsInto(
  target: Record<string, Airport>,
  entries: Airport[]
): number {
  let added = 0;
  for (const ap of entries) {
    if (ap && ap.code && !target[ap.code]) {
      target[ap.code] = ap;
      added++;
    }
  }
  return added;
}

export function mergeAirlinesInto(
  target: Record<string, Airline>,
  entries: Airline[]
): number {
  let added = 0;
  for (const al of entries) {
    if (al && al.code && !target[al.code]) {
      target[al.code] = al;
      added++;
    }
  }
  return added;
}

export function parseOurAirportsCsv(csvText: string): Airport[] {
  const lines = csvText.split(/\r?\n/);
  const parsed: Airport[] = [];
  for (let i = 1; i < lines.length; i++) {
    const ln = lines[i];
    if (!ln || !ln.includes('airport')) continue;
    const c = parseCsvRow(ln);
    const type = c[2];
    if (type !== 'large_airport' && type !== 'medium_airport' && type !== 'small_airport') continue;
    const iata = (c[13] || '').trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(iata)) continue;
    const lat = parseFloat(c[4]);
    const lng = parseFloat(c[5]);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    const isoCountry = (c[8] || 'INT').trim().toUpperCase();
    parsed.push({
      code: iata,
      name: (c[3] || iata).trim(),
      city: (c[10] || c[3] || iata).trim(),
      country: isoCountry,
      countryName: resolveCountryName(isoCountry),
      lat,
      lng
    });
  }
  return parsed;
}

export function parseOpenFlightsAirlinesDat(datText: string): Airline[] {
  const parsed: Airline[] = [];
  for (const line of datText.split('\n')) {
    if (!line) continue;
    const cols = parseCsvRow(line);
    const iata = (cols[3] || '').trim().toUpperCase();
    const activeFlag = (cols[7] || '').trim().toUpperCase();
    const name = (cols[1] || '').trim();
    if (/^[A-Z0-9]{2}$/.test(iata) && activeFlag === 'Y' && name && name !== '-') {
      const countryName = (cols[6] || '').trim();
      parsed.push({
        code: iata,
        icao: (cols[4] || '---').trim().toUpperCase(),
        name,
        country: countryName === 'India' ? 'IN' : countryName,
        type: 'Global Carrier',
        active: true,
        isCatalogOnly: true,
        hubs: countryName || 'International',
        color: hashColorForCode(iata),
        accent: '#38bdf8',
        textColor: '#ffffff'
      });
    }
  }
  return parsed;
}

export function parseOpenFlightsPlanesDat(datText: string): string[] {
  const seen = new Set(BASELINE_PLANES.map((p) => p.toLowerCase()));
  const out: string[] = [];
  for (const line of datText.split('\n')) {
    if (!line) continue;
    const cols = parseCsvRow(line);
    const name = (cols[0] || '').trim();
    if (name && !seen.has(name.toLowerCase())) {
      seen.add(name.toLowerCase());
      out.push(name);
    }
  }
  return out;
}

export async function syncGlobalCatalogs(
  airports: Record<string, Airport>,
  airlines: Record<string, Airline>,
  planes: string[],
  onUpdated: () => void
): Promise<void> {
  // Hydrate curated baseline first
  Object.assign(airports, CURATED_AIRPORTS);
  Object.assign(airlines, CURATED_AIRLINES);

  let updated = false;

  // 1. OurAirports CSV (cached in IndexedDB for 14 days)
  try {
    const cachedAp = await AeroDB.get<CachedOurAirports>('kv', STORAGE_KEYS.OURAIRPORTS_CACHE);
    if (cachedAp && Array.isArray(cachedAp.data) && Date.now() - cachedAp.ts < CATALOG_TTL_MS) {
      if (mergeAirportsInto(airports, cachedAp.data) > 0) updated = true;
    } else {
      const res = await fetch('https://davidmegginson.github.io/ourairports-data/airports.csv');
      if (res.ok) {
        const text = await res.text();
        const parsed = parseOurAirportsCsv(text);
        if (parsed.length > 0) {
          await AeroDB.set('kv', STORAGE_KEYS.OURAIRPORTS_CACHE, { ts: Date.now(), data: parsed });
          if (mergeAirportsInto(airports, parsed) > 0) updated = true;
        }
      }
    }
  } catch {
    // offline fallback uses curated airports
  }

  // 2. OpenFlights airlines.dat & planes.dat (cached in IndexedDB for 14 days)
  try {
    const cachedOf = await AeroDB.get<CachedOpenFlights>('kv', STORAGE_KEYS.OPENFLIGHTS_CATALOG_CACHE);
    if (cachedOf && Array.isArray(cachedOf.airlines) && Date.now() - cachedOf.ts < CATALOG_TTL_MS) {
      if (mergeAirlinesInto(airlines, cachedOf.airlines) > 0) updated = true;
      for (const p of cachedOf.planes || []) {
        if (!planes.includes(p)) planes.push(p);
      }
      planes.sort((a, b) => a.localeCompare(b));
    } else {
      const base = 'https://raw.githubusercontent.com/jpatokal/openflights/master/data/';
      const [alRes, plRes] = await Promise.all([
        fetch(base + 'airlines.dat').then((r) => (r.ok ? r.text() : '')),
        fetch(base + 'planes.dat').then((r) => (r.ok ? r.text() : ''))
      ]);
      const parsedAirlines = alRes ? parseOpenFlightsAirlinesDat(alRes) : [];
      const parsedPlanes = plRes ? parseOpenFlightsPlanesDat(plRes) : [];
      if (parsedAirlines.length > 0 || parsedPlanes.length > 0) {
        await AeroDB.set('kv', STORAGE_KEYS.OPENFLIGHTS_CATALOG_CACHE, {
          ts: Date.now(),
          airlines: parsedAirlines,
          planes: parsedPlanes
        });
        if (mergeAirlinesInto(airlines, parsedAirlines) > 0) updated = true;
        for (const p of parsedPlanes) {
          if (!planes.includes(p)) planes.push(p);
        }
        planes.sort((a, b) => a.localeCompare(b));
        updated = true;
      }
    }
  } catch {
    // offline fallback uses curated airlines & baseline planes
  }

  if (updated) {
    onUpdated();
  }
}

const CITY_SEARCH_ALIASES: Record<string, string> = {
  bangalore: 'bengaluru',
  bombay: 'mumbai',
  calcutta: 'kolkata',
  madras: 'chennai',
  trivandrum: 'thiruvananthapuram',
  cochin: 'kochi',
  calicut: 'kozhikode',
  mangalore: 'mangaluru',
  baroda: 'vadodara',
  benares: 'varanasi',
  allahabad: 'prayagraj',
  saigon: 'ho chi minh city'
};

export function searchAirports(
  query: string,
  airports: Record<string, Airport>,
  limit = 20
): Airport[] {
  const rawQ = query.trim().toLowerCase();
  const q = CITY_SEARCH_ALIASES[rawQ] || rawQ;
  const list = Object.values(airports);
  if (!q) {
    return list
      .sort((a, b) => (a.country === 'IN' ? -1 : 1) - (b.country === 'IN' ? -1 : 1) || a.code.localeCompare(b.code))
      .slice(0, limit);
  }
  const scored: Array<{ score: number; item: Airport }> = [];
  for (const ap of list) {
    const codeL = ap.code.toLowerCase();
    const cityL = ap.city.toLowerCase();
    const nameL = ap.name.toLowerCase();
    const countryL = ap.countryName.toLowerCase();
    const isoL = ap.country.toLowerCase();
    let score = 0;
    if (codeL === q) score = 100;
    else if (codeL.startsWith(q)) score = 80;
    else if (cityL.startsWith(q)) score = 60;
    else if (cityL.includes(q)) score = 40;
    else if (nameL.includes(q) || countryL.includes(q) || isoL === q) score = 20;
    if (score > 0) {
      if (ap.country === 'IN') score += 5;
      scored.push({ score, item: ap });
    }
  }
  scored.sort((a, b) => b.score - a.score || a.item.code.localeCompare(b.item.code));
  return scored.slice(0, limit).map((s) => s.item);
}

export function searchAirlines(
  query: string,
  airlines: Record<string, Airline>,
  limit = 20
): Airline[] {
  const q = query.trim().toLowerCase();
  const list = Object.values(airlines);
  if (!q) {
    return list
      .sort((a, b) => {
        const aPri = a.country === 'IN' && a.active && !a.isCatalogOnly ? 0 : !a.isCatalogOnly && a.active ? 1 : 2;
        const bPri = b.country === 'IN' && b.active && !b.isCatalogOnly ? 0 : !b.isCatalogOnly && b.active ? 1 : 2;
        return aPri - bPri || a.name.localeCompare(b.name);
      })
      .slice(0, limit);
  }
  const scored: Array<{ score: number; item: Airline }> = [];
  for (const al of list) {
    const codeL = al.code.toLowerCase();
    const nameL = al.name.toLowerCase();
    const icaoL = al.icao.toLowerCase();
    const countryIsoL = al.country.toLowerCase();
    const countryNameL = resolveCountryName(al.country).toLowerCase();
    const typeL = al.type.toLowerCase();
    const hubsL = (al.hubs || '').toLowerCase();
    let score = 0;
    if (codeL === q) score = 100;
    else if (codeL.startsWith(q)) score = 80;
    else if (nameL.startsWith(q)) score = 68;
    else if (icaoL === q) score = 62;
    else if (nameL.includes(q) || icaoL.startsWith(q)) score = 45;
    else if (countryNameL.includes(q) || countryIsoL === q || typeL.includes(q) || hubsL.includes(q)) score = 25;
    if (score > 0) {
      if (!al.isCatalogOnly) score += 6;
      if (al.country === 'IN' && al.active) score += 8;
      scored.push({ score, item: al });
    }
  }
  scored.sort((a, b) => b.score - a.score || a.item.name.localeCompare(b.item.name));
  return scored.slice(0, limit).map((s) => s.item);
}

export function searchPlanes(query: string, planes: string[], limit = 14): string[] {
  const q = query.trim().toLowerCase();
  if (!q) return planes.slice(0, limit);
  const starts: string[] = [];
  const contains: string[] = [];
  for (const p of planes) {
    const pl = p.toLowerCase();
    if (pl.startsWith(q)) starts.push(p);
    else if (pl.includes(q)) contains.push(p);
  }
  return [...starts, ...contains].slice(0, limit);
}
