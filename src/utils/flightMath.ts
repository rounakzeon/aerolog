import type { Airline, Airport, FlightRecord, ScanKeywords } from '../types';
import { getAirlineMeta } from '../data/airlines';
import { normalizeCabin } from '../data/cabins';

export function getTodayIso(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function haversineKm(fromCode: string, toCode: string, airports: Record<string, Airport>): number {
  const a = airports[fromCode];
  const b = airports[toCode];
  if (!a || !b) return 0;
  const R = 6371;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h = sinLat * sinLat + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLng * sinLng;
  return Math.round(2 * R * Math.asin(Math.sqrt(h)));
}

export function isFlightUpcoming(f: FlightRecord, todayIso = getTodayIso()): boolean {
  if (f.status === 'upcoming') return true;
  if (f.status === 'past') return false;
  return f.date > todayIso;
}

export function formatDateShort(iso: string): string {
  // Callers put the result into HTML, so only well-formed dates get through.
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return '—';
  const parts = iso.split('-');
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const mIdx = parseInt(parts[1], 10) - 1;
  return `${parts[2]} ${months[mIdx] || parts[1]} ${parts[0]}`;
}

export function escapeHtml(str: unknown): string {
  return String(str ?? '').replace(/[&<>"']/g, (s) => {
    const map: Record<string, string> = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    };
    return map[s] || s;
  });
}

export function formatAirportOption(a: Airport): string {
  return `${a.code} — ${a.city || a.name}, ${a.countryName || a.country}`;
}

export function formatAirlineOption(a: Airline): string {
  return `${a.code} — ${a.name}${!a.active ? ' (Legacy)' : ''}`;
}

export function extractIataFromInput(rawVal: string, len: 2 | 3): string {
  const s = String(rawVal || '').trim().toUpperCase();
  const re = len === 3 ? /^([A-Z]{3})(?:\b|\s|—|-)/ : /^([A-Z0-9]{2})(?:\b|\s|—|-)/;
  const m = s.match(re);
  return m ? m[1] : s.slice(0, len);
}

export function normalizeManualFlightNo(rawFlightNo: string, airlineCode = ''): string {
  const code = String(airlineCode || '').trim().toUpperCase();
  let s = String(rawFlightNo || '').trim().toUpperCase().replace(/\s+/g, ' ');
  if (!s) return code ? `${code} FLIGHT` : 'FLIGHT';

  // Collapse repeated airline prefix e.g. "FR FR 1234" or "FR FR1234" -> "FR 1234"
  const dupPrefix = s.match(/^([A-Z0-9]{2})\s+\1\s*([A-Z0-9-]+)$/);
  if (dupPrefix) {
    s = `${dupPrefix[1]} ${dupPrefix[2]}`;
  } else if (/^\d{1,5}[A-Z]?$/.test(s) && /^[A-Z0-9]{2}$/.test(code)) {
    s = `${code} ${s}`;
  } else {
    const compact = s.match(/^([A-Z0-9]{2})(\d{1,5}[A-Z]?)$/);
    if (compact) {
      s = `${compact[1]} ${compact[2]}`;
    }
  }
  return s.slice(0, 16);
}

export function hashColorForCode(code: string): string {
  const palette = ['#1d4ed8', '#0369a1', '#0f766e', '#4338ca', '#6d28d9', '#be123c', '#b45309', '#15803d', '#334155'];
  let h = 0;
  for (let i = 0; i < code.length; i++) h = (h * 31 + code.charCodeAt(i)) % palette.length;
  return palette[Math.abs(h) % palette.length];
}

