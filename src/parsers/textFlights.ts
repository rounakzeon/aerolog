// Text-tier flight extraction. Works on normalized text of one document (email body, PDF, subject).
//
// Strategy: find flight-number mentions that have real context, find airport mentions of several
// kinds, then attach route / date / times / PNR to each flight from its own neighbourhood:
// first the same line, then the layout (details after vs. before the flight number) that explains
// the most flights. Evidence that is used for one flight cannot be reused for another, so a stray
// flight number never borrows another leg's route.

import type { Airline, Airport, ScanReviewReason } from '../types';
import { isLegitAirline, isLegitAirlineRoute, isValidPnr } from '../utils/flightValidation';
import { sentenceAtIsCancellation } from './cancellation';
import { placeMatchesCode, resolvePlaceWords } from './catalogIndex';
import { findDateMentions, findTimeMentions, type DateMention, type TimeMention } from './dateTime';

export interface TextExtractContext {
  airports: Record<string, Airport>;
  airlines: Record<string, Airline>;
  refIso: string;
  hasSentDate: boolean;
  namedAirlines: Set<string>;
}

/** Partial leg as seen in one document; completed by merging across documents. */
export interface DocLeg {
  airline: string;
  flightNo: string;
  from: string;
  to: string;
  date: string;
  dateYearInferred: boolean;
  dateAmbiguous: boolean;
  depTime: string;
  arrTime: string;
  pnr: string;
  seat: string;
  cabin: string;
  superseded: boolean;
  /** The sentence mentioning this flight says it was cancelled. */
  cancelled: boolean;
}

// ------------------------------------------------------------------------------------------------
// Vocabulary
// ------------------------------------------------------------------------------------------------

// Two-letter airline codes that are also everyday words/abbreviations: need explicit context.
const AIRLINE_CODE_STOPWORDS = new Set([
  'IN', 'TO', 'ON', 'AT', 'IS', 'IT', 'NO', 'PM', 'AM', 'OR', 'BY', 'OF', 'AS', 'SO', 'UP', 'GO',
  'DO', 'WE', 'HE', 'ME', 'MY', 'US', 'RS', 'OK', 'ID', 'HR', 'TV', 'PC', 'AC', 'DC', 'AD', 'AN',
  'BE', 'EX', 'IF', 'MR', 'MS', 'DR', 'ST', 'RD', 'LN', 'CO', 'UK', 'EU', 'UN', 'HI', 'OH', 'VS',
  'AI', 'NA', 'PO', 'TN', 'QR', 'PS', 'GB', 'MB', 'KB', 'TB', 'CC', 'CV', 'SR', 'JR', 'NR', 'XL'
]);

// Three-letter tokens that are never airports in an itinerary context.
const HARD_AIRPORT_STOPWORDS = new Set([
  'PNR', 'REF', 'TAX', 'FEE', 'GST', 'VAT', 'INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD', 'THB', 'JPY',
  'QAR', 'MYR', 'SAR', 'KWD', 'OMR', 'BHD', 'IDR', 'PHP', 'VND', 'KRW', 'CNY', 'HKD', 'AUD', 'NZD',
  'CAD', 'CHF', 'KGS', 'LBS', 'PDF', 'URL', 'COM', 'NET', 'ORG', 'WWW', 'ETA', 'ETD', 'STD', 'STA',
  'DEP', 'ARR', 'FLT', 'TKT', 'BKG', 'ADT', 'CHD', 'INF', 'PAX', 'GMT', 'IST', 'UTC', 'EST', 'PST',
  'CET', 'AND', 'THE', 'FOR', 'YOU', 'ALL', 'NOT', 'ARE', 'OUR', 'HAS', 'WAS', 'ANY', 'VIA', 'NON',
  'OTP', 'SMS', 'PIN', 'CVV', 'DOB', 'FAQ', 'API', 'APP', 'WEB', 'MRS', 'MSTR', 'MISS', 'QTY', 'AMT',
  'NIL', 'YES', 'BAG', 'PCS', 'MAX', 'MIN', 'NEW', 'OLD', 'ONE', 'TWO', 'SIX', 'TEN'
]);

