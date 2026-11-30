import type {
  Airline,
  Airport,
  FlightRecord,
  PassengerFilterConfig,
  ScannedCandidate
} from '../types';
import { CURATED_AIRLINES } from '../data/airlines';
import { CURATED_AIRPORTS } from '../data/airports';
import { getTodayIso } from '../utils/flightMath';
import {
  applyPassengerFilterToCandidates,
  extractPassengerNames,
  isLegitAirline,
  isLegitAirlineRoute,
  isValidPnr
} from '../utils/flightValidation';

// Common 2-letter English/email tokens that also happen to be IATA codes
const AIRLINE_STOPWORDS = new Set([
  'IN', 'TO', 'ON', 'AT', 'IS', 'IT', 'NO', 'PM', 'AM', 'OR', 'BY', 'OF',
  'AS', 'SO', 'UP', 'GO', 'DO', 'WE', 'HE', 'ME', 'MY', 'US', 'RS', 'OK',
  'ID', 'HR', 'TV', 'PC', 'AC', 'DC', 'AD', 'AN', 'BE', 'EX', 'IF', 'MR',
  'MS', 'DR', 'ST', 'RD', 'LN', 'CO', 'UK', 'EU', 'UN'
]);

// Carriers whose 2-letter IATA code is also a common word/country/tech term (skip year-like 4-digit numbers unless explicit Flight context)
const WORD_LIKE_CARRIERS = new Set([
  'AI', 'ET', 'VS', 'CA', 'FR', 'DE', 'OS', 'AF', 'BA', 'UA', 'DL', 'AA',
  'LA', 'SA', 'RO', 'SE', 'SK', 'FI', 'TR', 'PT', 'SG', 'MY', 'VN', 'PH',
  'JP', 'KR', 'TW', 'HK', 'CN', 'MN', 'KZ', 'UZ', 'AE', 'QA', 'OM', 'KW',
  'JO', 'LB', 'IL', 'IQ', 'IR', 'IE', 'NL', 'BE', 'LU', 'CH', 'ES', 'GR',
  'MT', 'CY', 'LV', 'PL', 'HU', 'CZ', 'BG', 'RU', 'MX', 'PA', 'BR', 'AR',
  'CL', 'EG', 'MA', 'TN', 'KE', 'TZ', 'ZA', 'MU', 'NG', 'AU', 'NZ', 'FJ'
]);

const AIRPORT_STOPWORDS = new Set([
  'ALL', 'AND', 'ARE', 'DAY', 'FOR', 'GOT', 'HAD', 'HAS', 'HER', 'HIM',
  'HIS', 'HOW', 'ITS', 'MAY', 'NEW', 'NOW', 'OLD', 'ONE', 'OUR', 'OUT',
  'OWN', 'RUN', 'SAW', 'SAY', 'SEE', 'SHE', 'SUN', 'TEN', 'THE', 'TOO',
  'TWO', 'USE', 'WAS', 'WAY', 'WHO', 'WHY', 'YES', 'YOU', 'NOT', 'AIR',
  'FLY', 'TAX', 'FEE', 'PNR', 'REF', 'PDF', 'URL', 'COM', 'NET', 'ORG',
  'LTD', 'PVT', 'INC', 'GET', 'SET', 'SIX', 'JAN', 'FEB', 'MAR', 'APR',
  'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC', 'MON', 'TUE', 'WED',
  'THU', 'FRI', 'SAT', 'GMT', 'IST', 'UTC', 'EST', 'PST', 'CRS', 'ETA',
  'ETD', 'STD', 'STA', 'VIP', 'BAG', 'MAX', 'MIN', 'ANY', 'VIA', 'PAY',
  'APP', 'WEB', 'OTP', 'SMS', 'AGE', 'SEX', 'NON', 'ADD', 'END', 'FAQ',
  'FYI', 'PIN', 'CVV', 'DOB', 'GST', 'INR', 'USD', 'EUR', 'GBP', 'AED',
  'SGD', 'THB', 'JPY', 'KGS', 'LBS', 'HRS', 'QTY', 'AMT', 'DUE', 'BKG',
  'TKT', 'FLT', 'DEP', 'ARR', 'TER', 'GAT', 'CEO', 'CFO', 'CTO', 'API',
  'SDK', 'PWA', 'SVG', 'PNG', 'JPG', 'TXT', 'EML', 'CSV', 'ADT', 'CHD',
  'INF', 'CAN', 'MAN', 'BAD', 'BIG', 'CAR', 'BUS', 'CAT', 'DOG', 'FAT',
  'FUN', 'HOT', 'ICE', 'LED', 'LOW', 'MAD', 'OLD', 'RED', 'TOP', 'SEA',
  'SAN', 'DAD', 'HER', 'LOS', 'ACE', 'BUD', 'BOG', 'WAW'
]);

