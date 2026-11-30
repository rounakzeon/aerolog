// Email → flight extraction.
//
// Three independent sources are read from every message and merged (no tier short-circuits another):
//   1. structured  — Schema.org FlightReservation in JSON-LD *or* microdata (authoritative)
//   2. boarding_pass — IATA BCBP barcode strings in HTML attributes, text or PDFs (authoritative)
//   3. text        — segment-based reading of the email body, attachments and subject
// Authoritative sources are trusted as-is. Text legs need a flight number with context, a route, a
// travel date and a PNR; unusual-but-corroborated text legs are surfaced for review, never dropped
// silently and never auto-imported.

import type {
  Airline,
  Airport,
  FlightRecord,
  PassengerFilterConfig,
  ScanEvidence,
  ScanReviewReason,
  ScannedCandidate
} from '../types';
import { CURATED_AIRLINES } from '../data/airlines';
import { CURATED_AIRPORTS } from '../data/airports';
import { getTodayIso } from '../utils/flightMath';
import {
  applyPassengerFilterToCandidates,
  extractPassengerNames
} from '../utils/flightValidation';
import { decodeBcbpStrings } from './bcbp';
import { detectMessageCancellation, isPromotionalOnly } from './cancellation';
import { findNamedAirlines, prepareAirportIndex, resolvePlaceName } from './catalogIndex';
import { firstDateIn, inferDateForDayOfYear, isoToUtcMs, isValidCalendarDate } from './dateTime';
import {
  decodeHtmlEntities,
  extractJsonLdBlocks,
  extractMicrodataItems,
  looksLikeHtml,
  toPlainText
} from './htmlText';
import {
  extractDocLegs,
  findCabin,
  findPnrMentions,
  reviewTextLeg,
  type DocLeg,
  type TextExtractContext
} from './textFlights';

/** Bump whenever extraction changes so cached Gmail scan results are recomputed. */
export const EMAIL_PARSER_VERSION = 3;

export interface EmailMessageInput {
  subject?: string;
  /** Sender header, used to recognise the airline (e.g. "noreply@info.airastana.com"). */
  from?: string;
  /** Raw HTML bodies and HTML attachments (attributes intact). */
  htmlParts?: string[];
  /** text/plain bodies and text attachments (.txt, .ics). */
  textParts?: string[];
  /** Text extracted from PDF attachments. */
  pdfTexts?: string[];
  /** When the email was sent (ISO date/datetime, RFC 2822 date, or epoch ms). */
  sentAt?: string | number;
}

export interface ParseEmailOptions {
  sourceLabel?: string;
  existingFlights?: FlightRecord[];
  airports?: Record<string, Airport>;
  airlines?: Record<string, Airline>;
  todayIso?: string;
  passengerFilter?: PassengerFilterConfig;
}

/** A flight found in one message, before duplicate classification (safe to cache). */
export interface ExtractedLeg {
  airline: string;
  flightNo: string;
  from: string;
  to: string;
  date: string;
  depTime: string;
  arrTime: string;
  pnr: string;
  seat: string;
  cabin: string;
  isCancelled: boolean;
  passengers: string[];
  evidence: ScanEvidence;
  reviewReasons: ScanReviewReason[];
}

const EVIDENCE_RANK: Record<ScanEvidence, number> = { structured: 3, boarding_pass: 2, text: 1 };

// ------------------------------------------------------------------------------------------------
// Small helpers
// ------------------------------------------------------------------------------------------------

function normalizeSentAt(sentAt: string | number | undefined): string | null {
  if (sentAt === undefined || sentAt === null || sentAt === '') return null;
  if (typeof sentAt === 'number' || /^\d{10,}$/.test(String(sentAt))) {
    const d = new Date(Number(sentAt));
    return Number.isFinite(d.getTime()) ? getTodayIso(d) : null;
  }
  const s = String(sentAt).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const t = Date.parse(s);
  return Number.isFinite(t) ? getTodayIso(new Date(t)) : null;
}

