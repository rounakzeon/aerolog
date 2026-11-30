import type {
  Airline,
  Airport,
  ContinentCode,
  FlightRecord,
  PassengerFilterConfig,
  PassengerMatchStatus,
  ScannedCandidate
} from '../types';
import { isGenericFlightNo } from './duplicateChecker';
import { haversineKm } from './flightMath';

const PNR_STOPWORDS = new Set([
  'CONFIRM',
  'CONFIR',
  'BOOKING',
  'BOOKIN',
  'NUMBER',
  'STATUS',
  'CANCEL',
  'REFUND',
  'TICKET',
  'FLIGHT',
  'FLIGHTS',
  'DETAIL',
  'DETAILS',
  'RECEIP',
  'RECEIPT',
  'INVOIC',
  'INVOICE',
  'TRAVEL',
  'PLEASE',
  'THANKS',
  'CHECKI',
  'CHECKIN',
  'ONLINE',
  'BOARDI',
  'AIRPOR',
  'AIRPORT',
  'DEPART',
  'ARRIVE',
  'ECONOM',
  'ECONOMY',
  'BUSINE',
  'UPDATE',
  'CHANGE',
  'AMOUNT',
  'PAYMEN',
  'PAYMENT',
  'VERIFY',
  'SECURE',
  'ACCOUN',
  'ACCOUNT',
  'SUPPOR',
  'SUPPORT',
  'SERVIC',
  'SERVICE',
  'NOTICE',
  'REMIND',
  'ITINER',
  'AIRLIN',
  'AIRLINE',
  'PASSEN',
  'RESERV',
  'SUCCES',
  'SUCCESS',
  'PENDIN',
  'PENDING',
  'FAILED',
  'ETICKET',
  'EBOARD',
  'BOARDN',
  'MOBILE',
  'CREDIT',
  'RUPEES',
  'INDIGO',
  'AIRIND',
  'VISTAR',
  'SPICEJ',
  'AKASAA',
  'SYSTEM',
  'REFERE'
]);

export function isValidPnr(rawPnr: string | undefined | null): boolean {
  const pnr = String(rawPnr || '').trim().toUpperCase();
  if (!/^[A-Z0-9]{5,8}$/.test(pnr)) return false;
  if (!/[A-Z]/.test(pnr)) return false;
  if (PNR_STOPWORDS.has(pnr)) return false;
  return true;
}

export function isLegitAirline(code: string | undefined | null, airlines: Record<string, Airline>): boolean {
  const clean = String(code || '').trim().toUpperCase();
  if (!/^[A-Z0-9]{2}$/.test(clean)) return false;
  const al = airlines[clean];
  if (!al) return false;
  if (al.isCatalogOnly) return false;
  return true;
}