function parseMonth(mStr: string): string | null {
  const months: Record<string, string> = {
    jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06',
    jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12'
  };
  return months[mStr.slice(0, 3).toLowerCase()] || null;
}

export function extractOptionalDateFromText(text: string): string | null {
  if (!text) return null;

  // 1. YYYY-MM-DD or YYYY/MM/DD
  let m = text.match(/\b(20\d{2})[-/](0[1-9]|1[0-2])[-/](0[1-9]|[12]\d|3[01])\b/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;

  // 2. DD MMM YYYY or DD MMM YY (e.g. 03 Dec 25, 11Aug2024, 18 Dec 2026)
  m = text.match(/\b([0-3]?\d)\s*(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*[\s,-]*(20\d{2}|\d{2})\b/i);
  if (m) {
    const dd = m[1].padStart(2, '0');
    const mm = parseMonth(m[2]);
    const yy = m[3].length === 2 ? `20${m[3]}` : m[3];
    if (mm) return `${yy}-${mm}-${dd}`;
  }

  // 3. MMM DD, YYYY (e.g. Dec 18, 2026)
  m = text.match(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+([0-3]?\d)(?:st|nd|rd|th)?,?\s+(20\d{2})\b/i);
  if (m) {
    const mm = parseMonth(m[1]);
    const dd = m[2].padStart(2, '0');
    if (mm) return `${m[3]}-${mm}-${dd}`;
  }

  // 4. DD-MM-YYYY or DD/MM/YYYY
  m = text.match(/\b(0?[1-9]|[12]\d|3[01])[/-](0?[1-9]|1[0-2])[/-](20\d{2})\b/);
  if (m) {
    return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }

  return null;
}

export function extractDateFromText(text: string, todayIso = getTodayIso()): string {
  return extractOptionalDateFromText(text) || todayIso;
}

export function safeHtmlToPlainText(raw: string): string {
  if (!raw) return '';
  if (/<[a-z][\s\S]*>/i.test(raw)) {
    const spaced = raw
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
      .replace(/<(?:br|hr)\b[^>]*\/?>/gi, '\n')
      .replace(/<\/(?:p|div|tr|li|h[1-6]|section|article|header|footer|blockquote)>/gi, '\n')
      .replace(/<\/(?:td|th|span|strong|b|em|i|a|label)>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;/gi, "'")
      .replace(/&rarr;|&#8594;/gi, '->')
      .replace(/&ndash;|&mdash;|&#8211;|&#8212;/gi, '-');

    return spaced
      .split(/\r?\n/)
      .map((ln) => ln.replace(/[ \t]+/g, ' ').trim())
      .filter(Boolean)
      .join('\n');
  }
  return String(raw)
    .split(/\r?\n/)
    .map((ln) => ln.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

export function classifyDuplicateOrScheduleChange(
  cand: Omit<ScannedCandidate, 'isDuplicate' | 'selected'>,
  existingFlights: FlightRecord[]
): ScannedCandidate {
  const normFn = cand.flightNo.replace(/\s+/g, '').toUpperCase();
  const exactMatch = existingFlights.find(
    (ex) =>
      ex.flightNo.replace(/\s+/g, '').toUpperCase() === normFn &&
      ex.date === cand.date &&
      ex.from === cand.from &&
      ex.to === cand.to
  );

  if (exactMatch) {
    const timeChanged =
      (cand.depTime && exactMatch.depTime && cand.depTime !== exactMatch.depTime) ||
      (cand.arrTime && exactMatch.arrTime && cand.arrTime !== exactMatch.arrTime);
    if (timeChanged) {
      return {
        ...cand,
        updateExistingId: exactMatch.id,
        isScheduleUpdate: true,
        isDuplicate: false,
        selected: !cand.isCancelled
      };
    }
    return {
      ...cand,
      isDuplicate: true,
      selected: false
    };
  }

  if (cand.pnr) {
    const pnrMatch = existingFlights.find(
      (ex) =>
        ex.pnr &&
        ex.pnr.toUpperCase() === cand.pnr.toUpperCase() &&
        ex.from === cand.from &&
        ex.to === cand.to &&
        ex.airline === cand.airline
    );
    if (pnrMatch && (pnrMatch.date !== cand.date || (cand.depTime && pnrMatch.depTime !== cand.depTime))) {
      return {
        ...cand,
        updateExistingId: pnrMatch.id,
        isScheduleUpdate: true,
        isDuplicate: false,
        selected: !cand.isCancelled
      };
    }
  }

  return {
    ...cand,
    isDuplicate: false,
    selected: !cand.isCancelled
  };
}

function extractJsonLdScripts(rawHtml: string): string[] {
  if (typeof DOMParser !== 'undefined') {
    try {
      const doc = new DOMParser().parseFromString(rawHtml, 'text/html');
      return Array.from(doc.querySelectorAll('script[type="application/ld+json"]')).map(
        (s) => s.textContent || ''
      );
    } catch {
      // fallback below
    }
  }
  const scripts: string[] = [];
  const re = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(rawHtml)) !== null) {
    scripts.push(m[1] || '');
  }
  return scripts;
}

function extractJsonLdPassengers(item: Record<string, unknown>, fallbackBodyText: string): string[] {
  const names: string[] = [];
  const addPerson = (p: unknown) => {
    if (!p) return;
    if (typeof p === 'string') {
      const cleaned = p.trim();
      if (cleaned) names.push(cleaned);
      return;
    }
    if (Array.isArray(p)) {
      p.forEach(addPerson);
      return;
    }
    if (typeof p === 'object') {
      const obj = p as Record<string, unknown>;
      const fullName = String(obj.name || '').trim();
      if (fullName) {
        names.push(fullName);
      } else {
        const given = String(obj.givenName || '').trim();
        const family = String(obj.familyName || '').trim();
        const joined = `${given} ${family}`.trim();
        if (joined) names.push(joined);
      }
    }
  };

  addPerson(item.underName);
  addPerson(item.passenger);
  addPerson(item.passengers);
  addPerson(item.traveler);

  if (names.length > 0) {
    const deduped = new Set<string>();
    return names.filter((n) => {
      const key = n.toLowerCase();
      if (deduped.has(key)) return false;
      deduped.add(key);
      return true;
    });
  }

  return extractPassengerNames(fallbackBodyText);
}

export function parseJsonLdFlights(
  rawHtml: string,
  sourceLabel: string,
  existingFlights: FlightRecord[] = [],
  todayIso = getTodayIso(),
  airports: Record<string, Airport> = CURATED_AIRPORTS,
  airlines: Record<string, Airline> = CURATED_AIRLINES
): ScannedCandidate[] {
  if (!rawHtml || !rawHtml.includes('ld+json')) return [];
  const results: ScannedCandidate[] = [];
  const scripts = extractJsonLdScripts(rawHtml);
  const bodyText = safeHtmlToPlainText(rawHtml);

  const flatten = (node: unknown): Record<string, unknown>[] => {
    if (!node) return [];
    if (Array.isArray(node)) return node.flatMap(flatten);
    if (typeof node === 'object') {
      const obj = node as Record<string, unknown>;
      if (obj['@graph']) return flatten(obj['@graph']);
      return [obj];
    }
    return [];
  };

  scripts.forEach((rawJson) => {
    try {
      const items = flatten(JSON.parse(rawJson || '{}'));
      items.forEach((item, idx) => {
        if (!/FlightReservation/i.test(String(item['@type'] || ''))) return;
        const fl = (item.reservationFor || {}) as Record<string, unknown>;
        const depAirport = (fl.departureAirport || {}) as Record<string, unknown>;
        const arrAirport = (fl.arrivalAirport || {}) as Record<string, unknown>;
        const airlineObj = (fl.airline || {}) as Record<string, unknown>;

        const depAp = String(depAirport.iataCode || '').toUpperCase();
        const arrAp = String(arrAirport.iataCode || '').toUpperCase();
        const fNumRaw = String(fl.flightNumber || '').trim().toUpperCase();
        let carrier = String(airlineObj.iataCode || '').toUpperCase();
        if (!carrier && /^[A-Z0-9]{2}\s*\d+/.test(fNumRaw)) {
          carrier = fNumRaw.slice(0, 2);
        }

        const pnr = String(item.reservationNumber || '').trim().toUpperCase();
        if (!isValidPnr(pnr)) return;
        if (!isLegitAirline(carrier, airlines)) return;
        if (!/^[A-Z]{3}$/.test(depAp) || !/^[A-Z]{3}$/.test(arrAp) || depAp === arrAp) return;
        if (!airports[depAp] || !airports[arrAp]) return;
        if (!isLegitAirlineRoute(carrier, depAp, arrAp, airports, airlines)) return;

        const digitsMatch = fNumRaw.match(/\d{1,5}[A-Z]?/);
        if (!digitsMatch) return;
        const flightNo = `${carrier} ${digitsMatch[0]}`;

        const depIso = String(fl.departureTime || '');
        const arrIso = String(fl.arrivalTime || '');
        if (!/^\d{4}-\d{2}-\d{2}/.test(depIso)) return;
        const date = depIso.slice(0, 10);
        const isCancelled = /Cancelled/i.test(String(item.reservationStatus || ''));
        const passengers = extractJsonLdPassengers(item, bodyText);

        results.push(
          classifyDuplicateOrScheduleChange(
            {
              cid: `ld_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
              source: `${sourceLabel} (JSON-LD)`,
              airline: carrier,
              flightNo,
              from: depAp,
              to: arrAp,
              routeMissing: false,
              date,
              depTime: depIso.length >= 16 ? depIso.slice(11, 16) : '',
              arrTime: arrIso.length >= 16 ? arrIso.slice(11, 16) : '',
              pnr,
              seat: String(item.airplaneSeat || '').toUpperCase(),
              cabin: 'Economy',
              status: date > todayIso ? 'upcoming' : 'past',
              isCancelled,
              passengers
            },
            existingFlights
          )
        );
      });
    } catch {
      // ignore malformed JSON-LD block
    }
  });

  return results;
}

export function inferNearestYearForJulianDay(julianDay: number, refDateIso = getTodayIso()): number {
  const refYear = parseInt(refDateIso.slice(0, 4), 10) || new Date().getUTCFullYear();
  const refTime = Date.parse(`${refDateIso}T00:00:00Z`);
  let bestYear = refYear;
  let bestDiff = Infinity;
  for (const yr of [refYear - 1, refYear, refYear + 1]) {
    const candTime = Date.UTC(yr, 0, julianDay);
    const diff = Math.abs(candTime - refTime);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestYear = yr;
    }
  }
  return bestYear;
}

export function parseIataBcbpString(
  rawText: string,
  sourceLabel: string,
  existingFlights: FlightRecord[] = [],
  todayIso = getTodayIso(),
  airports: Record<string, Airport> = CURATED_AIRPORTS,
  airlines: Record<string, Airline> = CURATED_AIRLINES
): ScannedCandidate[] {
  const m = String(rawText || '').match(
    /M[1-4]([A-Z/\s]{20})([A-Z\s])([A-Z0-9\s]{7})([A-Z]{3})([A-Z]{3})([A-Z0-9\s]{3})([0-9\s]{5})([0-9]{3})([A-Z\s])([0-9A-Z\s]{4})/
  );
  if (!m) return [];
  const rawPassenger = m[1].trim();
  const pnr = m[3].trim().toUpperCase();
  const from = m[4].trim().toUpperCase();
  const to = m[5].trim().toUpperCase();
  const carrier = m[6].trim().toUpperCase();
  const fNum = m[7].trim().replace(/^0+/, '') || '';
  const julianDay = parseInt(m[8], 10);

  if (!fNum || !/\d/.test(fNum)) return [];
  if (!isValidPnr(pnr)) return [];
  if (!isLegitAirline(carrier, airlines)) return [];
  if (!airports[from] || !airports[to] || from === to) return [];
  if (!isLegitAirlineRoute(carrier, from, to, airports, airlines)) return [];
  if (!Number.isFinite(julianDay) || julianDay < 1 || julianDay > 366) return [];

  const seat = m[10].trim().replace(/^0+/, '').toUpperCase();
  const year = inferNearestYearForJulianDay(julianDay, todayIso);
  const dt = new Date(Date.UTC(year, 0, julianDay));
  const date = dt.toISOString().slice(0, 10);

  // Convert IATA LAST/FIRST to clean passenger list
  const passengers = extractPassengerNames(`Passenger: ${rawPassenger}`);

  return [
    classifyDuplicateOrScheduleChange(
      {
        cid: `bcbp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        source: `${sourceLabel} (BCBP)`,
        airline: carrier,
        flightNo: `${carrier} ${fNum}`,
        from,
        to,
        routeMissing: false,
        date,
        depTime: '',
        arrTime: '',
        pnr,
        seat,
        cabin: 'Economy',
        status: date > todayIso ? 'upcoming' : 'past',
        isCancelled: false,
        passengers
      },
      existingFlights
    )
  ];
}

function extractPnrFromText(text: string): string {
  const patterns = [
    /\b(?:Airline\s*PNR|GDS\s*PNR|PNR(?:\s*(?:No\.?|Number|Code))?)\s*[:#\-–]?\s*([A-Z0-9]{5,8})\b/i,
    /\b(?:Booking\s*Ref(?:erence)?(?:\s*(?:No\.?|Number|Code))?|Confirmation\s*(?:Code|Number|No\.?)|Reservation\s*(?:Number|Code)|Record\s*Locator)\s*[:#\-–/]?\s*(?:PNR\s*[:#\-–]?\s*)?([A-Z0-9]{5,8})\b/i
  ];
  for (const re of patterns) {
    const gm = new RegExp(re.source, 'gi');
    let m: RegExpExecArray | null;
    while ((m = gm.exec(text)) !== null) {
      const cand = (m[1] || '').toUpperCase();
      if (isValidPnr(cand)) return cand;
    }
  }
  return '';
}

function extractRoutePairsFromText(
  text: string,
  airports: Record<string, Airport>
): Array<{ from: string; to: string; index: number }> {
  const routePairs: Array<{ from: string; to: string; index: number }> = [];
  const seenSpan = new Set<string>();

  const addPair = (from: string, to: string, index: number) => {
    if (!airports[from] || !airports[to] || from === to) return;
    const spanKey = `${from}->${to}@${Math.floor(index / 25)}`;
    if (seenSpan.has(spanKey)) return;
    seenSpan.add(spanKey);
    routePairs.push({ from, to, index });
  };

  // 1. Explicit arrow / dash / "to" airport code pairs: BLR -> DEL, BLR - SIN, BLR to DEL
  const pairRe = /\b([A-Z]{3})\s*(?:->|→|–|-|:|\bto\b)\s*([A-Z]{3})\b/g;
  let pm: RegExpExecArray | null;
  while ((pm = pairRe.exec(text)) !== null) {
    const a = pm[1];
    const b = pm[2];
    if (!AIRPORT_STOPWORDS.has(a) && !AIRPORT_STOPWORDS.has(b)) {
      addPair(a, b, pm.index);
    }
  }

  // 2. Parenthesized airport codes on same line / nearby: "Bengaluru (BLR) ... Delhi (DEL)"
  const parenCodes: Array<{ code: string; index: number }> = [];
  const parenRe = /\(([A-Z]{3})\)/g;
  let am: RegExpExecArray | null;
  while ((am = parenRe.exec(text)) !== null) {
    const c = am[1];
    if (airports[c] && !AIRPORT_STOPWORDS.has(c)) {
      parenCodes.push({ code: c, index: am.index });
    }
  }
  for (let i = 0; i < parenCodes.length - 1; i++) {
    const a = parenCodes[i];
    const b = parenCodes[i + 1];
    // Only pair parenthesized codes that appear within ~220 chars of each other
    if (a.code !== b.code && b.index - a.index <= 220) {
      const alreadyHas = routePairs.some(
        (rp) => rp.from === a.code && rp.to === b.code && Math.abs(rp.index - a.index) < 120
      );
      if (!alreadyHas) {
        addPair(a.code, b.code, a.index);
        i++; // consume this pair so A->B, C->D don't falsely create B->C
      }
    }
  }

  return routePairs;
}

function extractLegitFlightMatches(
  text: string,
  airlines: Record<string, Airline>
): Array<{ airline: string; flightNo: string; index: number }> {
  const flightMatches: Array<{ airline: string; flightNo: string; index: number }> = [];

  const pushMatch = (code: string, num: string, index: number) => {
    const cleanCode = code.toUpperCase();
    if (!isLegitAirline(cleanCode, airlines)) return;
    const cleanNum = num.replace(/^0+(?=\d)/, '');
    const key = `${cleanCode} ${cleanNum}`;
    if (!flightMatches.some((x) => x.flightNo === key && Math.abs(x.index - index) < 40)) {
      flightMatches.push({ airline: cleanCode, flightNo: key, index });
    }
  };

  // 1. Explicit "Flight ... <AIRLINE_CODE> <NUM>" including "Indigo (6E) 7313" or "Flight: AI 2806"
  const explicitParenRe =
    /\bFlight(?:\s*(?:No\.?|Number|#))?[\s:.-]+(?:[A-Za-z][A-Za-z\s]{1,24}\(\s*([A-Z0-9]{2})\s*\)|([A-Z0-9]{2}))[-\s]?(\d{2,4})\b/gi;
  let efm: RegExpExecArray | null;
  while ((efm = explicitParenRe.exec(text)) !== null) {
    const code = (efm[1] || efm[2] || '').toUpperCase();
    pushMatch(code, efm[3], efm.index);
  }

  // 2. Parenthesized carrier + flight digits anywhere e.g. "IndiGo (6E) 7313" or "Air India (AI) 133"
  const parenCarrierRe = /\(\s*([A-Z0-9]{2})\s*\)[-\s]?(\d{2,4})\b/g;
  while ((efm = parenCarrierRe.exec(text)) !== null) {
    pushMatch(efm[1], efm[2], efm.index);
  }

  // 3. Generic IATA code + flight digits, strictly guarded against stopwords and years
  const genericFlightRe = /\b([A-Z0-9]{2})[-\s]?(\d{2,4})\b/g;
  let fm: RegExpExecArray | null;
  while ((fm = genericFlightRe.exec(text)) !== null) {
    const code = fm[1].toUpperCase();
    const numStr = fm[2];
    if (AIRLINE_STOPWORDS.has(code)) continue;
    if (/^\d{2}$/.test(code)) continue;
    if (!isLegitAirline(code, airlines)) continue;

    // Avoid matching word-like 2-letter tokens followed by a year (e.g. "AI 2026", "UK 2025")
    const numVal = parseInt(numStr, 10);
    if (WORD_LIKE_CARRIERS.has(code) && numStr.length === 4 && numVal >= 1990 && numVal <= 2035) {
      continue;
    }

    pushMatch(code, numStr, fm.index);
  }

  flightMatches.sort((a, b) => a.index - b.index);
  return flightMatches;
}

export function parseEmailText(
  rawText: string,
  sourceLabel = 'Pasted Email',
  existingFlights: FlightRecord[] = [],
  airports: Record<string, Airport> = CURATED_AIRPORTS,
  airlines: Record<string, Airline> = CURATED_AIRLINES,
  todayIso = getTodayIso(),
  passengerFilter?: PassengerFilterConfig
): ScannedCandidate[] {
  if (!rawText) return [];
  const effectiveAirports = Object.keys(airports).length > 0 ? airports : CURATED_AIRPORTS;
  const effectiveAirlines = Object.keys(airlines).length > 0 ? airlines : CURATED_AIRLINES;

  // Tier 1: Structured Schema.org FlightReservation JSON-LD
  const jsonLdFlights = parseJsonLdFlights(
    rawText,
    sourceLabel,
    existingFlights,
    todayIso,
    effectiveAirports,
    effectiveAirlines
  );
  if (jsonLdFlights.length > 0) {
    return applyPassengerFilterToCandidates(jsonLdFlights, passengerFilter);
  }

  // Tier 2: IATA BCBP Boarding Pass payload
  const bcbpFlights = parseIataBcbpString(
    rawText,
    sourceLabel,
    existingFlights,
    todayIso,
    effectiveAirports,
    effectiveAirlines
  );
  if (bcbpFlights.length > 0) {
    return applyPassengerFilterToCandidates(bcbpFlights, passengerFilter);
  }

  // Tier 3: Sanitized text + strict PNR, legit airline & legit route validation
  const text = safeHtmlToPlainText(rawText);
  if (!text) return [];

  const emailPnr = extractPnrFromText(text);
  if (!isValidPnr(emailPnr)) {
    return [];
  }

  const emailDate = extractOptionalDateFromText(text);
  const flightMatches = extractLegitFlightMatches(text, effectiveAirlines);
  const routePairs = extractRoutePairsFromText(text, effectiveAirports);

  if (flightMatches.length === 0 || routePairs.length === 0) {
    return [];
  }

  const isCancelled =
    /\b(cancell?ed|cancellation\s+request|cancellation\s+acknowledgement|refund\s+initiated)\b/i.test(text);
  const passengers = extractPassengerNames(text);
  const emailSeatMatch = text.match(/\bSeat(?:\s*(?:No\.?|Number))?[\s:.-]*(\d{1,2}[A-F])\b/i);
  const emailCabinMatch = text.match(/\b(Basic\s*Economy|Premium\s*Economy|Business|First|Economy)\b/i);
  const emailTimes = text.match(/\b([01]\d|2[0-3]):([0-5]\d)\b/g) || [];

  const candidates: ScannedCandidate[] = [];
  const seenLegKeys = new Set<string>();

  flightMatches.forEach((t, idx) => {
    const prevBoundary = idx > 0 ? flightMatches[idx - 1].index + 4 : 0;
    const nextBoundary = idx + 1 < flightMatches.length ? flightMatches[idx + 1].index : text.length;

    const fwdStart = t.index;
    const fwdEnd = Math.min(nextBoundary, t.index + 320);
    const fwdSlice = text.slice(fwdStart, fwdEnd);

    const legStart = Math.max(prevBoundary, t.index - 100);
    const legEnd = Math.min(nextBoundary, t.index + 320);
    const legSlice = text.slice(legStart, legEnd);

    // Find closest route pair inside bounded leg window, or fall back by index/single pair
    const boundedRoutes = routePairs.filter((rp) => rp.index >= legStart && rp.index < legEnd);
    let legRoute =
      boundedRoutes.sort((a, b) => Math.abs(a.index - t.index) - Math.abs(b.index - t.index))[0] ||
      routePairs[idx] ||
      (routePairs.length === 1 ? routePairs[0] : null);

    if (!legRoute) return;

    // Validate legit route for this airline
    if (!isLegitAirlineRoute(t.airline, legRoute.from, legRoute.to, effectiveAirports, effectiveAirlines)) {
      return;
    }

    const legPnr = extractPnrFromText(legSlice) || emailPnr;
    if (!isValidPnr(legPnr)) return;

    const legDate =
      extractOptionalDateFromText(fwdSlice) ||
      extractOptionalDateFromText(legSlice) ||
      emailDate;
    if (!legDate) return;

    const fwdTimes = fwdSlice.match(/\b([01]\d|2[0-3]):([0-5]\d)\b/g) || [];
    const legTimes =
      fwdTimes.length > 0
        ? fwdTimes
        : legSlice.match(/\b([01]\d|2[0-3]):([0-5]\d)\b/g) || [];
    const depTime = legTimes[0] || (flightMatches.length === 1 ? emailTimes[0] || '' : '');
    const arrTime = legTimes[1] || (flightMatches.length === 1 ? emailTimes[1] || '' : '');

    const localSeat =
      fwdSlice.match(/\bSeat(?:\s*(?:No\.?|Number))?[\s:.-]*(\d{1,2}[A-F])\b/i) ||
      legSlice.match(/\bSeat(?:\s*(?:No\.?|Number))?[\s:.-]*(\d{1,2}[A-F])\b/i);
    const seat = (localSeat ? localSeat[1] : emailSeatMatch ? emailSeatMatch[1] : '').toUpperCase();

    const localCabin =
      fwdSlice.match(/\b(Basic\s*Economy|Premium\s*Economy|Business|First|Economy)\b/i) ||
      legSlice.match(/\b(Basic\s*Economy|Premium\s*Economy|Business|First|Economy)\b/i);
    const cabin = (localCabin ? localCabin[1] : emailCabinMatch ? emailCabinMatch[1] : 'Economy').replace(
      /\s+/g,
      ' '
    );

    const legDedupKey = `${t.flightNo}|${legDate}|${legRoute.from}|${legRoute.to}`;
    if (seenLegKeys.has(legDedupKey)) return;
    seenLegKeys.add(legDedupKey);

    candidates.push(
      classifyDuplicateOrScheduleChange(
        {
          cid: `scan_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
          source: sourceLabel,
          airline: t.airline,
          flightNo: t.flightNo,
          from: legRoute.from,
          to: legRoute.to,
          routeMissing: false,
          date: legDate,
          depTime,
          arrTime,
          pnr: legPnr,
          seat,
          cabin,
          status: legDate > todayIso ? 'upcoming' : 'past',
          isCancelled,
          passengers
        },
        existingFlights
      )
    );
  });

  return applyPassengerFilterToCandidates(candidates, passengerFilter);
}
