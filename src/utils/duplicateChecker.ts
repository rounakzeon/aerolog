import type {
  AmbiguousDuplicateGroup,
  AutoDedupResult,
  DuplicateReason,
  FlightRecord
} from '../types';
import { formatDateShort } from './flightMath';

export function normalizeFlightNo(flightNo: string): string {
  return String(flightNo || '').replace(/\s+/g, '').toUpperCase();
}

export function isGenericFlightNo(flightNo: string, airline = ''): boolean {
  const norm = normalizeFlightNo(flightNo);
  const al = String(airline || '').trim().toUpperCase();
  return !norm || norm === 'FLIGHT' || (al.length > 0 && norm === `${al}FLIGHT`);
}

export function makePairKey(idA: string, idB: string): string {
  return idA <= idB ? `${idA}::${idB}` : `${idB}::${idA}`;
}

export function flightCompletenessScore(f: FlightRecord): number {
  let score = 0;
  if (f.pnr && f.pnr.trim()) score += 3;
  if (f.seat && f.seat.trim()) score += 2;
  if (f.depTime && f.depTime.trim()) score += 2;
  if (f.arrTime && f.arrTime.trim()) score += 2;
  if (f.aircraft && f.aircraft.trim()) score += 2;
  if (f.operatingAirline && f.operatingAirline.trim()) score += 2;
  if (f.cabin && f.cabin.trim() && f.cabin !== 'Economy') score += 1;
  if (!isGenericFlightNo(f.flightNo, f.airline)) score += 1;
  if (f.status && f.status !== 'auto') score += 1;
  return score;
}

function isoDayDiff(dateA: string, dateB: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateA) || !/^\d{4}-\d{2}-\d{2}$/.test(dateB)) return Infinity;
  const tA = Date.parse(`${dateA}T00:00:00Z`);
  const tB = Date.parse(`${dateB}T00:00:00Z`);
  if (!Number.isFinite(tA) || !Number.isFinite(tB)) return Infinity;
  return Math.round(Math.abs(tA - tB) / 86400000);
}

function timeMinutes(hhmm: string): number | null {
  const m = String(hhmm || '').match(/^(\d{2}):(\d{2})$/);
  if (!m) return null;
  return parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
}

export function areExactDuplicates(a: FlightRecord, b: FlightRecord): boolean {
  if (a.date !== b.date || a.from !== b.from || a.to !== b.to) return false;

  const fnA = normalizeFlightNo(a.flightNo);
  const fnB = normalizeFlightNo(b.flightNo);
  const genA = isGenericFlightNo(a.flightNo, a.airline);
  const genB = isGenericFlightNo(b.flightNo, b.airline);

  if (!genA && !genB) {
    if (fnA !== fnB) return false;
  } else if (genA && genB) {
    if (a.airline !== b.airline) return false;
    if (!a.depTime || !b.depTime || a.depTime !== b.depTime) return false;
  } else {
    // One has a real flight number and one is generic -> ambiguous, not exact
    return false;
  }

  if (a.depTime && b.depTime && a.depTime !== b.depTime) return false;
  if (a.arrTime && b.arrTime && a.arrTime !== b.arrTime) return false;

  const pnrA = (a.pnr || '').trim().toUpperCase();
  const pnrB = (b.pnr || '').trim().toUpperCase();
  if (pnrA && pnrB && pnrA !== pnrB) return false;

  const seatA = (a.seat || '').trim().toUpperCase();
  const seatB = (b.seat || '').trim().toUpperCase();
  if (seatA && seatB && seatA !== seatB) return false;

  const opA = (a.operatingAirline || '').trim().toUpperCase();
  const opB = (b.operatingAirline || '').trim().toUpperCase();
  if (opA && opB && opA !== opB) return false;

  return true;
}

export function mergeFlightPair(kept: FlightRecord, dup: FlightRecord): FlightRecord {
  const keptCabin = kept.cabin || 'Economy';
  const dupCabin = dup.cabin || 'Economy';
  const mergedCabin =
    keptCabin !== 'Economy' ? keptCabin : dupCabin !== 'Economy' ? dupCabin : keptCabin;

  return {
    ...kept,
    flightNo: !isGenericFlightNo(kept.flightNo, kept.airline) ? kept.flightNo : dup.flightNo,
    depTime: kept.depTime || dup.depTime,
    arrTime: kept.arrTime || dup.arrTime,
    pnr: kept.pnr || dup.pnr,
    seat: kept.seat || dup.seat,
    aircraft: kept.aircraft || dup.aircraft,
    operatingAirline: kept.operatingAirline || dup.operatingAirline,
    cabin: mergedCabin,
    status: kept.status !== 'auto' ? kept.status : dup.status
  };
}

