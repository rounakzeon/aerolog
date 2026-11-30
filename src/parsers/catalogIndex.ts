import type { Airline, Airport } from '../types';

// City spellings that differ from the catalog's canonical city names.
const CITY_ALIASES: Record<string, string> = {
  bangalore: 'bengaluru',
  bengalore: 'bengaluru',
  bombay: 'mumbai',
  calcutta: 'kolkata',
  madras: 'chennai',
  delhi: 'new delhi',
  trivandrum: 'thiruvananthapuram',
  cochin: 'kochi',
  calicut: 'kozhikode',
  mangalore: 'mangaluru',
  baroda: 'vadodara',
  benares: 'varanasi',
  banaras: 'varanasi',
  allahabad: 'prayagraj',
  poona: 'pune',
  gurgaon: 'new delhi',
  saigon: 'ho chi minh city',
  'nur-sultan': 'astana',
  'nur sultan': 'astana'
};

// Words stripped from airport names before matching ("ALMATY INTL" ≈ "Almaty").
const AIRPORT_NOISE_WORDS = /\b(?:international|intl|int'l|airport|aeroporto|aeropuerto|aéroport|flughafen|airfield|apt|terminal\s*\w*|domestic)\b\.?/gi;

export function normalizePlaceName(raw: string): string {
  return String(raw || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(AIRPORT_NOISE_WORDS, ' ')
    .replace(/[^a-z0-9' -]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

interface AirportIndex {
  size: number;
  byPlace: Map<string, Set<string>>;
}

const airportIndexCache = new WeakMap<Record<string, Airport>, AirportIndex>();

function buildAirportIndex(airports: Record<string, Airport>): AirportIndex {
  const byPlace = new Map<string, Set<string>>();
  const add = (key: string, code: string) => {
    if (!key || key.length < 3) return;
    let s = byPlace.get(key);
    if (!s) byPlace.set(key, (s = new Set()));
    s.add(code);
  };
  for (const ap of Object.values(airports)) {
    if (!ap || !/^[A-Z]{3}$/.test(ap.code)) continue;
    const city = normalizePlaceName(ap.city.replace(/\(.*?\)/g, ' '));
    add(city, ap.code);
    const cityWithQualifier = normalizePlaceName(ap.city);
    if (cityWithQualifier !== city) add(cityWithQualifier, ap.code);
    const name = normalizePlaceName(ap.name);
    if (name && name !== city) add(name, ap.code);
    if (name && city && !name.includes(city)) add(`${city} ${name}`, ap.code);
  }
  return { size: Object.keys(airports).length, byPlace };
}

/**
 * (Re)builds the place-name index if the catalog grew (e.g. the worldwide catalog finished loading).
 * Call once per email; lookups then reuse the cached index without re-counting the catalog.
 */
export function prepareAirportIndex(airports: Record<string, Airport>): void {
  const cached = airportIndexCache.get(airports);
  if (cached && cached.size === Object.keys(airports).length) return;
  airportIndexCache.set(airports, buildAirportIndex(airports));
}

function getAirportIndex(airports: Record<string, Airport>): AirportIndex {
  let idx = airportIndexCache.get(airports);
  if (!idx) {
    prepareAirportIndex(airports);
    idx = airportIndexCache.get(airports)!;
  }
  return idx;
}

/** Resolves a city/airport name to an IATA code only when it is unambiguous in the catalog. */
export function resolvePlaceName(raw: string, airports: Record<string, Airport>): string | null {
  const norm = normalizePlaceName(raw);
  if (!norm || norm.length < 3) return null;
  const key = CITY_ALIASES[norm] || norm;
  const codes = getAirportIndex(airports).byPlace.get(key);
  if (!codes || codes.size !== 1) return null;
  return codes.values().next().value ?? null;
}

/**
 * Tries the longest run of words (up to `maxWords`) as a place name. `fromStart` selects a prefix
 * (words after a separator) or a suffix (words before a separator).
 */
export function resolvePlaceWords(
  words: string[],
  airports: Record<string, Airport>,
  fromStart: boolean,
  maxWords = 4
): { code: string; used: number } | null {
  for (let n = Math.min(maxWords, words.length); n >= 1; n--) {
    const slice = fromStart ? words.slice(0, n) : words.slice(words.length - n);
    const code = resolvePlaceName(slice.join(' '), airports);
    if (code) return { code, used: n };
  }
  return null;
}

/** Airport codes whose city/name text appears right next to the code (e.g. "San Antonio (SAT)"). */
export function placeMatchesCode(placeText: string, code: string, airports: Record<string, Airport>): boolean {
  const ap = airports[code];
  if (!ap) return false;
  const norm = normalizePlaceName(placeText);
  if (!norm) return false;
  const city = normalizePlaceName(ap.city.replace(/\(.*?\)/g, ' '));
  const name = normalizePlaceName(ap.name);
  return (city.length >= 3 && norm.includes(city)) || (name.length >= 3 && norm.includes(name));
}

// ------------------------------------------------------------------------------------------------
// Airline names
// ------------------------------------------------------------------------------------------------

const AIRLINE_SUFFIX = /\s+(?:airlines?|airways|air\s+lines|aviation|international|intl)$/i;

interface AirlineNameIndex {
  size: number;
  entries: Array<{ code: string; needles: string[]; compact: string[] }>;
}

const airlineIndexCache = new WeakMap<Record<string, Airline>, AirlineNameIndex>();

function buildAirlineNameIndex(airlines: Record<string, Airline>, airports: Record<string, Airport>): AirlineNameIndex {
  const placeNames = new Set<string>();
  for (const ap of Object.values(airports)) {
    placeNames.add(normalizePlaceName(ap.city));
    placeNames.add(String(ap.countryName || '').toLowerCase());
  }
  const entries: AirlineNameIndex['entries'] = [];
  for (const al of Object.values(airlines)) {
    if (!al || !al.name) continue;
    const full = al.name.toLowerCase().replace(/\s*\(.*?\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
    if (full.length < 3) continue;
    const needles = new Set<string>([full]);
    const core = full.replace(AIRLINE_SUFFIX, '').trim();
    if (core !== full && core.length >= 4 && !placeNames.has(core)) needles.add(core);
    const compact = Array.from(needles)
      .map((n) => n.replace(/[^a-z0-9]/g, ''))
      .filter((n) => n.length >= 5);
    entries.push({ code: al.code, needles: Array.from(needles), compact });
  }
  return { size: Object.keys(airlines).length, entries };
}

/**
 * Returns the airline codes whose name appears in the email (word-bounded, case-insensitive) or in
 * the sender address (e.g. "noreply@info.airastana.com" → KC).
 */
export function findNamedAirlines(
  text: string,
  sender: string,
  airlines: Record<string, Airline>,
  airports: Record<string, Airport>
): Set<string> {
  let index = airlineIndexCache.get(airlines);
  if (!index || index.size !== Object.keys(airlines).length) {
    index = buildAirlineNameIndex(airlines, airports);
    airlineIndexCache.set(airlines, index);
  }
  const hay = ` ${text.toLowerCase().replace(/\s+/g, ' ')} `;
  const senderCompact = String(sender || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const hits = new Set<string>();
  for (const e of index.entries) {
    let hit = false;
    for (const n of e.needles) {
      let pos = hay.indexOf(n);
      while (pos !== -1) {
        const before = hay[pos - 1] || ' ';
        const after = hay[pos + n.length] || ' ';
        if (!/[a-z0-9]/.test(before) && !/[a-z0-9]/.test(after)) {
          hit = true;
          break;
        }
        pos = hay.indexOf(n, pos + 1);
      }
      if (hit) break;
    }
    if (!hit && senderCompact) hit = e.compact.some((c) => senderCompact.includes(c));
    if (hit) hits.add(e.code);
  }
  return hits;
}
