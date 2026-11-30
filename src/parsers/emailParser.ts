import type { Airline, Airport, FlightRecord, ScannedCandidate } from '../types';
import { getTodayIso } from '../utils/flightMath';

// Common 2-letter and 3-letter English/email tokens that also happen to be IATA codes
const AIRLINE_STOPWORDS = new Set([
  'IN', 'TO', 'ON', 'AT', 'IS', 'IT', 'NO', 'PM', 'AM', 'OR', 'BY', 'OF',
  'AS', 'SO', 'UP', 'GO', 'DO', 'WE', 'HE', 'ME', 'MY', 'US', 'RS', 'OK',
  'ID', 'HR', 'TV', 'PC', 'AC', 'DC', 'AD', 'AN', 'BE', 'EX', 'IF', 'MR',
  'MS', 'DR', 'ST', 'RD', 'LN', 'CO', 'UK', 'EU', 'UN'
]);

const AIRPORT_STOPWORDS = new Set([
  'ALL', 'AND', 'ARE', 'DAY', 'FOR', 'GOT', 'HAD', 'HAS', 'HER', 'HIM',
  'HIS', 'HOW', 'ITS', 'MAY', 'NEW', 'NOW', 'OLD', 'ONE', 'OUR', 'OUT',
  'OWN', 'RUN', 'SAW', 'SAY', 'SEE', 'SHE', 'SUN', 'TEN', 'THE', 'TOO',
  'TWO', 'USE', 'WAS', 'WAY', 'WHO', 'WHY', 'YES', 'YOU', 'NOT', 'AIR',
  'FLY', 'TAX', 'FEE', 'PNR', 'REF', 'PDF', 'URL', 'COM', 'NET', 'ORG',
  'LTD', 'PVT', 'INC', 'GET', 'SET', 'SIX', 'JAN', 'FEB', 'MAR', 'APR',
  'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC', 'MON', 'TUE', 'WED',
  'THU', 'FRI', 'SAT', 'SUN', 'GMT', 'IST', 'UTC', 'EST', 'PST', 'CRS',
  'ETA', 'ETD', 'STD', 'STA', 'VIP', 'BAG', 'MAX', 'MIN', 'ANY', 'VIA',
  'PAY', 'APP', 'WEB', 'OTP', 'SMS', 'AGE', 'SEX', 'NON', 'ADD', 'END',
  'FAQ', 'FYI', 'PIN', 'CVV', 'DOB', 'GST', 'INR', 'USD', 'EUR', 'GBP',
  'AED', 'SGD', 'THB', 'JPY', 'KGS', 'LBS', 'HRS', 'QTY', 'AMT', 'DUE',
  'BKG', 'TKT', 'FLT', 'DEP', 'ARR', 'TER', 'GAT', 'CEO', 'CFO', 'CTO',
  'API', 'SDK', 'PWA', 'SVG', 'PNG', 'JPG', 'TXT', 'EML', 'CSV'
]);

function parseMonth(mStr: string): string | null {
  const months: Record<string, string> = {
    jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06',
    jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12'
  };
  return months[mStr.slice(0, 3).toLowerCase()] || null;
}

export function extractDateFromText(text: string, todayIso = getTodayIso()): string {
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

  return todayIso;
}

export function safeHtmlToPlainText(raw: string): string {
  if (!raw) return '';
  if (/<[a-z][\s\S]*>/i.test(raw)) {
    if (typeof DOMParser !== 'undefined') {
      try {
        const doc = new DOMParser().parseFromString(raw, 'text/html');
        doc.querySelectorAll('script,style,noscript').forEach((el) => el.remove());
        return (doc.body?.textContent || '').replace(/\s+/g, ' ').trim();
      } catch {
        // fallback below
      }
    }
    return raw
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/\s+/g, ' ')
      .trim();
  }
  return String(raw).replace(/\s+/g, ' ').trim();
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