export function autoRemoveExactDuplicates(flights: FlightRecord[]): AutoDedupResult {
  const result: FlightRecord[] = [];
  const mergedPairs: AutoDedupResult['mergedPairs'] = [];

  for (const candidate of flights) {
    const matchIdx = result.findIndex((existing) => areExactDuplicates(existing, candidate));
    if (matchIdx === -1) {
      result.push({ ...candidate });
      continue;
    }

    const existing = result[matchIdx];
    const existingScore = flightCompletenessScore(existing);
    const candidateScore = flightCompletenessScore(candidate);

    // Preserve the record with more detail (keeping existing ID on tie)
    const keepExisting = existingScore >= candidateScore;
    const primary = keepExisting ? existing : candidate;
    const secondary = keepExisting ? candidate : existing;

    result[matchIdx] = mergeFlightPair(primary, secondary);
    mergedPairs.push({
      keptId: result[matchIdx].id,
      removedId: secondary.id,
      flightNo: result[matchIdx].flightNo,
      date: result[matchIdx].date
    });
  }

  return {
    flights: result,
    removedCount: mergedPairs.length,
    mergedPairs
  };
}

interface PairConflict {
  idxA: number;
  idxB: number;
  reason: DuplicateReason;
  explanation: string;
}

const REASON_PRIORITY: Record<DuplicateReason, number> = {
  exact_conflict_meta: 4,
  same_pnr_route: 3,
  adjacent_date_flight: 2,
  same_route_date: 1
};

const REASON_LABELS: Record<DuplicateReason, string> = {
  exact_conflict_meta: 'Same Flight & Date · Conflicting Details',
  same_pnr_route: 'Same PNR & Route · Different Dates',
  adjacent_date_flight: 'Same Flight on Consecutive Days',
  same_route_date: 'Same Route & Date · Different Flights'
};

function describeMetaConflict(a: FlightRecord, b: FlightRecord): string {
  const diffs: string[] = [];
  if (a.depTime && b.depTime && a.depTime !== b.depTime) {
    diffs.push(`departure time (${a.depTime} vs ${b.depTime})`);
  } else if (a.arrTime && b.arrTime && a.arrTime !== b.arrTime) {
    diffs.push(`arrival time (${a.arrTime} vs ${b.arrTime})`);
  }
  const pnrA = (a.pnr || '').trim().toUpperCase();
  const pnrB = (b.pnr || '').trim().toUpperCase();
  if (pnrA && pnrB && pnrA !== pnrB) {
    diffs.push(`PNR (${pnrA} vs ${pnrB})`);
  }
  const seatA = (a.seat || '').trim().toUpperCase();
  const seatB = (b.seat || '').trim().toUpperCase();
  if (seatA && seatB && seatA !== seatB) {
    diffs.push(`seat (${seatA} vs ${seatB})`);
  }
  const opA = (a.operatingAirline || '').trim().toUpperCase();
  const opB = (b.operatingAirline || '').trim().toUpperCase();
  if (opA && opB && opA !== opB) {
    diffs.push(`operating carrier (${opA} vs ${opB})`);
  }
  if (diffs.length === 0) {
    return `Flight ${a.flightNo} on ${formatDateShort(a.date)} (${a.from} → ${a.to}) appears multiple times.`;
  }
  return `Same flight ${a.flightNo} on ${formatDateShort(a.date)} (${a.from} → ${a.to}), but ${diffs.join(' and ')} differ.`;
}