const COUNTRY_TO_CONTINENT: Record<string, Exclude<ContinentCode, 'ALL'>> = {
  // Asia
  IN: 'AS', BD: 'AS', LK: 'AS', NP: 'AS', BT: 'AS', MV: 'AS', PK: 'AS', AF: 'AS',
  SG: 'AS', TH: 'AS', MY: 'AS', BN: 'AS', ID: 'AS', VN: 'AS', PH: 'AS', KH: 'AS',
  LA: 'AS', MM: 'AS', JP: 'AS', KR: 'AS', TW: 'AS', HK: 'AS', MO: 'AS', CN: 'AS',
  MN: 'AS', KZ: 'AS', UZ: 'AS', KG: 'AS', TJ: 'AS', TM: 'AS', AZ: 'AS', GE: 'AS',
  AM: 'AS', AE: 'AS', QA: 'AS', SA: 'AS', OM: 'AS', BH: 'AS', KW: 'AS', JO: 'AS',
  LB: 'AS', IL: 'AS', IQ: 'AS', IR: 'AS', YE: 'AS', SY: 'AS', PS: 'AS', TL: 'AS',
  KP: 'AS',

  // Europe
  GB: 'EU', IE: 'EU', FR: 'EU', DE: 'EU', NL: 'EU', BE: 'EU', LU: 'EU', CH: 'EU',
  AT: 'EU', ES: 'EU', PT: 'EU', IT: 'EU', GR: 'EU', MT: 'EU', CY: 'EU', SE: 'EU',
  NO: 'EU', DK: 'EU', FO: 'EU', GL: 'EU', FI: 'EU', IS: 'EU', LV: 'EU', PL: 'EU',
  HU: 'EU', CZ: 'EU', RO: 'EU', BG: 'EU', HR: 'EU', RS: 'EU', AL: 'EU', MD: 'EU',
  TR: 'EU', RU: 'EU', EE: 'EU', LT: 'EU', SK: 'EU', SI: 'EU', UA: 'EU', BY: 'EU',
  BA: 'EU', ME: 'EU', MK: 'EU', MC: 'EU', AD: 'EU', SM: 'EU', VA: 'EU', LI: 'EU',
  GI: 'EU', JE: 'EU', GG: 'EU', IM: 'EU',

  // North America & Caribbean / Central America
  US: 'NA', CA: 'NA', MX: 'NA', PA: 'NA', DO: 'NA', TT: 'NA', BS: 'NA', KY: 'NA',
  CU: 'NA', CR: 'NA', SV: 'NA', GT: 'NA', HN: 'NA', NI: 'NA', BZ: 'NA', JM: 'NA',
  BB: 'NA', AG: 'NA', LC: 'NA', GD: 'NA', KN: 'NA', VC: 'NA', DM: 'NA', HT: 'NA',
  PR: 'NA', AW: 'NA', CW: 'NA', SX: 'NA', BQ: 'NA', BM: 'NA', VI: 'NA', VG: 'NA',
  TC: 'NA', GP: 'NA', MQ: 'NA', AI: 'NA', MS: 'NA', BL: 'NA', MF: 'NA', PM: 'NA',

  // South America
  CL: 'SA', BR: 'SA', AR: 'SA', BO: 'SA', PY: 'SA', CO: 'SA', PE: 'SA', EC: 'SA',
  VE: 'SA', UY: 'SA', GY: 'SA', SR: 'SA', GF: 'SA', FK: 'SA',

  // Africa
  ET: 'AF', EG: 'AF', MA: 'AF', TN: 'AF', DZ: 'AF', KE: 'AF', RW: 'AF', UG: 'AF',
  TZ: 'AF', ZA: 'AF', MU: 'AF', SC: 'AF', MG: 'AF', AO: 'AF', NA: 'AF', MZ: 'AF',
  NG: 'AF', TG: 'AF', CI: 'AF', SN: 'AF', CV: 'AF', GH: 'AF', CM: 'AF', ZM: 'AF',
  ZW: 'AF', BW: 'AF', MW: 'AF', LY: 'AF', SD: 'AF', SS: 'AF', DJ: 'AF', ER: 'AF',
  SO: 'AF', BI: 'AF', CD: 'AF', CG: 'AF', GA: 'AF', GQ: 'AF', TD: 'AF', CF: 'AF',
  NE: 'AF', ML: 'AF', BF: 'AF', BJ: 'AF', GM: 'AF', GW: 'AF', GN: 'AF', SL: 'AF',
  LR: 'AF', MR: 'AF', ST: 'AF', KM: 'AF', RE: 'AF', YT: 'AF', SZ: 'AF', LS: 'AF',

  // Oceania
  AU: 'OC', NZ: 'OC', FJ: 'OC', PF: 'OC', NC: 'OC', PG: 'OC', SB: 'OC', VU: 'OC',
  WS: 'OC', TO: 'OC', KI: 'OC', TV: 'OC', NR: 'OC', PW: 'OC', FM: 'OC', MH: 'OC',
  CK: 'OC', NU: 'OC', AS: 'OC', GU: 'OC', MP: 'OC'
};