export function parseCsvRow(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQ && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQ = !inQ;
      }
    } else if (ch === ',' && !inQ) {
      out.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

export function formatGmailTerm(term: string): string {
  const clean = String(term || '').trim().replace(/"/g, '');
  if (!clean) return '';
  return /\s|-/.test(clean) ? `"${clean}"` : clean;
}

// Phrases that identify flight booking / check-in emails from any airline or travel agency.
// Always searched, so saved keyword lists from older versions cannot narrow the scan.
export const CORE_FLIGHT_SEARCH_TERMS = [
  'boarding pass',
  'e-ticket',
  'eticket',
  'electronic ticket',
  'itinerary',
  'PNR',
  'booking reference',
  'booking confirmation',
  'flight confirmation',
  'flight booking',
  'flight ticket',
  'record locator',
  'confirmation code',
  'travel documents',
  'web check-in',
  'online check-in'
];

/**
 * Gmail search for flight emails. Airline/OTA names are *optional* context: an email matches if it
 * contains any core/ticket phrase, or talks about a flight booking, or names a listed airline in a
 * flight context. (Previously ticket AND airline terms were both required, so any airline missing
 * from the list was never fetched.)
 */
export function buildGmailFlightQuery(keywords: ScanKeywords): string {
  const seen = new Set<string>();
  const ticketTerms: string[] = [];
  for (const raw of [...CORE_FLIGHT_SEARCH_TERMS, ...(keywords.tickets || [])]) {
    const t = formatGmailTerm(raw);
    if (t && !seen.has(t.toLowerCase())) {
      seen.add(t.toLowerCase());
      ticketTerms.push(t);
    }
  }
  const airlineTerms = Array.from(new Set((keywords.airlines || []).map(formatGmailTerm).filter(Boolean)));
  const groups = [
    `{${ticketTerms.join(' ')}}`,
    '((flight OR flights) (booking OR confirmation OR confirmed OR reservation OR ticket OR itinerary OR "check-in"))'
  ];
  if (airlineTerms.length) {
    groups.push(`((${airlineTerms.join(' OR ')}) (flight OR booking OR ticket OR itinerary OR reservation OR PNR))`);
  }
  return groups.join(' OR ');
}

const FLIGHT_WORDS = ['flight', 'flights'];
const FLIGHT_CONTEXT_WORDS = ['booking', 'confirmation', 'confirmed', 'reservation', 'ticket', 'itinerary', 'check-in'];
const AIRLINE_CONTEXT_WORDS = ['flight', 'booking', 'ticket', 'itinerary', 'reservation', 'pnr'];

/**
 * Local twin of buildGmailFlightQuery, for emails read from files (a Gmail export): the same three
 * groups, matched as case-insensitive substrings of the email's text.
 */
export function matchesFlightSearchLocally(text: string, keywords: ScanKeywords): boolean {
  const hay = String(text || '').toLowerCase();
  const has = (term: string) => {
    const t = String(term || '').trim().toLowerCase();
    return Boolean(t) && hay.includes(t);
  };
  if ([...CORE_FLIGHT_SEARCH_TERMS, ...(keywords.tickets || [])].some(has)) return true;
  if (FLIGHT_WORDS.some(has) && FLIGHT_CONTEXT_WORDS.some(has)) return true;
  return (keywords.airlines || []).some(has) && AIRLINE_CONTEXT_WORDS.some(has);
}

export function getFlownActiveAirlinesForCountry(
  countryCode: string,
  flights: FlightRecord[],
  airlines: Record<string, Airline>,
  todayIso = getTodayIso()
): Set<string> {
  const flownSet = new Set<string>();
  flights.forEach((f) => {
    if (isFlightUpcoming(f, todayIso)) return;
    const meta = getAirlineMeta(f.airline, airlines);
    const effectiveCode = meta.countsAs || f.airline;
    const effMeta = getAirlineMeta(effectiveCode, airlines);
    if (effMeta.country === countryCode && effMeta.active && !effMeta.isCatalogOnly) {
      flownSet.add(effectiveCode);
    }
  });
  return flownSet;
}

export function getFlownActiveAirlinesForWorld(
  flights: FlightRecord[],
  airlines: Record<string, Airline>,
  todayIso = getTodayIso()
): Set<string> {
  const flownSet = new Set<string>();
  flights.forEach((f) => {
    if (isFlightUpcoming(f, todayIso)) return;
    const meta = getAirlineMeta(f.airline, airlines);
    const effectiveCode = meta.countsAs || f.airline;
    const effMeta = getAirlineMeta(effectiveCode, airlines);
    if (airlines[effectiveCode] && effMeta.active && !effMeta.isCatalogOnly) {
      flownSet.add(effectiveCode);
    }
  });
  return flownSet;
}

export function computeFlightStats(
  flights: FlightRecord[],
  airports: Record<string, Airport>,
  airlines: Record<string, Airline>,
  todayIso = getTodayIso()
) {
  const total = flights.length;
  const upcomingCount = flights.filter((f) => isFlightUpcoming(f, todayIso)).length;
  const pastFlights = flights.filter((f) => !isFlightUpcoming(f, todayIso));

  let totalKm = 0;
  const airportSet = new Set<string>();
  const countrySet = new Set<string>();
  pastFlights.forEach((f) => {
    totalKm += haversineKm(f.from, f.to, airports);
    airportSet.add(f.from);
    airportSet.add(f.to);
    if (airports[f.from]) countrySet.add(airports[f.from].country);
    if (airports[f.to]) countrySet.add(airports[f.to].country);
  });

  const indiaActive = Object.values(airlines).filter(
    (a) => a.country === 'IN' && a.active && !a.isCatalogOnly
  );
  const indiaFlown = getFlownActiveAirlinesForCountry('IN', flights, airlines, todayIso);
  const indiaLeft = Math.max(0, indiaActive.length - indiaFlown.size);

  const worldActive = Object.values(airlines).filter((a) => a.active && !a.isCatalogOnly);
  const worldFlown = getFlownActiveAirlinesForWorld(flights, airlines, todayIso);
  const worldAirlinesLeft = Math.max(0, worldActive.length - worldFlown.size);

  return {
    total,
    upcomingCount,
    totalKm,
    earthLaps: (totalKm / 40075).toFixed(2),
    airportsCount: airportSet.size,
    countriesCount: countrySet.size,
    indiaFlownCount: indiaFlown.size,
    indiaTotalCount: indiaActive.length,
    indiaLeft,
    worldAirlinesFlownCount: worldFlown.size,
    worldAirlinesTotalCount: worldActive.length,
    worldAirlinesLeft
  };
}

/**
 * Older versions pre-filled new installs with starter flights whose IDs were "f_<yyyymmdd>_<flight>"
 * and which had no PNR. Installs that still hold them keep them: they are marked as the user's own
 * so the automatic junk clean-up (which removes unverified PNR-less flights) leaves them alone.
 */
const LEGACY_STARTER_ID = /^f_\d{8}_[a-z0-9]{2,10}$/i;

export function validateFlightRecord(raw: unknown): FlightRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const from = String(obj.from || '').trim().toUpperCase();
  const to = String(obj.to || '').trim().toUpperCase();
  const airline = String(obj.airline || '').trim().toUpperCase();
  const date = String(obj.date || '').trim();
  if (!/^[A-Z]{3}$/.test(from) || !/^[A-Z]{3}$/.test(to) || from === to) return null;
  if (!/^[A-Z0-9]{2}$/.test(airline)) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;

  const depTime = /^\d{2}:\d{2}$/.test(String(obj.depTime || '')) ? String(obj.depTime) : '';
  const arrTime = /^\d{2}:\d{2}$/.test(String(obj.arrTime || '')) ? String(obj.arrTime) : '';
  const statusRaw = String(obj.status || 'auto');
  const status: FlightRecord['status'] =
    statusRaw === 'past' || statusRaw === 'upcoming' ? statusRaw : 'auto';
  const sourceRaw = String(obj.source || '');
  const source: FlightRecord['source'] =
    sourceRaw === 'baseline' || sourceRaw === 'manual' || sourceRaw === 'scan'
      ? sourceRaw
      : LEGACY_STARTER_ID.test(String(obj.id || ''))
        ? 'baseline'
        : undefined;

  return {
    id: String(obj.id || `f_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`),
    date,
    airline,
    flightNo: normalizeManualFlightNo(String(obj.flightNo || ''), airline),
    from,
    to,
    depTime,
    arrTime,
    pnr: String(obj.pnr || '').trim().toUpperCase().slice(0, 10),
    seat: String(obj.seat || '').trim().toUpperCase().slice(0, 8),
    cabin: normalizeCabin(obj.cabin),
    aircraft: String(obj.aircraft || '').trim().slice(0, 40),
    operatingAirline: String(obj.operatingAirline || '').trim().toUpperCase().slice(0, 4),
    status,
    ...(source ? { source } : {}),
    ...(obj.verified === true ? { verified: true } : {})
  };
}

export function buildFlightIcs(f: FlightRecord, todayIso = getTodayIso()): string {
  const baseDate = /^\d{4}-\d{2}-\d{2}$/.test(f.date) ? f.date : todayIso;
  const depHm = /^\d{2}:\d{2}$/.test(f.depTime) ? f.depTime : '09:00';
  const arrHm = /^\d{2}:\d{2}$/.test(f.arrTime) ? f.arrTime : '11:30';

  let endDate = baseDate;
  if (arrHm < depHm) {
    const [y, m, d] = baseDate.split('-').map(Number);
    const nextDay = new Date(Date.UTC(y, m - 1, d + 1));
    endDate = nextDay.toISOString().slice(0, 10);
  }

  const dtStart = baseDate.replace(/-/g, '') + 'T' + depHm.replace(':', '') + '00';
  const dtEnd = endDate.replace(/-/g, '') + 'T' + arrHm.replace(':', '') + '00';
  const cleanText = (v: string) => String(v || '').replace(/[\r\n,;]/g, ' ');

  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//StubAtlas//Flight//EN',
    'BEGIN:VEVENT',
    `UID:${cleanText(f.id)}@aerolog`,
    `DTSTART:${dtStart}`,
    `DTEND:${dtEnd}`,
    `SUMMARY:${cleanText(f.flightNo)} (${cleanText(f.from)} to ${cleanText(f.to)})`,
    `DESCRIPTION:PNR: ${cleanText(f.pnr || 'N/A')} | Seat: ${cleanText(f.seat || 'N/A')} | Cabin: ${cleanText(f.cabin || 'Economy')}`,
    'END:VEVENT',
    'END:VCALENDAR'
  ].join('\r\n');
}
