import type { Airport, FlightRecord, ScannedCandidate, ScanReviewReason } from '../types';
import { classifyDuplicateOrScheduleChange } from '../parsers/emailParser';
import { searchAirports } from '../data/catalogSync';

/**
 * Manual airport-code fixes for detected (not yet imported) flights: one flight inline, many at once
 * ("set route on selected", "swap direction", "replace a code everywhere"), and remembering a fix the
 * user imported so the next scan of the same email applies it instead of offering the wrong route again.
 */

export type AirportEdit =
  | { kind: 'set'; from?: string; to?: string }
  | { kind: 'swap' }
  | { kind: 'replace'; find: string; replaceWith: string };

export interface AirportEditContext {
  airports: Record<string, Airport>;
  existingFlights: FlightRecord[];
}

export interface AirportEditOutcome {
  candidates: ScannedCandidate[];
  /** Flights whose route changed */
  changed: number;
  /** Flights left unchanged because origin and destination would have been the same airport */
  sameAirport: number;
  /** Changed flights that turned out to be already in the log */
  nowDuplicate: number;
  /** Codes the user typed that are not in the airport catalog (accepted, flagged for review) */
  unknownCodes: string[];
}

/** Airport corrections the user imported, keyed by flight + date + the route the email gave. */
export type AirportCorrections = Record<string, { from: string; to: string }>;

const IATA_RE = /^[A-Z]{3}$/;

/**
 * Turns what the user typed into an IATA code: "ala", "ALA — Almaty Intl (KZ)" (autocomplete value)
 * or a city/airport name ("Almaty"). A typed 3-letter code is accepted even when it is not in the
 * catalog. Returns '' when nothing usable was typed.
 */
export function resolveAirportInput(raw: string, airports: Record<string, Airport>): string {
  const s = String(raw || '').trim().toUpperCase();
  if (!s) return '';
  if (IATA_RE.test(s)) return s;
  const lead = s.match(/^([A-Z]{3})\s*(?:—|–|-|\(|,)/);
  if (lead) return lead[1];
  const best = searchAirports(raw.trim(), airports, 1)[0];
  return best ? best.code : '';
}

function nextRoute(c: ScannedCandidate, edit: AirportEdit): { from: string; to: string } {
  if (edit.kind === 'swap') return { from: c.to, to: c.from };
  if (edit.kind === 'replace') {
    return {
      from: c.from === edit.find ? edit.replaceWith : c.from,
      to: c.to === edit.find ? edit.replaceWith : c.to
    };
  }
  return { from: edit.from || c.from, to: edit.to || c.to };
}

/**
 * How the import tick is set after a route change: 'select' ticks it (the user just fixed this one
 * flight by hand), 'keep' leaves the user's choice alone (bulk edits), 'auto' uses the scanner's
 * default (fixes re-applied from an earlier import). A flight that is already logged is always unticked.
 */
type SelectionMode = 'select' | 'keep' | 'auto';

/** Re-checks a candidate after its route changed: review flags, duplicates, schedule updates, selection. */
function withRoute(
  c: ScannedCandidate,
  route: { from: string; to: string },
  ctx: AirportEditContext,
  selection: SelectionMode
): ScannedCandidate {
  const original = c.originalRoute || { from: c.from, to: c.to };
  const backToOriginal = original.from === route.from && original.to === route.to;
  // The user chose the route, so "unusual route" no longer applies; catalog membership is re-checked.
  const reasons: ScanReviewReason[] = (c.reviewReasons || []).filter(
    (r) => r !== 'unusual_route' && r !== 'airport_not_in_catalog'
  );
  if (!ctx.airports[route.from] || !ctx.airports[route.to]) reasons.push('airport_not_in_catalog');

  const { isDuplicate: _d, selected: _s, updateExistingId: _u, isScheduleUpdate: _i, ...rest } = c;
  const reclassified = classifyDuplicateOrScheduleChange(
    {
      ...rest,
      from: route.from,
      to: route.to,
      routeMissing: false,
      reviewReasons: reasons.length ? reasons : undefined,
      originalRoute: backToOriginal ? undefined : original
    },
    ctx.existingFlights
  );
  if (reclassified.isDuplicate || selection === 'auto') return reclassified;
  if (selection === 'keep' || c.isCancelled) return { ...reclassified, selected: c.selected };
  return { ...reclassified, selected: true };
}

/**
 * Applies `edit` to the candidates whose cid is in `targetCids` (all candidates when null).
 * Codes in `edit` must already be resolved IATA codes (see resolveAirportInput). With `selectEdited`
 * the changed flights are ticked for import (single inline fix); otherwise the user's ticks are kept.
 */
export function applyAirportEdit(
  candidates: ScannedCandidate[],
  targetCids: ReadonlySet<string> | null,
  edit: AirportEdit,
  ctx: AirportEditContext,
  options: { selectEdited?: boolean } = {}
): AirportEditOutcome {
  const typed =
    edit.kind === 'set' ? [edit.from, edit.to] : edit.kind === 'replace' ? [edit.replaceWith] : [];
  for (const code of typed) {
    if (code !== undefined && code !== '' && !IATA_RE.test(code)) {
      throw new Error(`Invalid airport code: ${code}`);
    }
  }
  const unknownCodes = Array.from(new Set(typed.filter((c): c is string => Boolean(c) && !ctx.airports[c!])));

  let changed = 0;
  let sameAirport = 0;
  let nowDuplicate = 0;
  const out = candidates.map((c) => {
    if (targetCids && !targetCids.has(c.cid)) return c;
    const route = nextRoute(c, edit);
    if (route.from === c.from && route.to === c.to) return c;
    if (route.from === route.to) {
      sameAirport++;
      return c;
    }
    const updated = withRoute(c, route, ctx, options.selectEdited ? 'select' : 'keep');
    changed++;
    if (updated.isDuplicate && !c.isDuplicate) nowDuplicate++;
    return updated;
  });
  return { candidates: out, changed, sameAirport, nowDuplicate, unknownCodes };
}

export function airportCorrectionKey(flightNo: string, date: string, from: string, to: string): string {
  return `${flightNo.replace(/\s+/g, '').toUpperCase()}|${date}|${from}|${to}`;
}

/** Records the route fixes of the flights the user just imported. Returns a new map. */
export function rememberAirportCorrections(
  store: AirportCorrections,
  imported: ScannedCandidate[]
): AirportCorrections {
  const next: AirportCorrections = { ...store };
  for (const c of imported) {
    if (!c.originalRoute) continue;
    next[airportCorrectionKey(c.flightNo, c.date, c.originalRoute.from, c.originalRoute.to)] = { from: c.from, to: c.to };
  }
  return next;
}

/** Re-applies fixes the user imported before, so a re-scan matches the corrected flight in the log. */
export function applySavedAirportCorrections(
  candidates: ScannedCandidate[],
  store: AirportCorrections,
  ctx: AirportEditContext
): ScannedCandidate[] {
  if (!store || Object.keys(store).length === 0) return candidates;
  return candidates.map((c) => {
    const fix = store[airportCorrectionKey(c.flightNo, c.date, c.from, c.to)];
    if (!fix || !IATA_RE.test(fix.from) || !IATA_RE.test(fix.to) || fix.from === fix.to) return c;
    if (fix.from === c.from && fix.to === c.to) return c;
    return withRoute(c, fix, ctx, 'auto');
  });
}