export const CONTINENT_OPTIONS: Array<{ code: ContinentCode; label: string }> = [
  { code: 'ALL', label: 'World (All Continents)' },
  { code: 'AS', label: 'Asia' },
  { code: 'EU', label: 'Europe' },
  { code: 'NA', label: 'North America' },
  { code: 'SA', label: 'South America' },
  { code: 'AF', label: 'Africa' },
  { code: 'OC', label: 'Oceania' }
];

export function getContinentForCountry(isoCountry: string): Exclude<ContinentCode, 'ALL'> | null {
  const clean = String(isoCountry || '').trim().toUpperCase();
  return COUNTRY_TO_CONTINENT[clean] || null;
}

export function getContinentLabel(code: ContinentCode): string {
  return CONTINENT_OPTIONS.find((c) => c.code === code)?.label || code;
}

const EUROPE_MED_COUNTRIES = new Set<string>([
  ...Object.entries(COUNTRY_TO_CONTINENT)
    .filter(([, c]) => c === 'EU')
    .map(([iso]) => iso),
  'MA', 'TN', 'EG', 'IL', 'JO', 'AE', 'AZ', 'GE', 'AM'
]);

const PAN_EUROPEAN_CARRIERS = new Set<string>([
  'FR', 'RK', 'U2', 'EC', 'W6', 'W9', 'VY', 'EW', 'DY', 'D8', 'BT', 'TO', 'HV',
  'XQ', 'DE', 'LS', 'QS', 'V7', 'N0', 'Z0', 'DK', 'WK', 'BY', 'TB', 'OR', 'X3',
  '4Y', 'OE', '5F', '0B', 'LH', 'AF', 'KL', 'BA', 'LX', 'OS', 'SK', 'IB', 'I2',
  'AY', 'TP', 'AZ', 'SN'
]);

const LATAM_CORE_COUNTRIES = new Set(['CL', 'BR', 'PE', 'CO', 'EC', 'AR', 'UY', 'PY', 'BO']);
const CENTRAL_AM_COUNTRIES = new Set(['CO', 'SV', 'EC', 'GT', 'CR', 'PE', 'PA', 'HN', 'NI']);

function pairMatchesAny(a: string, b: string, pairs: ReadonlyArray<readonly [string, string]>): boolean {
  return pairs.some(([x, y]) => (a === x && b === y) || (a === y && b === x));
}

const FIFTH_FREEDOM_COUNTRY_PAIRS: Record<string, ReadonlyArray<readonly [string, string]>> = {
  SQ: [
    ['DE', 'US'],
    ['GB', 'US'],
    ['JP', 'US'],
    ['HK', 'US'],
    ['TW', 'US'],
    ['IT', 'ES'],
    ['AU', 'NZ'],
    ['ID', 'AU']
  ],
  EK: [
    ['IT', 'US'],
    ['GR', 'US'],
    ['ES', 'MX'],
    ['BR', 'AR'],
    ['AU', 'NZ'],
    ['TH', 'HK'],
    ['LK', 'MV'],
    ['SG', 'AU'],
    ['AU', 'MY'],
    ['CY', 'MT'],
    ['CO', 'US'],
    ['ZW', 'ZM'],
    ['SN', 'GN'],
    ['SG', 'KH']
  ],
  QR: [
    ['BR', 'AR'],
    ['TH', 'VN'],
    ['AU', 'NZ'],
    ['ZW', 'ZM'],
    ['SG', 'ID'],
    ['KH', 'VN']
  ],
  TK: [
    ['CO', 'PA'],
    ['CU', 'VE'],
    ['BR', 'AR']
  ],
  ET: [
    ['IE', 'US'],
    ['TG', 'US'],
    ['TG', 'FR'],
    ['BE', 'US'],
    ['NO', 'SE'],
    ['AT', 'CH'],
    ['IT', 'CH'],
    ['TH', 'HK'],
    ['TH', 'MY'],
    ['SG', 'MY'],
    ['JP', 'KR'],
    ['PH', 'KR']
  ],
  KQ: [
    ['TH', 'VN'],
    ['TH', 'CN']
  ],
  KL: [
    ['CL', 'AR'],
    ['SG', 'ID'],
    ['MY', 'ID'],
    ['CW', 'AW'],
    ['CW', 'BQ'],
    ['BR', 'CL'],
    ['TW', 'PH']
  ],
  AF: [
    ['US', 'PF'],
    ['GP', 'HT'],
    ['GP', 'US']
  ],
  BA: [
    ['BS', 'TC'],
    ['AG', 'KN'],
    ['LC', 'TT'],
    ['BB', 'GD'],
    ['AU', 'SG']
  ],
  UA: [
    ['JP', 'PH'],
    ['JP', 'MN'],
    ['JP', 'TW'],
    ['HK', 'TH'],
    ['HK', 'VN'],
    ['GU', 'JP'],
    ['GU', 'FM'],
    ['GU', 'PW'],
    ['GU', 'PH']
  ],
  CX: [
    ['TW', 'JP'],
    ['TW', 'KR'],
    ['TH', 'SG'],
    ['AE', 'BH']
  ],
  QF: [
    ['NZ', 'US'],
    ['NZ', 'CL'],
    ['ID', 'SG']
  ],
  CI: [
    ['TH', 'NL'],
    ['TH', 'AT'],
    ['TH', 'IT']
  ],
  BR: [
    ['TH', 'NL'],
    ['TH', 'AT'],
    ['TH', 'GB']
  ],
  PR: [['CA', 'US']],
  '9W': [
    ['BE', 'US'],
    ['BE', 'CA'],
    ['NL', 'CA']
  ]
};