function asArray<T>(v: T | T[] | undefined | null): T[] {
  if (v === undefined || v === null) return [];
  return Array.isArray(v) ? v : [v];
}

function firstString(v: unknown): string {
  for (const x of asArray(v as unknown[])) {
    if (typeof x === 'string' && x.trim()) return x.trim();
    if (typeof x === 'number') return String(x);
    if (x && typeof x === 'object') {
      const o = x as Record<string, unknown>;
      const inner = firstString(o['@value'] ?? o.name ?? o['@id']);
      if (inner) return inner;
    }
  }
  return '';
}

function isIsoDate(s: string): boolean {
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return Boolean(m && isValidCalendarDate(+m[1], +m[2], +m[3]));
}

function cleanTime(isoDateTime: string): string {
  const m = isoDateTime.match(/^\d{4}-\d{2}-\d{2}[T ](\d{2}):(\d{2})/);
  return m && +m[1] <= 23 && +m[2] <= 59 ? `${m[1]}:${m[2]}` : '';
}

function dedupeNames(names: string[]): string[] {
  const seen = new Set<string>();
  return names.filter((n) => {
    const k = n.toLowerCase().replace(/\s+/g, ' ').trim();
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

function findAirlineCodeByName(name: string, airlines: Record<string, Airline>, airports: Record<string, Airport>): string {
  if (!name) return '';
  const hits = Array.from(findNamedAirlines(name, '', airlines, airports));
  if (hits.length === 1) return hits[0];
  const exact = hits.filter((c) => airlines[c]?.name.toLowerCase() === name.toLowerCase());
  return exact.length === 1 ? exact[0] : '';
}

// ------------------------------------------------------------------------------------------------
// 1. Structured data (JSON-LD + microdata)
// ------------------------------------------------------------------------------------------------

function collectReservations(node: unknown, out: Record<string, unknown>[], depth = 0): void {
  if (!node || depth > 8) return;
  if (Array.isArray(node)) {
    node.forEach((n) => collectReservations(n, out, depth + 1));
    return;
  }
  if (typeof node !== 'object') return;
  const obj = node as Record<string, unknown>;
  const types = asArray(obj['@type'] as string | string[]).map(String);
  if (types.some((t) => /FlightReservation$/i.test(t))) {
    out.push(obj);
    return;
  }
  for (const key of ['@graph', 'itemListElement', 'item', 'subReservation', 'reservation', 'mainEntity']) {
    if (obj[key]) collectReservations(obj[key], out, depth + 1);
  }
}

function personNames(v: unknown): string[] {
  const names: string[] = [];
  for (const p of asArray(v as unknown[])) {
    if (typeof p === 'string') {
      if (p.trim()) names.push(p.trim());
    } else if (p && typeof p === 'object') {
      const o = p as Record<string, unknown>;
      const full = firstString(o.name);
      const joined = `${firstString(o.givenName)} ${firstString(o.familyName)}`.trim();
      if (full) names.push(full);
      else if (joined) names.push(joined);
    }
  }
  return names;
}

function structuredLegs(htmlParts: string[], ctx: TextExtractContext): ExtractedLeg[] {
  const reservations: Record<string, unknown>[] = [];
  for (const html of htmlParts) {
    for (const block of extractJsonLdBlocks(html)) {
      try {
        collectReservations(JSON.parse(block.trim().replace(/^<!--|-->$/g, '')), reservations);
      } catch {
        // malformed JSON-LD block: other sources still apply
      }
    }
    collectReservations(extractMicrodataItems(html), reservations);
  }

  const legs: ExtractedLeg[] = [];
  for (const res of reservations) {
    const pnr = firstString(res.reservationNumber ?? res.reservationId ?? res.confirmationNumber).toUpperCase();
    const cancelled = /cancel/i.test(firstString(res.reservationStatus));
    const passengers = dedupeNames(personNames(res.underName ?? res.passenger ?? res.passengers ?? res.traveler));
    const reservedTicket = (asArray(res.reservedTicket as unknown[])[0] || {}) as Record<string, unknown>;
    const ticketedSeat = (reservedTicket.ticketedSeat || {}) as Record<string, unknown>;
    const resSeat = firstString(res.airplaneSeat ?? ticketedSeat.seatNumber).toUpperCase();
    const resCabin = findCabin(`${firstString(res.airplaneSeatClass ?? ticketedSeat.seatingType)} class`);

    for (const flRaw of asArray(res.reservationFor as unknown[])) {
      if (!flRaw || typeof flRaw !== 'object') continue;
      const fl = flRaw as Record<string, unknown>;
      const airlineObj = (asArray((fl.airline ?? fl.provider) as unknown[])[0] || {}) as Record<string, unknown>;
      const fNumRaw = firstString(fl.flightNumber).toUpperCase().replace(/\s+/g, ' ');
      let carrier = (typeof airlineObj === 'string' ? '' : firstString(airlineObj.iataCode)).toUpperCase().trim();
      const prefix = fNumRaw.match(/^([A-Z0-9]{2})\s*-?\s*\d/);
      if (!carrier && prefix && /[A-Z]/.test(prefix[1])) carrier = prefix[1];
      if (!carrier) {
        const name = typeof airlineObj === 'string' ? airlineObj : firstString(airlineObj.name);
        carrier = findAirlineCodeByName(name, ctx.airlines, ctx.airports);
      }
      const numM = fNumRaw.match(/(\d{1,4})\s*[A-Z]?$/) || fNumRaw.match(/(\d{1,4})/);
      if (!/^[A-Z0-9]{2}$/.test(carrier) || !/[A-Z]/.test(carrier) || !numM) continue;

      const airportCode = (v: unknown): string => {
        const ap = (asArray(v as unknown[])[0] || {}) as Record<string, unknown>;
        const code = firstString(ap.iataCode).toUpperCase();
        if (/^[A-Z]{3}$/.test(code)) return code;
        const name = firstString(ap.name) || firstString((ap.address as Record<string, unknown> | undefined)?.addressLocality);
        return name ? resolvePlaceName(name, ctx.airports) || '' : '';
      };
      const from = airportCode(fl.departureAirport);
      const to = airportCode(fl.arrivalAirport);
      if (!from || !to || from === to) continue;

      const depRaw = firstString(fl.departureTime ?? fl.departureDate ?? fl.startDate);
      const arrRaw = firstString(fl.arrivalTime ?? fl.arrivalDate ?? fl.endDate);
      const date = depRaw.slice(0, 10);
      if (!isIsoDate(date)) continue;

      const reviewReasons: ScanReviewReason[] = [];
      if (!ctx.airports[from] || !ctx.airports[to]) reviewReasons.push('airport_not_in_catalog');

      legs.push({
        airline: carrier,
        flightNo: `${carrier} ${parseInt(numM[1], 10)}`,
        from,
        to,
        date,
        depTime: cleanTime(depRaw),
        arrTime: cleanTime(arrRaw),
        pnr: /^[A-Z0-9]{5,8}$/.test(pnr) ? pnr : '',
        seat: /^\d{1,3}[A-Z]$/.test(resSeat) ? resSeat : '',
        cabin: resCabin,
        isCancelled: cancelled,
        passengers,
        evidence: 'structured',
        reviewReasons
      });
    }
  }
  return legs;
}

// ------------------------------------------------------------------------------------------------
// 2. Boarding-pass barcodes
// ------------------------------------------------------------------------------------------------

function boardingPassLegs(rawSources: string[], ctx: TextExtractContext): ExtractedLeg[] {
  const legs: ExtractedLeg[] = [];
  for (const src of rawSources) {
    for (const b of decodeBcbpStrings(src, ctx.refIso)) {
      if (!b.date || !/^[A-Z0-9]{2}$/.test(b.carrier) || !/[A-Z]/.test(b.carrier)) continue;
      const reviewReasons: ScanReviewReason[] = [];
      if (!ctx.airports[b.from] || !ctx.airports[b.to]) reviewReasons.push('airport_not_in_catalog');
      if (!ctx.hasSentDate) reviewReasons.push('year_inferred');
      const compartmentCabin: Record<string, string> = { F: 'First', A: 'First', P: 'First', J: 'Business', C: 'Business', D: 'Business', I: 'Business', Z: 'Business', W: 'Premium Economy' };
      legs.push({
        airline: b.carrier,
        flightNo: `${b.carrier} ${b.flightNumber}`,
        from: b.from,
        to: b.to,
        date: b.date,
        depTime: '',
        arrTime: '',
        pnr: b.pnr,
        seat: /^\d{1,3}[A-Z]$/.test(b.seat) ? b.seat : '',
        cabin: compartmentCabin[b.compartment] || '',
        isCancelled: false,
        passengers: extractPassengerNames(`Passenger: ${b.passenger}`),
        evidence: 'boarding_pass',
        reviewReasons
      });
    }
  }
  return legs;
}

// ------------------------------------------------------------------------------------------------
// 3. Text
// ------------------------------------------------------------------------------------------------

function sameOrEmpty(a: string, b: string): boolean {
  return !a || !b || a === b;
}

function textLegs(docs: string[], ctx: TextExtractContext, messagePnrs: string[]): ExtractedLeg[] {
  const docLegs: DocLeg[] = [];
  for (const d of docs) docLegs.push(...extractDocLegs(d, ctx));

  const byFlight = new Map<string, DocLeg[]>();
  for (const l of docLegs) {
    const list = byFlight.get(l.flightNo) || [];
    list.push(l);
    byFlight.set(l.flightNo, list);
  }

  const out: ExtractedLeg[] = [];
  for (const [, group] of byFlight) {
    let complete = group.filter((l) => l.from && l.to && l.date);
    if (complete.length === 0) {
      // Combine a route seen in one place with a date seen in another (e.g. subject + PDF)
      const routes = new Set(group.filter((l) => l.from && l.to).map((l) => `${l.from}-${l.to}`));
      const dates = new Set(group.filter((l) => l.date && !l.superseded).map((l) => l.date));
      if (routes.size === 1 && dates.size === 1) {
        const withRoute = group.find((l) => l.from && l.to)!;
        const withDate = group.find((l) => l.date === Array.from(dates)[0])!;
        complete = [{ ...withRoute, date: withDate.date, dateYearInferred: withDate.dateYearInferred, dateAmbiguous: withDate.dateAmbiguous }];
      }
    }
    if (complete.some((l) => !l.superseded)) complete = complete.filter((l) => !l.superseded);

    const seen = new Set<string>();
    for (const leg of complete) {
      const key = `${leg.from}|${leg.to}|${leg.date}`;
      if (seen.has(key)) continue;
      seen.add(key);
      // Fill missing details from other mentions of the same flight that agree with this leg
      const compatible = group.filter(
        (o) => sameOrEmpty(o.from, leg.from) && sameOrEmpty(o.to, leg.to) && sameOrEmpty(o.date, leg.date)
      );
      const pick = (f: (l: DocLeg) => string) => f(leg) || compatible.map(f).find(Boolean) || '';
      const review = reviewTextLeg(leg, ctx);
      if (!review.keep) continue;
      const reasons = [...review.reasons];
      if (leg.dateYearInferred && !ctx.hasSentDate) reasons.push('year_inferred');
      if (leg.dateAmbiguous) reasons.push('ambiguous_date');
      out.push({
        airline: leg.airline,
        flightNo: leg.flightNo,
        from: leg.from,
        to: leg.to,
        date: leg.date,
        depTime: pick((l) => l.depTime),
        arrTime: pick((l) => l.arrTime),
        pnr: pick((l) => l.pnr) || messagePnrs[0] || '',
        seat: pick((l) => l.seat),
        cabin: pick((l) => l.cabin),
        isCancelled: leg.cancelled,
        passengers: [],
        evidence: 'text',
        reviewReasons: reasons
      });
    }
  }
  return out;
}

// ------------------------------------------------------------------------------------------------
// Merge & public API
// ------------------------------------------------------------------------------------------------

/**
 * Merges legs describing the same flight (same number, date and route), keeping the strongest
 * evidence and filling gaps from the others. Text legs that contradict authoritative data for the
 * same flight number are discarded as mis-reads. Used within a message and across messages.
 */
export function mergeExtractedLegs(legs: ExtractedLeg[]): ExtractedLeg[] {
  return mergeLegs(legs);
}

function mergeLegs(legs: ExtractedLeg[]): ExtractedLeg[] {
  const sorted = legs.slice().sort((a, b) => EVIDENCE_RANK[b.evidence] - EVIDENCE_RANK[a.evidence]);
  const out: ExtractedLeg[] = [];
  for (const leg of sorted) {
    const same = out.find((o) => o.flightNo === leg.flightNo && o.date === leg.date && o.from === leg.from && o.to === leg.to);
    if (same) {
      same.depTime ||= leg.depTime;
      same.arrTime ||= leg.arrTime;
      same.pnr ||= leg.pnr;
      same.seat ||= leg.seat;
      same.cabin ||= leg.cabin;
      same.isCancelled = same.isCancelled || leg.isCancelled;
      same.passengers = dedupeNames([...same.passengers, ...leg.passengers]);
      if (EVIDENCE_RANK[leg.evidence] === EVIDENCE_RANK[same.evidence]) {
        same.reviewReasons = same.reviewReasons.filter((r) => leg.reviewReasons.includes(r));
      }
      continue;
    }
    if (leg.evidence === 'text') {
      // Text that contradicts authoritative data for the same flight is a mis-read, not a new flight
      const contradicted = out.some(
        (o) =>
          o.evidence !== 'text' &&
          o.flightNo === leg.flightNo &&
          ((o.date === leg.date && (o.from !== leg.from || o.to !== leg.to)) ||
            (o.from === leg.from && o.to === leg.to && Math.abs(isoToUtcMs(o.date) - isoToUtcMs(leg.date)) <= 2 * 86400000))
      );
      if (contradicted) continue;
    }
    out.push({ ...leg, passengers: [...leg.passengers], reviewReasons: [...leg.reviewReasons] });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || (a.depTime || '99').localeCompare(b.depTime || '99'));
}

/** Extracts every flight leg from one email (pure; safe to cache per message). */
export function extractFlightLegs(input: EmailMessageInput, options: ParseEmailOptions = {}): ExtractedLeg[] {
  const airports = options.airports && Object.keys(options.airports).length ? options.airports : CURATED_AIRPORTS;
  const airlines = options.airlines && Object.keys(options.airlines).length ? options.airlines : CURATED_AIRLINES;
  const todayIso = options.todayIso || getTodayIso();
  const sentIso = normalizeSentAt(input.sentAt);
  prepareAirportIndex(airports);

  const subject = (input.subject || '').trim();
  const htmlParts = (input.htmlParts || []).filter(Boolean);
  const textParts = (input.textParts || []).filter(Boolean);
  const pdfTexts = (input.pdfTexts || []).filter(Boolean);

  const docs = [
    ...(subject ? [toPlainText(subject)] : []),
    ...htmlParts.map((h) => toPlainText(h)),
    ...textParts.map((t) => toPlainText(t)),
    ...pdfTexts.map((p) => toPlainText(p))
  ].filter(Boolean);
  const allText = docs.join('\n');

  const ctx: TextExtractContext = {
    airports,
    airlines,
    refIso: sentIso || todayIso,
    hasSentDate: Boolean(sentIso),
    namedAirlines: findNamedAirlines(allText, input.from || '', airlines, airports)
  };

  const messagePnrs = Array.from(new Set(docs.flatMap((d) => findPnrMentions(d).map((p) => p.pnr))));
  const structured = structuredLegs(htmlParts, ctx);
  const boarding = boardingPassLegs(
    [subject, ...htmlParts.map((h) => decodeHtmlEntities(h)), ...textParts, ...pdfTexts],
    ctx
  );
  // Marketing emails that merely mention flights never yield text-derived flights
  const text = isPromotionalOnly(allText) ? [] : textLegs(docs, ctx, messagePnrs);

  const merged = mergeLegs([...structured, ...boarding, ...text]).filter((l) => l.evidence !== 'text' || Boolean(l.pnr));
  if (merged.length === 0) return [];

  const cancelled = detectMessageCancellation(subject, docs);
  const textPassengers = extractPassengerNames(allText);
  return merged.map((l) => ({
    ...l,
    isCancelled: l.isCancelled || cancelled,
    passengers: dedupeNames([...l.passengers, ...(l.passengers.length ? [] : textPassengers)])
  }));
}

/** Turns extracted legs into reviewable candidates against the current flight log. */
export function finalizeCandidates(legs: ExtractedLeg[], options: ParseEmailOptions = {}): ScannedCandidate[] {
  const todayIso = options.todayIso || getTodayIso();
  const sourceLabel = options.sourceLabel || 'Email';
  const existing = options.existingFlights || [];
  const evidenceLabel: Record<ScanEvidence, string> = {
    structured: ' (airline data)',
    boarding_pass: ' (boarding pass)',
    text: ''
  };
  const candidates = legs.map((l, idx) =>
    classifyDuplicateOrScheduleChange(
      {
        cid: `scan_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 7)}`,
        source: `${sourceLabel}${evidenceLabel[l.evidence]}`,
        airline: l.airline,
        flightNo: l.flightNo,
        from: l.from,
        to: l.to,
        routeMissing: false,
        date: l.date,
        depTime: l.depTime,
        arrTime: l.arrTime,
        pnr: l.pnr,
        seat: l.seat,
        cabin: l.cabin || 'Economy',
        status: l.date > todayIso ? 'upcoming' : 'past',
        isCancelled: l.isCancelled,
        passengers: l.passengers,
        evidence: l.evidence,
        reviewReasons: l.reviewReasons.length ? l.reviewReasons : undefined
      },
      existing
    )
  );
  return applyPassengerFilterToCandidates(candidates, options.passengerFilter);
}

/** Parses one email message (all parts) into flight candidates. */
export function parseEmailMessage(input: EmailMessageInput, options: ParseEmailOptions = {}): ScannedCandidate[] {
  return finalizeCandidates(extractFlightLegs(input, options), options);
}

// ------------------------------------------------------------------------------------------------
// Duplicate / schedule-change classification
// ------------------------------------------------------------------------------------------------

export function classifyDuplicateOrScheduleChange(
  cand: Omit<ScannedCandidate, 'isDuplicate' | 'selected'>,
  existingFlights: FlightRecord[]
): ScannedCandidate {
  const needsReview = Boolean(cand.reviewReasons && cand.reviewReasons.length);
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
        selected: !cand.isCancelled && !needsReview
      };
    }
    return { ...cand, isDuplicate: true, selected: false };
  }

  if (cand.pnr) {
    const pnrMatch = existingFlights.find(
      (ex) =>
        ex.pnr &&
        ex.pnr.toUpperCase() === cand.pnr.toUpperCase() &&
        ex.from === cand.from &&
        ex.to === cand.to &&
        ex.airline === cand.airline &&
        // Same flight moved in time — not a different flight on the same route weeks apart
        (ex.flightNo.replace(/\s+/g, '').toUpperCase() === normFn ||
          Math.abs(isoToUtcMs(ex.date) - isoToUtcMs(cand.date)) <= 3 * 86400000)
    );
    if (pnrMatch && (pnrMatch.date !== cand.date || (cand.depTime && pnrMatch.depTime !== cand.depTime))) {
      return {
        ...cand,
        updateExistingId: pnrMatch.id,
        isScheduleUpdate: true,
        isDuplicate: false,
        selected: !cand.isCancelled && !needsReview
      };
    }
  }

  return { ...cand, isDuplicate: false, selected: !cand.isCancelled && !needsReview };
}

