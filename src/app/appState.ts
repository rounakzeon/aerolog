// The app's shared state: the airport and airline catalogs, what is shown and stored for the
// current account, and the toast. Split out of main.ts so feature modules can share it.

import { BASELINE_PLANES, CURATED_AIRPORTS } from '../data/airports';
import { CURATED_AIRLINES } from '../data/airlines';
import type {
  Airline,
  Airport,
  AmbiguousDuplicateGroup,
  ConnectedAccount,
  FlightRecord,
  PassengerFilterConfig,
  ScanKeywords,
  ScannedCandidate
} from '../types';
import { DEFAULT_SCAN_KEYWORDS } from '../data/baseline';
import { getTodayIso, validateFlightRecord } from '../utils/flightMath';
import { normalizeCabin } from '../data/cabins';
import { type AirportCorrections } from '../utils/scanAirportEdits';

export const AIRPORTS: Record<string, Airport> = { ...CURATED_AIRPORTS };
export const AIRLINES: Record<string, Airline> = { ...CURATED_AIRLINES };
export const PLANES: string[] = [...BASELINE_PLANES];
let catalogSyncPromise: Promise<void> | null = null;

/** Records the worldwide catalog download started at start-up, for waitForCatalogs. */
export function setCatalogSync(p: Promise<void>): void {
  catalogSyncPromise = p;
}

/** True while a Gmail scan or a file import is running (one at a time). */
export const scanStatus = { running: false };

/** Waits (bounded) for the worldwide airport/airline catalog so scans can resolve every airport. */
export async function waitForCatalogs(timeoutMs = 20000): Promise<void> {
  if (!catalogSyncPromise) return;
  await Promise.race([
    catalogSyncPromise.catch(() => undefined),
    new Promise<void>((resolve) => window.setTimeout(resolve, timeoutMs))
  ]);
}

/** Flights as stored, validated; `rewrite` when older versions' cabin names need saving in the new form. */
export function parseStoredFlights(raw: unknown): { flights: FlightRecord[]; rewrite: boolean } {
  if (!Array.isArray(raw)) return { flights: [], rewrite: false }; // new users start with an empty log
  const flights = raw.map(validateFlightRecord).filter((f): f is FlightRecord => f !== null);
  // Older versions stored other cabin names ("Basic Economy", "Private / Charter"); save the
  // four-class value so stored data and backups match what the app shows.
  const rewrite = raw.some(
    (r) => r !== null && typeof r === 'object' && (r as { cabin?: unknown }).cabin !== normalizeCabin((r as { cabin?: unknown }).cabin)
  );
  return { flights, rewrite };
}

export function parseStoredKeywords(raw: ScanKeywords | null): ScanKeywords {
  if (raw && Array.isArray(raw.tickets) && Array.isArray(raw.airlines)) {
    return { tickets: raw.tickets, airlines: raw.airlines };
  }
  return {
    tickets: DEFAULT_SCAN_KEYWORDS.tickets.slice(),
    airlines: DEFAULT_SCAN_KEYWORDS.airlines.slice()
  };
}

export function parseStoredPassengerFilter(raw: PassengerFilterConfig | null): PassengerFilterConfig {
  if (raw && typeof raw.enabled === 'boolean' && typeof raw.keyword === 'string') {
    return { enabled: raw.enabled, keyword: raw.keyword };
  }
  return { enabled: false, keyword: '' };
}

export const state = {
  todayIso: getTodayIso(),
  // filled from the device's (encrypted) storage by loadUserState() before the first render
  flights: [] as FlightRecord[],
  activeTab: 'map' as 'map' | 'flights' | 'airlines' | 'scanner',
  mapFilter: 'all' as 'all' | 'past' | 'upcoming',
  mapAirlineFilter: null as string | null,
  mapYearFilter: null as string | null,
  showSymbols: true,
  showLabels: true,
  logFilter: 'all' as 'all' | 'past' | 'upcoming',
  logSearch: '',
  logSortDesc: true,
  selectedCountry: 'IN',
  airlineChecklistFilter: 'yet' as 'yet' | 'flown' | 'all' | 'legacy',
  scannedCandidates: [] as ScannedCandidate[],
  connectedAccounts: [] as ConnectedAccount[],
  scanKeywords: parseStoredKeywords(null),
  passengerFilter: parseStoredPassengerFilter(null),
  dismissedDuplicatePairs: [] as string[],
  airportCorrections: {} as AirportCorrections,
  /** The signed-in account's own Google key for Gmail (a Client ID), if it set one up. */
  ownGmailKey: null as string | null,
  ambiguousGroups: [] as AmbiguousDuplicateGroup[],
  selectedDuplicateIds: new Set<string>(),
  seenGroupIds: new Set<string>()
};

let toastTimer: number | null = null;
export function showToast(msg: string): void {
  const el = document.getElementById('toast');
  const inner = document.getElementById('toastInner');
  if (!el || !inner) return;
  inner.textContent = msg;
  el.classList.remove('opacity-0', 'translate-y-2');
  el.classList.add('opacity-100', 'translate-y-0');
  if (toastTimer) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    el.classList.remove('opacity-100', 'translate-y-0');
    el.classList.add('opacity-0', 'translate-y-2');
  }, 2800);
}