export function isLegitAirlineRoute(
  airlineCode: string,
  fromCode: string,
  toCode: string,
  airports: Record<string, Airport>,
  airlines: Record<string, Airline>
): boolean {
  const code = String(airlineCode || '').trim().toUpperCase();
  const from = String(fromCode || '').trim().toUpperCase();
  const to = String(toCode || '').trim().toUpperCase();

  if (!from || !to || from === to) return false;
  if (!isLegitAirline(code, airlines)) return false;

  const fromAp = airports[from];
  const toAp = airports[to];
  if (!fromAp || !toAp) return false;

  const al = airlines[code];
  const effCode = al.countsAs || code;
  const effAl = airlines[effCode] || al;
  const homeCountries = new Set<string>([al.country, effAl.country].filter((c) => c && c.length === 2));

  const distKm = haversineKm(from, to, airports);
  const touchesHome = homeCountries.has(fromAp.country) || homeCountries.has(toAp.country);

  // Strict India domestic regional carriers (Alliance Air, Star Air, FLY91, IndiaOne)
  if (code === '9I' || code === 'S5' || code === 'IC' || code === 'I7') {
    const allowedDomestic = fromAp.country === 'IN' && toAp.country === 'IN';
    const allowedAllianceIntl =
      code === '9I' &&
      ((fromAp.country === 'IN' && toAp.country === 'LK') || (fromAp.country === 'LK' && toAp.country === 'IN'));
    return (allowedDomestic || allowedAllianceIntl) && distKm <= 3500;
  }

  // Regional / Commuter carriers (not Mainline or LCC)
  const isStrictRegional =
    /\b(Regional|Commuter)\b/i.test(al.type) && !/\b(Mainline|LCC)\b/i.test(al.type);
  if (isStrictRegional) {
    if (distKm > 4000) return false;
    if (touchesHome) return true;
    const fromCont = getContinentForCountry(fromAp.country);
    const toCont = getContinentForCountry(toAp.country);
    if (PAN_EUROPEAN_CARRIERS.has(code) && fromCont === 'EU' && toCont === 'EU') return true;
    return false;
  }

  // Indian LCCs (QP, SG, IX, G8, I5) & IndiGo (6E)
  if (homeCountries.has('IN')) {
    if (!touchesHome) return false;
    if (code === '6E') return distKm <= 8500;
    if (code === 'QP' || code === 'SG' || code === 'IX' || code === 'G8' || code === 'I5') {
      return distKm <= 6200;
    }
    return true; // AI, UK, 9W, S2
  }

  // Non-long-haul LCCs elsewhere: distance sanity check
  const isShortMediumLcc = /\bLCC\b/i.test(al.type) && !/Long-Haul/i.test(al.type);
  if (isShortMediumLcc && distKm > 7500) {
    return false;
  }

  if (touchesHome) return true;

  // Pan-European single market carriers
  if (
    PAN_EUROPEAN_CARRIERS.has(code) &&
    EUROPE_MED_COUNTRIES.has(fromAp.country) &&
    EUROPE_MED_COUNTRIES.has(toAp.country)
  ) {
    return true;
  }

  // Multi-hub Latin America airline groups
  if (code === 'LA') {
    const hasLatam = LATAM_CORE_COUNTRIES.has(fromAp.country) || LATAM_CORE_COUNTRIES.has(toAp.country);
    if (hasLatam) return true;
  }
  if (code === 'JA' || code === 'H2') {
    if (LATAM_CORE_COUNTRIES.has(fromAp.country) && LATAM_CORE_COUNTRIES.has(toAp.country)) return true;
  }
  if (code === 'AV') {
    if (CENTRAL_AM_COUNTRIES.has(fromAp.country) || CENTRAL_AM_COUNTRIES.has(toAp.country)) return true;
  }

  // Pan-African / Fifth-freedom carriers within Africa
  if (code === 'ET' || code === 'KQ' || code === 'SA' || code === 'WB' || code === 'KP') {
    if (getContinentForCountry(fromAp.country) === 'AF' && getContinentForCountry(toAp.country) === 'AF') {
      return true;
    }
  }

  // Explicit fifth-freedom / multi-hub corridors
  const extraPairs = FIFTH_FREEDOM_COUNTRY_PAIRS[code] || FIFTH_FREEDOM_COUNTRY_PAIRS[effCode];
  if (extraPairs && pairMatchesAny(fromAp.country, toAp.country, extraPairs)) {
    return true;
  }

  return false;
}