// ------------------------------------------------------------------------------------------------
// Backwards-compatible entry points
// ------------------------------------------------------------------------------------------------

/** Parses pasted / raw email content (HTML or text). `sentAt` improves year inference. */
export function parseEmailText(
  rawText: string,
  sourceLabel = 'Pasted Email',
  existingFlights: FlightRecord[] = [],
  airports: Record<string, Airport> = CURATED_AIRPORTS,
  airlines: Record<string, Airline> = CURATED_AIRLINES,
  todayIso = getTodayIso(),
  passengerFilter?: PassengerFilterConfig,
  sentAt?: string | number
): ScannedCandidate[] {
  if (!rawText) return [];
  const subjectMatch = rawText.match(/^\s*Subject:\s*(.+)$/im);
  const isHtml = looksLikeHtml(rawText);
  return parseEmailMessage(
    {
      subject: subjectMatch ? subjectMatch[1] : undefined,
      htmlParts: isHtml ? [rawText] : [],
      textParts: isHtml ? [] : [rawText],
      sentAt
    },
    { sourceLabel, existingFlights, airports, airlines, todayIso, passengerFilter }
  );
}

export function parseJsonLdFlights(
  rawHtml: string,
  sourceLabel: string,
  existingFlights: FlightRecord[] = [],
  todayIso = getTodayIso(),
  airports: Record<string, Airport> = CURATED_AIRPORTS,
  airlines: Record<string, Airline> = CURATED_AIRLINES
): ScannedCandidate[] {
  const ctx: TextExtractContext = {
    airports,
    airlines,
    refIso: todayIso,
    hasSentDate: false,
    namedAirlines: new Set()
  };
  const legs = mergeLegs(structuredLegs([rawHtml], ctx)).map((l) => ({
    ...l,
    passengers: l.passengers.length ? l.passengers : extractPassengerNames(toPlainText(rawHtml))
  }));
  return finalizeCandidates(legs, { sourceLabel, existingFlights, todayIso, airports, airlines });
}