export function parseJsonLdFlights(
  rawHtml: string,
  sourceLabel: string,
  existingFlights: FlightRecord[] = [],
  todayIso = getTodayIso()
): ScannedCandidate[] {
  if (!rawHtml || !rawHtml.includes('ld+json')) return [];
  const results: ScannedCandidate[] = [];
  const scripts = extractJsonLdScripts(rawHtml);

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
        const carrier = String(airlineObj.iataCode || '').toUpperCase();
        const fNumRaw = String(fl.flightNumber || '').trim();
        const flightNo =
          carrier && !fNumRaw.toUpperCase().startsWith(carrier)
            ? `${carrier} ${fNumRaw}`.trim()
            : fNumRaw.toUpperCase();
        const depIso = String(fl.departureTime || '');
        const arrIso = String(fl.arrivalTime || '');
        const date = /^\d{4}-\d{2}-\d{2}/.test(depIso) ? depIso.slice(0, 10) : todayIso;
        const isCancelled = /Cancelled/i.test(String(item.reservationStatus || ''));
        if (!/^[A-Z]{3}$/.test(depAp) || !/^[A-Z]{3}$/.test(arrAp)) return;

        results.push(
          classifyDuplicateOrScheduleChange(
            {
              cid: `ld_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
              source: `${sourceLabel} (JSON-LD)`,
              airline: carrier || flightNo.slice(0, 2) || '6E',
              flightNo: flightNo || `${carrier || '6E'} FLIGHT`,
              from: depAp,
              to: arrAp,
              routeMissing: false,
              date,
              depTime: depIso.length >= 16 ? depIso.slice(11, 16) : '',
              arrTime: arrIso.length >= 16 ? arrIso.slice(11, 16) : '',
              pnr: String(item.reservationNumber || '').toUpperCase(),
              seat: String(item.airplaneSeat || '').toUpperCase(),
              cabin: 'Economy',
              status: date > todayIso ? 'upcoming' : 'past',
              isCancelled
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
  todayIso = getTodayIso()
): ScannedCandidate[] {
  const m = String(rawText || '').match(
    /M[1-4]([A-Z/\s]{20})([A-Z\s])([A-Z0-9\s]{7})([A-Z]{3})([A-Z]{3})([A-Z0-9\s]{3})([0-9\s]{5})([0-9]{3})([A-Z\s])([0-9A-Z\s]{4})/
  );
  if (!m) return [];
  const pnr = m[3].trim().toUpperCase();
  const from = m[4].trim().toUpperCase();
  const to = m[5].trim().toUpperCase();
  const carrier = m[6].trim().toUpperCase();
  const fNum = m[7].trim().replace(/^0+/, '') || '0';
  const julianDay = parseInt(m[8], 10);
  if (!Number.isFinite(julianDay) || julianDay < 1 || julianDay > 366) return [];
  const seat = m[10].trim().replace(/^0+/, '').toUpperCase();
  const year = inferNearestYearForJulianDay(julianDay, todayIso);
  const dt = new Date(Date.UTC(year, 0, julianDay));
  const date = dt.toISOString().slice(0, 10);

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
        isCancelled: false
      },
      existingFlights
    )
  ];
}

export function parseEmailText(
  rawText: string,
  sourceLabel = 'Pasted Email',
  existingFlights: FlightRecord[] = [],
  airports: Record<string, Airport> = {},
  airlines: Record<string, Airline> = {},
  todayIso = getTodayIso()
): ScannedCandidate[] {
  if (!rawText) return [];

  // Tier 1: Structured Schema.org FlightReservation JSON-LD
  const jsonLdFlights = parseJsonLdFlights(rawText, sourceLabel, existingFlights, todayIso);
  if (jsonLdFlights.length > 0) return jsonLdFlights;

  // Tier 2: IATA BCBP Boarding Pass payload
  const bcbpFlights = parseIataBcbpString(rawText, sourceLabel, existingFlights, todayIso);
  if (bcbpFlights.length > 0) return bcbpFlights;

  // Tier 3: Sanitized plain text + stopword-protected regex heuristics
  const text = safeHtmlToPlainText(rawText);
  if (!text) return [];

  const isCancelled =
    /\b(cancell?ed|cancellation\s+request|cancellation\s+acknowledgement|refund\s+initiated)\b/i.test(text);

  // Filter out common 2-letter English stopwords from airline codes unless preceded by Flight context
  const safeAirlineCodes = Object.keys(airlines).filter((c) => !AIRLINE_STOPWORDS.has(c));
  const flightMatches: Array<{ airline: string; flightNo: string; index: number }> = [];

  if (safeAirlineCodes.length > 0) {
    // Process in chunks if catalog is huge so regex stays small & fast
    const safeSet = new Set(safeAirlineCodes);
    const genericFlightRe = /\b([A-Z0-9]{2})[-\s]?(\d{2,4})\b/g;
    let fm: RegExpExecArray | null;
    while ((fm = genericFlightRe.exec(text)) !== null) {
      const code = fm[1].toUpperCase();
      if (!safeSet.has(code)) continue;
      // Extra guard: avoid matching years like "20 26" or "19 99"
      if (/^\d{2}$/.test(code)) continue;
      const key = `${code} ${fm[2]}`;
      if (!flightMatches.some((x) => x.flightNo === key)) {
        flightMatches.push({ airline: code, flightNo: key, index: fm.index });
      }
    }
  }

  // Also catch explicit "Flight: <STOPWORD_CARRIER> <NUM>" (e.g., "Flight: AT 201" or "Flight IN 123")
  const explicitFlightRe = /\bFlight(?:\s*(?:No\.?|Number|#))?[\s:.-]+([A-Z0-9]{2})[-\s]?(\d{2,4})\b/gi;
  let efm: RegExpExecArray | null;
  while ((efm = explicitFlightRe.exec(text)) !== null) {
    const code = efm[1].toUpperCase();
    if (airlines[code]) {
      const key = `${code} ${efm[2]}`;
      if (!flightMatches.some((x) => x.flightNo === key)) {
        flightMatches.push({ airline: code, flightNo: key, index: efm.index });
      }
    }
  }

  // Detect all route pairs for multi-leg itineraries
  const routePairs: Array<{ from: string; to: string }> = [];
  const pairRe = /\b([A-Z]{3})\s*(?:->|→|–|-|:|to)\s*([A-Z]{3})\b/g;
  let pm: RegExpExecArray | null;
  while ((pm = pairRe.exec(text)) !== null) {
    const a = pm[1];
    const b = pm[2];
    if (
      airports[a] &&
      airports[b] &&
      a !== b &&
      !AIRPORT_STOPWORDS.has(a) &&
      !AIRPORT_STOPWORDS.has(b)
    ) {
      routePairs.push({ from: a, to: b });
    }
  }

  if (routePairs.length === 0) {
    const foundAirports: string[] = [];
    // Prefer parenthesized airport codes first: e.g., "Bengaluru (BLR)"
    const parenRe = /\(([A-Z]{3})\)/g;
    let am: RegExpExecArray | null;
    while ((am = parenRe.exec(text)) !== null) {
      const c = am[1];
      if (airports[c] && !foundAirports.includes(c)) {
        foundAirports.push(c);
      }
    }
    // Fallback to standalone uppercase codes excluding common English stopwords
    if (foundAirports.length < 2) {
      const bareRe = /\b([A-Z]{3})\b/g;
      while ((am = bareRe.exec(text)) !== null) {
        const c = am[1];
        if (airports[c] && !AIRPORT_STOPWORDS.has(c) && !foundAirports.includes(c)) {
          foundAirports.push(c);
        }
      }
    }
    if (foundAirports.length >= 2) {
      for (let i = 0; i < foundAirports.length - 1; i++) {
        routePairs.push({ from: foundAirports[i], to: foundAirports[i + 1] });
      }
    }
  }

  const date = extractDateFromText(text, todayIso);
  const pnrMatch = text.match(/\b(?:PNR|Booking\s*Ref(?:\.|erence)?)[\s:.-]*([A-Z0-9]{5,8})\b/i);
  const seatMatch = text.match(/\bSeat[\s:.-]*(\d{1,2}[A-F])\b/i);
  const timeMatches = text.match(/\b([01]\d|2[0-3]):([0-5]\d)\b/g) || [];
  const cabinMatch = text.match(/\b(Basic\s*Economy|Premium\s*Economy|Business|First|Economy)\b/i);

  if (flightMatches.length === 0 && routePairs.length === 0) {
    return [];
  }

  const targets =
    flightMatches.length > 0 ? flightMatches : [{ airline: '6E', flightNo: 'FLIGHT', index: 0 }];

  return targets.map((t, idx) => {
    const legRoute = routePairs[idx] || routePairs[0] || null;
    return classifyDuplicateOrScheduleChange(
      {
        cid: `scan_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
        source: sourceLabel,
        airline: t.airline,
        flightNo: t.flightNo,
        from: legRoute ? legRoute.from : 'BLR',
        to: legRoute ? legRoute.to : 'CCU',
        routeMissing: !legRoute,
        date,
        depTime: timeMatches[idx * 2] || timeMatches[0] || '',
        arrTime: timeMatches[idx * 2 + 1] || timeMatches[1] || '',
        pnr: pnrMatch ? pnrMatch[1].toUpperCase() : '',
        seat: seatMatch ? seatMatch[1].toUpperCase() : '',
        cabin: cabinMatch ? cabinMatch[1].replace(/\s+/g, ' ') : 'Economy',
        status: date > todayIso ? 'upcoming' : 'past',
        isCancelled
      },
      existingFlights
    );
  });
}