/**
 * Decides whether a stored flight is junk produced by an older, looser scanner. It runs
 * automatically, so it only ever judges unverified scan imports and only on evidence it can check:
 * - flights the user entered, baseline flights and verified imports (airline markup, boarding
 *   pass, or reviewed by the user) are never removed;
 * - airlines/airports unknown to the catalog (e.g. before the worldwide catalog has loaded) are not
 *   judged, rather than deleted.
 */
export function isFlightHallucination(
  f: FlightRecord,
  airports: Record<string, Airport>,
  airlines: Record<string, Airline>,
  baselineIds: Set<string> = new Set()
): boolean {
  const isProtected = baselineIds.has(f.id) || f.source === 'baseline' || f.source === 'manual' || f.verified === true;
  if (isProtected) return false;

  if (f.from === f.to) return true;
  if (isGenericFlightNo(f.flightNo, f.airline) || !/\d/.test(String(f.flightNo || ''))) return true;
  if (!isValidPnr(f.pnr)) return true;

  const al = airlines[String(f.airline || '').toUpperCase()];
  if (!al || al.isCatalogOnly) return false;
  if (!airports[f.from] || !airports[f.to]) return false;
  return !isLegitAirlineRoute(f.airline, f.from, f.to, airports, airlines);
}

export function removeHallucinatedFlights(
  flights: FlightRecord[],
  airports: Record<string, Airport>,
  airlines: Record<string, Airline>,
  baselineIds: Set<string> = new Set()
): { flights: FlightRecord[]; removedCount: number; removedFlights: FlightRecord[] } {
  const kept: FlightRecord[] = [];
  const removedFlights: FlightRecord[] = [];

  for (const f of flights) {
    if (isFlightHallucination(f, airports, airlines, baselineIds)) {
      removedFlights.push(f);
    } else {
      kept.push(f);
    }
  }

  return {
    flights: kept,
    removedCount: removedFlights.length,
    removedFlights
  };
}