export function parseIataBcbpString(
  rawText: string,
  sourceLabel: string,
  existingFlights: FlightRecord[] = [],
  todayIso = getTodayIso(),
  airports: Record<string, Airport> = CURATED_AIRPORTS,
  airlines: Record<string, Airline> = CURATED_AIRLINES
): ScannedCandidate[] {
  const ctx: TextExtractContext = { airports, airlines, refIso: todayIso, hasSentDate: true, namedAirlines: new Set() };
  return finalizeCandidates(mergeLegs(boardingPassLegs([rawText], ctx)), { sourceLabel, existingFlights, todayIso, airports, airlines });
}

export function inferNearestYearForJulianDay(julianDay: number, refDateIso = getTodayIso()): number {
  const iso = inferDateForDayOfYear(julianDay, refDateIso);
  return iso ? parseInt(iso.slice(0, 4), 10) : parseInt(refDateIso.slice(0, 4), 10);
}

export function extractOptionalDateFromText(text: string, refIso = getTodayIso()): string | null {
  return text ? firstDateIn(toPlainText(text), refIso) : null;
}

export function extractDateFromText(text: string, todayIso = getTodayIso()): string {
  return extractOptionalDateFromText(text, todayIso) || todayIso;
}

export function safeHtmlToPlainText(raw: string): string {
  return toPlainText(raw);
}