// Real airports whose codes are also words / weekday / month names: need corroboration when bare.
const SOFT_AIRPORT_STOPWORDS = new Set([
  'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN', 'JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL',
  'AUG', 'SEP', 'OCT', 'NOV', 'DEC', 'DAY', 'GOT', 'HAD', 'HER', 'HIM', 'HIS', 'HOW', 'ITS', 'NOW',
  'OUT', 'OWN', 'RUN', 'SAW', 'SAY', 'SEE', 'SHE', 'TOO', 'USE', 'WAY', 'WHO', 'WHY', 'AIR', 'FLY',
  'CAN', 'MAN', 'BAD', 'BIG', 'CAR', 'BUS', 'CAT', 'DOG', 'FAT', 'FUN', 'HOT', 'ICE', 'LED', 'LOW',
  'MAD', 'RED', 'TOP', 'SEA', 'SAN', 'DAD', 'LOS', 'ACE', 'BUD', 'BOG', 'WAW', 'ADD', 'END', 'PAY',
  'GET', 'SET', 'AGE', 'SEX', 'DUE', 'VIP', 'CEO', 'CFO', 'CTO', 'SDK', 'PWA', 'SVG', 'PNG', 'JPG',
  'TXT', 'EML', 'CSV', 'LTD', 'PVT', 'INC', 'TER', 'GAT', 'CRS', 'HRS', 'BOX', 'KEY', 'MAP', 'ROW'
]);

const PNR_EXTRA_STOPWORDS = new Set([
  'ISSUED', 'AGENT', 'CLASS', 'ADULT', 'CHILD', 'INFANT', 'NUMBER', 'STATUS', 'VALID', 'CARRIER',
  'ARRIVAL', 'DEPARTS', 'ORIGIN', 'TICKET', 'TICKETS', 'PLEASE', 'BELOW', 'ABOVE', 'DETAILS', 'GIVEN',
  'CONFIRMED', 'PENDING', 'NAME', 'NAMES', 'DATE', 'DATES', 'ROUTE', 'FARES', 'TOTAL', 'TAXES',
  'MEALS', 'SEATS', 'CABIN', 'GATE', 'TERMINAL', 'BAGGAGE', 'TRAVEL', 'TRIP', 'JOURNEY', 'ONWARD',
  'RETURN', 'OUTBOUND', 'INBOUND', 'SECTOR', 'SECTORS', 'TRAVELER', 'GUEST', 'GUESTS', 'MEMBER',
  'NUMBERS', 'HOLDER', 'COPY', 'PRINT', 'EMAIL', 'MOBILE', 'PHONE', 'ATTACHED', 'ENCLOSED'
]);