const GENERIC_PASSENGER_WORDS = new Set([
  'traveller',
  'traveler',
  'travellers',
  'travelers',
  'passenger',
  'passengers',
  'customer',
  'customers',
  'guest',
  'guests',
  'user',
  'member',
  'flyer',
  'sir',
  'madam',
  'valued',
  'unknown',
  'adult',
  'child',
  'infant',
  'male',
  'female',
  'name',
  'details',
  'detail',
  'pnr',
  'seat',
  'meal',
  'baggage',
  'confirmed',
  'booking',
  'flight',
  'airline',
  'ticket',
  'status',
  'none',
  'na',
  'n/a'
]);

const TITLE_PREFIX_RE = /^(?:mr|mrs|ms|miss|dr|mstr|prof|smt|shri)\.?\s+/i;

function cleanExtractedPassenger(raw: string): string | null {
  let s = String(raw || '')
    .replace(/\((?:adult|child|infant|adt|chd|inf|male|female|m|f)\)/gi, '')
    .replace(
      /\b(?:adult|child|infant|e-?ticket|ticket\s*(?:no|number)|seat|pnr|baggage|meal|confirmed|status|flight(?:\s*(?:no|number|#))?|date|departure|arrival|booking|itinerary|cabin|class)\b[\s\S]*$/i,
      ''
    )
    .replace(/^\d+[.)]\s*/, '')
    .replace(/[\t\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Strip trailing separators or digits
  s = s.replace(/[:;,|-]+$/, '').trim();
  if (!s || s.length < 2 || s.length > 60) return null;
  if (/\d/.test(s)) return null;
  if (!/[a-zA-Z]{2,}/.test(s)) return null;

  // Handle IATA LAST/FIRST format e.g. "SHARMA/ROUNAK MR" -> keep readable or normalized
  const slashMatch = s.match(/^([A-Za-z][A-Za-z\s'-]{1,25})\/([A-Za-z][A-Za-z\s'-]{1,25})$/);
  if (slashMatch) {
    const last = slashMatch[1].trim();
    const firstPart = slashMatch[2]
      .replace(/\b(?:MR|MRS|MS|MISS|DR|MSTR)\b\.?/gi, '')
      .trim();
    if (firstPart && last) {
      s = `${firstPart} ${last}`.replace(/\s+/g, ' ').trim();
    }
  }

  const words = s
    .replace(TITLE_PREFIX_RE, '')
    .split(/\s+/)
    .map((w) => w.toLowerCase())
    .filter(Boolean);
  if (words.length === 0) return null;
  if (words.every((w) => GENERIC_PASSENGER_WORDS.has(w))) return null;
  if (words.length === 1 && GENERIC_PASSENGER_WORDS.has(words[0])) return null;

  return s;
}

export function extractPassengerNames(text: string): string[] {
  if (!text) return [];
  const results: string[] = [];
  const seen = new Set<string>();

  const pushName = (raw: string) => {
    const cleaned = cleanExtractedPassenger(raw);
    if (!cleaned) return;
    const key = normalizePassengerName(cleaned);
    if (!key || seen.has(key)) return;
    seen.add(key);
    results.push(cleaned);
  };

  // 1. Explicit labelled passenger/traveller fields (line-by-line and inline)
  const labelRe =
    /\b(?:Passenger(?:\s*Name)?s?|Name\s+of\s+Passenger(?:s)?|Travell?er(?:\s*Name)?s?|Guest(?:\s*Name)?s?|Pax(?:\s*Name)?s?)\s*[:\-–]\s*([^\n\r;]+)/gi;
  let m: RegExpExecArray | null;
  while ((m = labelRe.exec(text)) !== null) {
    const chunk = m[1] || '';
    // Split multiple passengers separated by commas, numbered items, or ' & '
    const parts = chunk.split(/\s*(?:,|\band\b|&|\|)\s*|\s+(?=\d+[.)]\s)/i);
    for (const part of parts) {
      pushName(part);
    }
  }

  // 2. Passenger section header followed by numbered or titled lines
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (
      /^(?:Passenger(?:\s*Details|\s*Information|\s*List)?|Travell?er(?:\s*Details|\s*Information)?|Guests?)\s*:?$/i.test(
        line
      )
    ) {
      for (let j = i + 1; j < Math.min(lines.length, i + 8); j++) {
        const sub = lines[j].trim();
        if (!sub) continue;
        if (
          /^(?:Flight|Date|Departure|Arrival|PNR|Booking|Itinerary|Route|Payment|Fare|Total|Important)/i.test(
            sub
          )
        ) {
          break;
        }
        if (/^(?:\d+[.)]\s*|Mr\.?|Mrs\.?|Ms\.?|Miss\.?|Dr\.?|Mstr\.?|[A-Z]+\/[A-Z]+)/i.test(sub)) {
          pushName(sub);
        }
      }
    }
  }

  // 3. Explicit honorific name patterns like "Mr. Rounak Sen" or "MS PRIYA NAIR"
  const titledRe = /\b(?:Mr|Mrs|Ms|Miss|Dr|Mstr)\.?\s+([A-Z][a-zA-Z'-]+(?:\s+[A-Z][a-zA-Z'-]+){1,3})\b/g;
  while ((m = titledRe.exec(text)) !== null) {
    pushName(m[0]);
  }

  // 4. IATA LAST/FIRST format in text (e.g. "SHARMA/ROUNAK MR" or "DOE/JOHN")
  const slashNameRe = /\b([A-Z]{2,20}\/[A-Z]{2,20}(?:\s+(?:MR|MRS|MS|MISS|DR|MSTR))?)\b/g;
  while ((m = slashNameRe.exec(text)) !== null) {
    const token = m[1];
    if (!/\b(?:PNR|REF|URL|HTTP|HTTPS|HTML|TEXT|JSON)\b/i.test(token)) {
      pushName(token);
    }
  }

  return results;
}