function detectPairConflict(a: FlightRecord, b: FlightRecord): { reason: DuplicateReason; explanation: string } | null {
  if (a.from !== b.from || a.to !== b.to) return null;

  const fnA = normalizeFlightNo(a.flightNo);
  const fnB = normalizeFlightNo(b.flightNo);
  const genA = isGenericFlightNo(a.flightNo, a.airline);
  const genB = isGenericFlightNo(b.flightNo, b.airline);
  const sameFlightNo = !genA && !genB && fnA === fnB;

  // 1. Same date + same route + same flight number (with conflicting metadata)
  if (a.date === b.date && sameFlightNo) {
    return {
      reason: 'exact_conflict_meta',
      explanation: describeMetaConflict(a, b)
    };
  }

  // 2. Same PNR + same route on different dates (e.g. rescheduled flight where old entry remained)
  const pnrA = (a.pnr || '').trim().toUpperCase();
  const pnrB = (b.pnr || '').trim().toUpperCase();
  if (pnrA && pnrB && pnrA === pnrB && a.date !== b.date) {
    return {
      reason: 'same_pnr_route',
      explanation: `Same PNR ${pnrA} on ${a.from} → ${a.to} across ${formatDateShort(a.date)} and ${formatDateShort(b.date)}.`
    };
  }

  // 3. Adjacent dates (±1 day) + same flight number + same route (red-eye / midnight / timezone mismatch)
  if (sameFlightNo && isoDayDiff(a.date, b.date) === 1) {
    return {
      reason: 'adjacent_date_flight',
      explanation: `Flight ${a.flightNo} (${a.from} → ${a.to}) logged on consecutive days: ${formatDateShort(a.date)} and ${formatDateShort(b.date)}.`
    };
  }

  // 4. Same date + same route with different flight numbers (codeshare, rebooking, or same-day shuttle)
  if (a.date === b.date) {
    const mA = timeMinutes(a.depTime);
    const mB = timeMinutes(b.depTime);
    const closeInTime = mA !== null && mB !== null && Math.abs(mA - mB) <= 90;
    const hint = closeInTime
      ? 'Departure times are close — possible codeshare or rebooking.'
      : 'Confirm whether both legs were actually flown.';
    return {
      reason: 'same_route_date',
      explanation: `Both ${a.flightNo} and ${b.flightNo} fly ${a.from} → ${a.to} on ${formatDateShort(a.date)}. ${hint}`
    };
  }

  return null;
}

export function findAmbiguousDuplicateGroups(
  flights: FlightRecord[],
  dismissedPairKeys: Iterable<string> = []
): AmbiguousDuplicateGroup[] {
  const dismissedSet = new Set(dismissedPairKeys);
  const conflicts: PairConflict[] = [];

  for (let i = 0; i < flights.length; i++) {
    for (let j = i + 1; j < flights.length; j++) {
      const a = flights[i];
      const b = flights[j];
      if (dismissedSet.has(makePairKey(a.id, b.id))) continue;
      const c = detectPairConflict(a, b);
      if (c) {
        conflicts.push({ idxA: i, idxB: j, reason: c.reason, explanation: c.explanation });
      }
    }
  }

  if (conflicts.length === 0) return [];

  // Union-Find to group connected conflicts
  const parent = flights.map((_, i) => i);
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  const union = (x: number, y: number) => {
    const rx = find(x);
    const ry = find(y);
    if (rx !== ry) parent[ry] = rx;
  };

  for (const c of conflicts) {
    union(c.idxA, c.idxB);
  }

  const groupMembers = new Map<number, Set<number>>();
  const groupConflicts = new Map<number, PairConflict[]>();

  for (const c of conflicts) {
    const root = find(c.idxA);
    if (!groupMembers.has(root)) groupMembers.set(root, new Set());
    if (!groupConflicts.has(root)) groupConflicts.set(root, []);
    groupMembers.get(root)!.add(c.idxA);
    groupMembers.get(root)!.add(c.idxB);
    groupConflicts.get(root)!.push(c);
  }

  const groups: AmbiguousDuplicateGroup[] = [];
  for (const [root, memberIndices] of groupMembers.entries()) {
    const members = Array.from(memberIndices).map((idx) => flights[idx]);
    // Sort by completeness score descending, then date descending, then id
    members.sort((a, b) => {
      const diff = flightCompletenessScore(b) - flightCompletenessScore(a);
      if (diff !== 0) return diff;
      const dateDiff = b.date.localeCompare(a.date);
      if (dateDiff !== 0) return dateDiff;
      return a.id.localeCompare(b.id);
    });

    const edgeList = groupConflicts.get(root) || [];
    edgeList.sort((x, y) => REASON_PRIORITY[y.reason] - REASON_PRIORITY[x.reason]);
    const topConflict = edgeList[0];

    const pairKeys: string[] = [];
    for (let i = 0; i < members.length; i++) {
      for (let j = i + 1; j < members.length; j++) {
        pairKeys.push(makePairKey(members[i].id, members[j].id));
      }
    }

    const recommendedKeepId = members[0].id;
    const suggestedRemoveIds = members.slice(1).map((m) => m.id);

    groups.push({
      groupId: members
        .map((m) => m.id)
        .sort()
        .join('|'),
      reason: topConflict.reason,
      reasonLabel: REASON_LABELS[topConflict.reason],
      explanation: topConflict.explanation,
      recommendedKeepId,
      flights: members,
      suggestedRemoveIds,
      pairKeys
    });
  }

  groups.sort(
    (a, b) =>
      REASON_PRIORITY[b.reason] - REASON_PRIORITY[a.reason] ||
      b.flights[0].date.localeCompare(a.flights[0].date)
  );

  return groups;
}