const FLIGHT_LABEL_RE =
  /\b(?:flights?|flt|flug|vuelo|vol|voo|volo)(?:\s*(?:no\.?|nos\.?|number|num|#|code|details?|info|information))?\b/gi;

const NON_AIR_TRANSPORT_RE =
  /\b(?:train|trains|bus|buses|coach|rail|railway|ferry|ship|cruise|metro|tram|platform|berth|route\s+no)\b[^\n]{0,14}$/i;
const CURRENCY_BEFORE_RE = /(?:₹|\$|€|£|¥|\brs\.?|\binr|\busd|\beur|\bgbp|\baed|\bsgd|\bqar|\bmyr|\bthb)\s*$/i;
const UNIT_AFTER_RE =
  /^\s?(?:%|kgs?\b|kms?\b|km\/h|lbs?\b|hrs?\b|hours?\b|mins?\b|minutes?\b|pcs\b|pts\b|points\b|miles\b|nights?\b|days?\b|seats?\b|x\b|th\b|st\b|nd\b|rd\b|am\b|pm\b|cm\b|mm\b|ml\b|gb\b|mb\b|mp\b)/i;
const AIRCRAFT_CONTEXT_RE = /\b(?:airbus|boeing|embraer|bombardier|atr|aircraft|equipment|plane|fleet|type|operated\s+aircraft)\b[^\n]{0,16}$/i;

// ------------------------------------------------------------------------------------------------
// Flight-number mentions
// ------------------------------------------------------------------------------------------------

interface FlightMention {
  airline: string;
  num: string;
  flightNo: string;
  index: number;
  end: number;
  /** Must find a route on its own line to count (no explicit context). */
  needsSameLineRoute: boolean;
}

function isAircraftType(code: string, num: string, compact: boolean): boolean {
  if (!compact || num.length !== 2) return false;
  return (
    (code === 'A3' && /^[1-8]\d$/.test(num)) ||
    (code === 'A2' && /^[0-2]\d$/.test(num)) ||
    (code === 'B7' && /^[0-8]\d$/.test(num)) ||
    (code === 'E1' && /^[3-9]\d$/.test(num)) ||
    (code === 'E2' && /^\d\d$/.test(num))
  );
}

function hasFlightLabelBefore(text: string, index: number): boolean {
  const start = Math.max(0, index - 40);
  const window = text.slice(start, index);
  FLIGHT_LABEL_RE.lastIndex = 0;
  let last: RegExpExecArray | null = null;
  let m: RegExpExecArray | null;
  while ((m = FLIGHT_LABEL_RE.exec(window)) !== null) last = m;
  if (!last) return false;
  const between = window.slice(last.index + last[0].length);
  // Only separators / an airline name between the label and the code, at most one line break.
  return !/\d/.test(between) && (between.match(/\n/g) || []).length <= 1 && between.length <= 32;
}

function findFlightMentions(text: string, ctx: TextExtractContext): FlightMention[] {
  const out: FlightMention[] = [];
  const consider = (codeRaw: string, numRaw: string, index: number, end: number, paren: boolean, compact: boolean) => {
    const code = codeRaw.toUpperCase();
    if (!/[A-Z]/.test(code)) return;
    const al = ctx.airlines[code];
    if (!al) return;
    const named = ctx.namedAirlines.has(code);
    if (!isLegitAirline(code, ctx.airlines) && !named) return; // catalog-only codes need the name
    const num = numRaw.replace(/^0+(?=\d)/, '');
    const before = text.slice(Math.max(0, index - 24), index);
    if (NON_AIR_TRANSPORT_RE.test(before) || CURRENCY_BEFORE_RE.test(before)) return;
    if (isAircraftType(code, num, compact) || AIRCRAFT_CONTEXT_RE.test(before)) return;

    const labelled = paren || hasFlightLabelBefore(text, index);
    const yearLike = num.length === 4 && +num >= 1950 && +num <= 2049;
    const wordLike = AIRLINE_CODE_STOPWORDS.has(code) || num.length === 1;
    let needsSameLineRoute = !(labelled || named);
    if (wordLike && !(labelled || named)) return;
    if (yearLike && !labelled) needsSameLineRoute = true;
    out.push({ airline: code, num, flightNo: `${code} ${num}`, index, end, needsSameLineRoute });
  };

  // "IndiGo (6E) 7313"
  const parenRe = /\(\s*([A-Z0-9]{2})\s*\)\s?-?\s?(\d{1,4})(?![\d])/g;
  let m: RegExpExecArray | null;
  while ((m = parenRe.exec(text)) !== null) {
    if (/^[:.,]\d/.test(text.slice(m.index + m[0].length, m.index + m[0].length + 2))) continue;
    consider(m[1], m[2], m.index, m.index + m[0].length, true, false);
  }

  // "6E 201", "6E-201", "6E201", "KC858", "EK 1"
  const re = /([A-Z0-9]{2})( ?- ?| )?(\d{1,4})(?!\d)/g;
  while ((m = re.exec(text)) !== null) {
    const index = m.index;
    const end = index + m[0].length;
    const prev = text[index - 1] || ' ';
    if (/[A-Za-z0-9/=@._&?+$€£₹%\\]/.test(prev)) {
      re.lastIndex = index + 1;
      continue;
    }
    const after = text.slice(end, end + 8);
    if (/^[A-Za-z]/.test(after) || /^[:.,/]\d/.test(after) || /^-\d/.test(after) || UNIT_AFTER_RE.test(after)) {
      re.lastIndex = index + 1;
      continue;
    }
    if (out.some((o) => index >= o.index && index < o.end)) continue;
    consider(m[1], m[3], index, end, false, !m[2]);
  }
  out.sort((a, b) => a.index - b.index);
  return out;
}

// ------------------------------------------------------------------------------------------------
// Airport mentions
// ------------------------------------------------------------------------------------------------

interface AirportMention {
  code: string;
  index: number;
  end: number;
  role?: 'from' | 'to';
  pair?: number;
  used?: boolean;
}

function findAirportMentions(text: string, ctx: TextExtractContext): AirportMention[] {
  const { airports } = ctx;
  const out: AirportMention[] = [];
  let pairId = 0;
  const known = (c: string) => Boolean(airports[c]) && !HARD_AIRPORT_STOPWORDS.has(c);
  let m: RegExpExecArray | null;

  // 1. Code pairs: "BLR -> DEL", "BLR - DEL", "BLR to DEL", "BLR / DEL", "BLR ✈ DEL", "BLR > DEL"
  const pairRe = /\b([A-Z]{3})\s*(?:->|=>|>|»|›|✈|✈️?|-|\/|\bto\b|\bTO\b)\s*([A-Z]{3})\b/g;
  while ((m = pairRe.exec(text)) !== null) {
    const [a, b] = [m[1], m[2]];
    if (a === b || !known(a) || !known(b)) {
      pairRe.lastIndex = m.index + 3;
      continue;
    }
    if (SOFT_AIRPORT_STOPWORDS.has(a) && SOFT_AIRPORT_STOPWORDS.has(b)) {
      pairRe.lastIndex = m.index + 3;
      continue;
    }
    pairId++;
    out.push({ code: a, index: m.index, end: m.index + 3, role: 'from', pair: pairId });
    const bIdx = m.index + m[0].length - 3;
    out.push({ code: b, index: bIdx, end: bIdx + 3, role: 'to', pair: pairId });
    pairRe.lastIndex = bIdx; // allow chained "BLR - DEL - DXB"
  }

  // 2. Parenthesised codes: "Bengaluru (BLR)"
  const parenRe = /\(\s*([A-Z]{3})\s*\)/g;
  while ((m = parenRe.exec(text)) !== null) {
    const c = m[1];
    if (!known(c)) continue;
    if (SOFT_AIRPORT_STOPWORDS.has(c) && !placeMatchesCode(text.slice(Math.max(0, m.index - 40), m.index), c, airports)) continue;
    out.push({ code: c, index: m.index + 1, end: m.index + 4 });
  }

  // 3. "CITY/CODE" (boarding-pass PDFs): "AKTAU/SCO", "ALMATY INTL/ALA"
  const slashRe = /([A-Za-z][A-Za-z .'-]{1,40})\/([A-Z]{3})\b/g;
  while ((m = slashRe.exec(text)) !== null) {
    const c = m[2];
    if (!known(c)) continue;
    const place = m[1].split('\n').pop() || '';
    if (!placeMatchesCode(place, c, airports) && SOFT_AIRPORT_STOPWORDS.has(c)) continue;
    const idx = m.index + m[0].length - 3;
    out.push({ code: c, index: idx, end: idx + 3 });
  }

  // 4. Labelled origin / destination with a code or a place name (value may be on the next line)
  const labelRe =
    /\b(from|origin|departure|departing|depart|departs|leaving|dep|to|destination|arrival|arriving|arrive|arrives|arr|going\s+to)\b(?:\s+(?:airport|city|station))?\s*(:|-)?[ \t]*(\n[ \t]*)?([^\n]{1,60})/gi;
  while ((m = labelRe.exec(text)) !== null) {
    const label = m[1].toLowerCase();
    const hasColon = Boolean(m[2]);
    if ((label === 'from' || label === 'to') && !hasColon) continue;
    const role: 'from' | 'to' = /^(from|origin|dep)/.test(label) ? 'from' : 'to';
    const value = m[4];
    const valueIdx = m.index + m[0].length - value.length;
    // Let a following label on the same line ("FROM: X TO: Y") be matched on its own.
    labelRe.lastIndex = valueIdx;
    const codeM = value.match(/^([A-Z]{3})\b(?!\/)/) || value.match(/^[A-Za-z][A-Za-z .'-]{1,40}\/([A-Z]{3})\b/);
    if (codeM && known(codeM[1])) {
      out.push({ code: codeM[1], index: valueIdx, end: valueIdx + codeM[0].length, role });
      continue;
    }
    const nameText = value
      .replace(/^(?:\s*\d{1,2}[:.h]\d{2}(?:\s*[AaPp]\.?\s?[Mm]\b\.?)?\s*-?\s*)+/, '')
      .split(/[\d(,|•/]| - |->/)[0];
    // Consecutive place-name words only: stop at the first token that is not a word (e.g. "TO:").
    const words: string[] = [];
    for (const w of nameText.split(/\s+/).filter(Boolean)) {
      if (!/^[A-Za-z][A-Za-z.'-]*$/.test(w)) break;
      words.push(w);
    }
    const hit = resolvePlaceWords(words, airports, true, 5);
    if (hit) out.push({ code: hit.code, index: valueIdx, end: valueIdx + nameText.length, role });
  }

  // 5. Bare codes next to a time, alone on a line, or as "BLR DEL" in a table row
  const bareRe = /\b([A-Z]{3})\b/g;
  while ((m = bareRe.exec(text)) !== null) {
    const c = m[1];
    if (!known(c) || SOFT_AIRPORT_STOPWORDS.has(c)) continue;
    const idx = m.index;
    if (out.some((o) => o.code === c && Math.abs(o.index - idx) <= 4)) continue;
    const after = text.slice(idx + 3, idx + 12);
    const before = text.slice(Math.max(0, idx - 9), idx);
    const lineStart = text.lastIndexOf('\n', idx - 1) + 1;
    const lineEndRaw = text.indexOf('\n', idx);
    const line = text.slice(lineStart, lineEndRaw === -1 ? text.length : lineEndRaw).trim();
    const nearTime = /^\s*\d{1,2}[:.h]\d{2}/.test(after) || /\d{1,2}[:.h]\d{2}\s*$/.test(before);
    const aloneOnLine = line === c || placeMatchesCode(line.replace(c, ''), c, airports);
    const codePair = /^\s+[A-Z]{3}\b/.test(after) && known(after.trim().slice(0, 3)) && !SOFT_AIRPORT_STOPWORDS.has(after.trim().slice(0, 3));
    const pairedBefore = /\b([A-Z]{3})\s+$/.exec(before);
    const pairedWithPrev = Boolean(pairedBefore && known(pairedBefore[1]) && !SOFT_AIRPORT_STOPWORDS.has(pairedBefore[1]));
    if (nearTime || aloneOnLine || codePair || pairedWithPrev) out.push({ code: c, index: idx, end: idx + 3 });
  }

  // 6. City names around a separator: "Bengaluru to Kolkata", "Mumbai - Dubai", "Delhi -> Goa"
  const nameSepRe = /([A-Z][A-Za-z.'-]*(?:[ ][A-Z][A-Za-z.'-]*){0,3})[ ]*(?:->|-|>|\bto\b|\bTO\b)[ ]*([A-Z][A-Za-z.'-]*(?:[ ][A-Za-z][A-Za-z.'-]*){0,4})/g;
  while ((m = nameSepRe.exec(text)) !== null) {
    const left = resolvePlaceWords(m[1].split(' '), airports, false, 4);
    const right = resolvePlaceWords(m[2].split(' '), airports, true, 4);
    if (!left || !right || left.code === right.code) {
      nameSepRe.lastIndex = m.index + Math.max(1, m[1].length);
      continue;
    }
    pairId++;
    const rightIdx = m.index + m[0].length - m[2].length;
    out.push({ code: left.code, index: m.index, end: m.index + m[1].length, role: 'from', pair: pairId });
    out.push({ code: right.code, index: rightIdx, end: rightIdx + m[2].length, role: 'to', pair: pairId });
  }

  out.sort((a, b) => a.index - b.index || (a.pair ? -1 : 1));
  return out;
}

function routeInRange(mentions: AirportMention[], start: number, end: number): AirportMention[] | null {
  const inRange = mentions.filter((a) => !a.used && a.index >= start && a.end <= end);
  if (inRange.length < 2) return null;
  // 1. Explicit pairs
  for (const a of inRange) {
    if (a.pair && a.role === 'from') {
      const b = inRange.find((x) => x.pair === a.pair && x.role === 'to');
      if (b) return [a, b];
    }
  }
  // 2. Labelled origin then destination
  const from = inRange.find((a) => a.role === 'from');
  if (from) {
    const to = inRange.find((a) => a.role === 'to' && a.code !== from.code && a.index > from.index) ||
      inRange.find((a) => a.role === 'to' && a.code !== from.code);
    if (to) return [from, to];
  }
  // 3. First two distinct codes in reading order
  const first = inRange[0];
  const second = inRange.find((a) => a.code !== first.code && a.index > first.index);
  return second ? [first, second] : null;
}

function markUsed(mentions: AirportMention[], picked: AirportMention[], start: number, end: number): void {
  const codes = new Set(picked.map((p) => p.code));
  for (const a of mentions) {
    if (a.index >= start && a.end <= end && codes.has(a.code)) a.used = true;
  }
  for (const p of picked) p.used = true;
}

// ------------------------------------------------------------------------------------------------
// PNR, seat, cabin
// ------------------------------------------------------------------------------------------------

interface PnrMention {
  pnr: string;
  index: number;
}

const PNR_LABEL =
  '(?:airline\\s+(?:pnr|booking\\s+ref(?:erence)?|reference|confirmation(?:\\s+(?:code|number|no\\.?))?|locator)' +
  '|gds\\s+pnr|e-?ticket\\s+pnr|pnr(?:\\s*(?:no\\.?|number|code|#))?' +
  '|booking\\s+(?:ref(?:erence)?|code|number|no\\.?|locator)(?:\\s*(?:no\\.?|number|code))?' +
  '|bkg\\s*ref|confirmation(?:\\s*(?:code|number|no\\.?|#))?|reservation(?:\\s*(?:code|number|no\\.?|#|ref(?:erence)?))?' +
  '|record\\s+locator|locator|reference(?:\\s*(?:no\\.?|number|code))?|ref\\.?(?:\\s*(?:no\\.?|number))?)';

export function findPnrMentions(text: string): PnrMention[] {
  const re = new RegExp(
    `\\b${PNR_LABEL}(?![A-Za-z])\\.?\\s*(?:\\(\\s*pnr\\s*\\))?\\s*(?:\\/\\s*pnr\\b)?\\s*(?::-|[:#=]|-|\\bis\\b)?[ \\t]*(\\n[ \\t]*)?([A-Za-z0-9]{5,8})(?![A-Za-z0-9])`,
    'gi'
  );
  const out: PnrMention[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const value = m[2];
    const valueIdx = m.index + m[0].length - value.length;
    if (!/^[A-Z0-9]+$/.test(value) || !isValidPnr(value) || PNR_EXTRA_STOPWORDS.has(value)) {
      re.lastIndex = valueIdx;
      continue;
    }
    if (m[1]) {
      // Value on the next line must be the whole line (a table cell), not the start of a sentence.
      const lineEnd = text.indexOf('\n', valueIdx);
      const line = text.slice(valueIdx, lineEnd === -1 ? text.length : lineEnd).trim();
      if (line !== value) {
        re.lastIndex = valueIdx;
        continue;
      }
    }
    out.push({ pnr: value, index: valueIdx });
  }
  return out;
}

function findSeat(text: string): string {
  const m = text.match(/\bseat(?:s|\s*(?:no\.?|number|#))?\s*[:#.\-]?\s*(\d{1,2}[A-Ka-k])\b/i);
  return m ? m[1].toUpperCase() : '';
}

export function findCabin(text: string): string {
  const norm = (s: string) => {
    const l = s.toLowerCase().replace(/\s+/g, ' ');
    if (l.includes('premium')) return 'Premium Economy';
    if (l.startsWith('business') || l === 'club' || l === 'upper') return 'Business';
    if (l.startsWith('first')) return 'First';
    return 'Economy';
  };
  const m =
    text.match(/\b(premium\s+economy|economy|business|first)\s+class\b/i) ||
    text.match(/\b(?:cabin|class|travel\s+class|class\s+of\s+travel|cabin\s+class)\s*[:\-]?\s*(premium\s+economy|economy|business|first)\b/i) ||
    text.match(/\b(premium\s+economy|economy)\b/i);
  return m ? norm(m[1]) : '';
}

// ------------------------------------------------------------------------------------------------
// Assembly
// ------------------------------------------------------------------------------------------------

function lineBounds(text: string, index: number): [number, number] {
  const s = text.lastIndexOf('\n', index - 1) + 1;
  const e = text.indexOf('\n', index);
  return [s, e === -1 ? text.length : e];
}

type Window = [number, number];

function windowsFor(mentions: FlightMention[], i: number, textLen: number): { after: Window; before: Window } {
  const prevEnd = i > 0 ? mentions[i - 1].end : 0;
  const nextStart = i + 1 < mentions.length ? mentions[i + 1].index : textLen;
  return { after: [mentions[i].end, nextStart], before: [prevEnd, mentions[i].index] };
}

const SUPERSEDED_LINE_RE = /\b(?:original|old|previous|earlier|initial)\b[^\n]*$/i;

export function extractDocLegs(rawText: string, ctx: TextExtractContext): DocLeg[] {
  const text = rawText;
  if (!text) return [];
  const airportMentions = findAirportMentions(text, ctx);
  let flights = findFlightMentions(text, ctx);
  if (flights.length === 0) return [];

  // Mentions without explicit context only count when a route sits on the same line.
  flights = flights.filter((f) => {
    if (!f.needsSameLineRoute) return true;
    const [ls, le] = lineBounds(text, f.index);
    return Boolean(routeInRange(airportMentions, ls, le));
  });
  if (flights.length === 0) return [];

  const dates = findDateMentions(text, ctx.refIso, ctx.hasSentDate);
  const usableDates = dates.filter((d) => !d.excluded);
  const times = findTimeMentions(text, dates).filter((t) => !t.excluded);
  const pnrs = findPnrMentions(text);
  const distinctFlightNos = new Set(flights.map((f) => f.flightNo));
  const singleFlight = distinctFlightNos.size === 1;

  const routes: Array<AirportMention[] | null> = flights.map(() => null);
  const routeWindows: Array<Window | null> = flights.map(() => null);

  // Pass 1: same line (after the flight number first, then before it)
  flights.forEach((f, i) => {
    const [ls, le] = lineBounds(text, f.index);
    const { after, before } = windowsFor(flights, i, text.length);
    const lineAfter: Window = [f.end, Math.min(le, after[1])];
    const lineBefore: Window = [Math.max(ls, before[0]), f.index];
    for (const w of [lineAfter, lineBefore]) {
      const r = routeInRange(airportMentions, w[0], w[1]);
      if (r) {
        routes[i] = r;
        routeWindows[i] = [ls, le];
        markUsed(airportMentions, r, w[0], w[1]);
        break;
      }
    }
  });

  // Pass 2: layout-scored windows for the rest
  const pending = flights.map((_, i) => i).filter((i) => !routes[i] && !flights[i].needsSameLineRoute);
  if (pending.length) {
    const score = (layout: 'after' | 'before') => {
      let found = 0;
      let dist = 0;
      for (const i of pending) {
        const w = windowsFor(flights, i, text.length)[layout];
        const r = routeInRange(airportMentions, w[0], w[1]);
        if (r) {
          found++;
          dist += Math.abs(r[0].index - flights[i].index);
        }
      }
      return { found, dist };
    };
    const a = score('after');
    const b = score('before');
    const layout = a.found > b.found || (a.found === b.found && a.dist <= b.dist) ? 'after' : 'before';
    for (const i of pending) {
      const w = windowsFor(flights, i, text.length)[layout];
      const r = routeInRange(airportMentions, w[0], w[1]);
      if (r) {
        routes[i] = r;
        routeWindows[i] = w;
        markUsed(airportMentions, r, w[0], w[1]);
      }
    }
  }
  // Pass 3: a document about a single flight number may use the whole document
  if (singleFlight) {
    flights.forEach((f, i) => {
      if (routes[i] || f.needsSameLineRoute) return;
      const r = routeInRange(airportMentions, 0, text.length);
      if (r) {
        routes[i] = r;
        routeWindows[i] = [0, text.length];
        markUsed(airportMentions, r, 0, text.length);
      }
    });
  }

  // Dates: same line, then layout windows, then a unique date in the document
  const pickDate = (w: Window, anchor: number): DateMention | null => {
    const inW = usableDates.filter((d) => d.index >= w[0] && d.end <= w[1]);
    if (!inW.length) return null;
    const preferred = inW.filter((d) => !d.superseded);
    const pool = preferred.length ? preferred : inW;
    return pool.slice().sort((x, y) => Math.abs(x.index - anchor) - Math.abs(y.index - anchor))[0];
  };
  const legDates: Array<DateMention | null> = flights.map((f) => {
    const [ls, le] = lineBounds(text, f.index);
    return pickDate([ls, le], f.index);
  });
  const datePending = flights.map((_, i) => i).filter((i) => !legDates[i]);
  if (datePending.length) {
    const count = (layout: 'after' | 'before') =>
      datePending.filter((i) => pickDate(windowsFor(flights, i, text.length)[layout], flights[i].index)).length;
    const layout = count('after') >= count('before') ? 'after' : 'before';
    for (const i of datePending) legDates[i] = pickDate(windowsFor(flights, i, text.length)[layout], flights[i].index);
    const distinct = new Map<string, DateMention>();
    for (const d of usableDates) if (!d.superseded) distinct.set(d.iso, d);
    if (distinct.size === 1) {
      const only = distinct.values().next().value as DateMention;
      for (const i of datePending) if (!legDates[i]) legDates[i] = only;
    } else if (singleFlight) {
      for (const i of datePending) if (!legDates[i]) legDates[i] = pickDate([0, text.length], flights[i].index);
    }
  }

  // PNRs: one distinct PNR applies to all; otherwise nearest on the line / preceding in the doc
  const distinctPnrs = Array.from(new Set(pnrs.map((p) => p.pnr)));
  const pnrFor = (i: number): string => {
    if (distinctPnrs.length === 0) return '';
    if (distinctPnrs.length === 1) return distinctPnrs[0];
    const f = flights[i];
    const [ls, le] = lineBounds(text, f.index);
    const onLine = pnrs.find((p) => p.index >= ls && p.index < le);
    if (onLine) return onLine.pnr;
    const { before } = windowsFor(flights, i, text.length);
    const inBefore = pnrs.filter((p) => p.index >= before[0] && p.index < before[1]).pop();
    if (inBefore) return inBefore.pnr;
    const preceding = pnrs.filter((p) => p.index < f.index).pop();
    return (preceding || pnrs[0]).pnr;
  };

  const timesFor = (i: number): [string, string] => {
    const f = flights[i];
    const [ls, le] = lineBounds(text, f.index);
    const { after } = windowsFor(flights, i, text.length);
    const pickPair = (list: TimeMention[]): [string, string] => {
      const dep = list.find((t) => t.role === 'dep') || list.find((t) => t.role !== 'arr');
      const arr = list.find((t) => t.role === 'arr' && t !== dep) || list.find((t) => t !== dep && t.index > (dep?.index ?? -1));
      return [dep?.hhmm || '', arr?.hhmm || ''];
    };
    const sameLine = times.filter((t) => t.index >= Math.max(ls, f.index - 200) && t.index < Math.min(le, after[1]));
    if (sameLine.length) return pickPair(sameLine);
    const w = routeWindows[i];
    if (w) {
      const inW = times.filter((t) => t.index >= w[0] && t.index < w[1]);
      if (inW.length) return pickPair(inW);
    }
    if (singleFlight) return pickPair(times);
    return ['', ''];
  };

  const legs: DocLeg[] = [];
  flights.forEach((f, i) => {
    const r = routes[i];
    const d = legDates[i];
    const [ls] = lineBounds(text, f.index);
    const [depTime, arrTime] = timesFor(i);
    const localWindow = routeWindows[i] || lineBounds(text, f.index);
    const localText = text.slice(localWindow[0], localWindow[1]);
    legs.push({
      airline: f.airline,
      flightNo: f.flightNo,
      from: r ? r[0].code : '',
      to: r ? r[1].code : '',
      date: d ? d.iso : '',
      dateYearInferred: Boolean(d?.yearInferred),
      dateAmbiguous: Boolean(d?.ambiguous),
      depTime,
      arrTime,
      pnr: pnrFor(i),
      seat: findSeat(localText) || (singleFlight ? findSeat(text) : ''),
      cabin: findCabin(localText) || (singleFlight ? findCabin(text) : ''),
      superseded: SUPERSEDED_LINE_RE.test(text.slice(ls, f.index)) || Boolean(d?.superseded),
      cancelled: sentenceAtIsCancellation(text, f.index)
    });
  });
  return legs;
}

/** Route plausibility and airline verification for a completed text leg. */
export function reviewTextLeg(
  leg: { airline: string; from: string; to: string },
  ctx: TextExtractContext
): { keep: boolean; reasons: ScanReviewReason[] } {
  const reasons: ScanReviewReason[] = [];
  const named = ctx.namedAirlines.has(leg.airline);
  if (!ctx.airports[leg.from] || !ctx.airports[leg.to]) return { keep: false, reasons };
  if (!isLegitAirline(leg.airline, ctx.airlines)) {
    if (!named) return { keep: false, reasons };
    reasons.push('airline_not_verified');
  } else if (!isLegitAirlineRoute(leg.airline, leg.from, leg.to, ctx.airports, ctx.airlines)) {
    if (!named) return { keep: false, reasons };
    reasons.push('unusual_route');
  }
  return { keep: true, reasons };
}