export function normalizePassengerName(name: string): string {
  return String(name || '')
    .toLowerCase()
    .replace(/\b(?:mr|mrs|ms|miss|dr|mstr|prof|smt|shri)\.?\b/gi, ' ')
    .replace(/[/,._-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function matchesPassengerKeyword(
  passengers: string[] | undefined,
  keyword: string
): PassengerMatchStatus {
  const cleanKw = String(keyword || '').trim();
  if (!cleanKw) return 'matched';
  if (!passengers || passengers.length === 0) return 'unknown';

  const kwVariants = cleanKw
    .split(',')
    .map((k) => normalizePassengerName(k))
    .filter(Boolean);

  if (kwVariants.length === 0) return 'matched';

  for (const pax of passengers) {
    const normPax = normalizePassengerName(pax);
    const rawLower = pax.toLowerCase();
    if (!normPax) continue;

    for (const kw of kwVariants) {
      if (rawLower.includes(kw) || normPax.includes(kw)) {
        return 'matched';
      }
      // Also match if all words of a multi-word keyword appear in the passenger name (e.g. "Rounak Sen" vs "SEN/ROUNAK MR")
      const kwTokens = kw.split(/\s+/).filter(Boolean);
      const paxTokens = normPax.split(/\s+/).filter(Boolean);
      if (
        kwTokens.length > 1 &&
        kwTokens.every((kt) => paxTokens.some((pt) => pt.includes(kt) || kt.includes(pt)))
      ) {
        return 'matched';
      }
    }
  }

  return 'mismatch';
}

export function applyPassengerFilterToCandidates(
  candidates: ScannedCandidate[],
  filter?: PassengerFilterConfig | null
): ScannedCandidate[] {
  const active = Boolean(filter?.enabled && filter.keyword.trim());
  return candidates.map((cand) => {
    const passengers = cand.passengers || [];
    if (!active) {
      return {
        ...cand,
        passengers,
        passengerMatchStatus: undefined
      };
    }
    const status = matchesPassengerKeyword(passengers, filter!.keyword);
    const needsReview = Boolean(cand.reviewReasons && cand.reviewReasons.length);
    return {
      ...cand,
      passengers,
      passengerMatchStatus: status,
      selected: status === 'matched' ? !cand.isCancelled && !cand.isDuplicate && !needsReview : false
    };
  });
}
