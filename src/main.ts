// fonts ship with the app (no third-party font service)
import '@fontsource-variable/inter/wght.css';
import '@fontsource-variable/jetbrains-mono/wght.css';
import './style.css';
import {
  AlertTriangle,
  Award,
  ArrowUpDown,
  BadgeCheck,
  ChevronDown,
  CircleCheck,
  CloudDownload,
  CloudUpload,
  Copy,
  CopyCheck,
  Download,
  Eye,
  Globe,
  Globe2,
  KeyRound,
  Lock,
  LogIn,
  LogOut,
  MailCheck,
  MailSearch,
  MapPin,
  Minus,
  Plane,
  PlaneTakeoff,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  ScanSearch,
  Search,
  Share2,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
  Tag,
  Tags,
  Ticket,
  Trash2,
  Upload,
  UploadCloud,
  UserPlus,
  X,
  createIcons
} from 'lucide';
import { registerSW } from 'virtual:pwa-register';
import type {
  Airline,
  Airport,
  AmbiguousDuplicateGroup,
  ConnectedAccount,
  ContinentCode,
  CorridorGroup,
  FlightRecord,
  PassengerFilterConfig,
  ScanKeywords,
  ScanReviewReason,
  ScannedCandidate
} from './types';
import { BASELINE_PLANES, CURATED_AIRPORTS, resolveCountryName } from './data/airports';
import { CURATED_AIRLINES, WEB_CHECKIN_URLS, getAirlineMeta, getAirlineSymbolSvg } from './data/airlines';
import { DEFAULT_SCAN_KEYWORDS } from './data/baseline';
import {
  searchAirlines,
  searchAirports,
  searchPlanes,
  syncGlobalCatalogs
} from './data/catalogSync';
import {
  AeroDB,
  STORAGE_KEYS,
  adoptDeviceDataInto,
  deleteUserValue,
  eraseAccountData,
  loadUserValue,
  readLocalString,
  removeLegacyClientId,
  saveUserValue,
  setStorageAccount,
  writeLocalString
} from './storage/db';
import {
  buildFlightIcs,
  buildGmailFlightQuery,
  computeFlightStats,
  escapeHtml,
  extractIataFromInput,
  formatAirlineOption,
  formatAirportOption,
  formatDateShort,
  getTodayIso,
  haversineKm,
  isFlightUpcoming,
  normalizeManualFlightNo,
  validateFlightRecord
} from './utils/flightMath';
import {
  autoRemoveExactDuplicates,
  findAmbiguousDuplicateGroups
} from './utils/duplicateChecker';
import {
  CONTINENT_OPTIONS,
  applyPassengerFilterToCandidates,
  getContinentForCountry,
  getContinentLabel,
  removeHallucinatedFlights
} from './utils/flightValidation';
import { parseEmailText } from './parsers/emailParser';
import { extractTextFromPdfBytes } from './parsers/pdfParser';
import { WorldMapController, cabinChipHtml, renderRouteListHtml } from './map/worldMap';
import { normalizeCabin } from './data/cabins';
import { executeLiveGmailScan, runDriveAppDataSync } from './services/gmailSync';
import { fileImportSummary, importEmailFiles } from './services/fileImport';
import { takeRenameNotice } from './pwa/renameNotice';
import { createChangeSignal, type ChangeSignal } from './storage/changeSignal';
import { attachAutocomplete } from './components/autocomplete';
import {
  applyAirportEdit,
  applySavedAirportCorrections,
  rememberAirportCorrections,
  resolveAirportInput,
  type AirportCorrections,
  type AirportEdit
} from './utils/scanAirportEdits';
import { renderDuplicateReviewHtml } from './components/duplicateReview';
import { initPwaControls } from './pwa/installPrompt';
import {
  AuthError,
  GOOGLE_CLIENT_ID,
  cachedToken,
  consumeRedirectResult,
  fetchGoogleProfile,
  forgetToken,
  forgetTokensFor,
  hasLiveTokens,
  restoreTabTokens,
  inAppBrowserName,
  isGoogleSignInConfigured,
  isSharedGmailEnabled,
  preloadGoogleSignIn,
  requestGoogleAccess,
  revokeAllTokens,
  revokeTokens,
  type GrantedToken
} from './auth/googleAuth';
import {
  checkOwnClientId,
  describeOwnKeyProblem,
  ownKeyErrorText,
  ownKeySetupValues,
  pickGmailClient,
  redirectKeyProblem,
  type GmailClientChoice
} from './auth/gmailAccess';
import { GmailForbiddenError } from './services/gmailScanCore';
import { SCOPES, hasScope } from './auth/oauthCore';
import { clearSession, getSession, isGuest, saveSession, setGuest, updateSession, type Session } from './auth/session';

const APP_ICONS = {
  AlertTriangle,
  Award,
  ArrowUpDown,
  BadgeCheck,
  ChevronDown,
  CircleCheck,
  CloudDownload,
  CloudUpload,
  Copy,
  CopyCheck,
  Download,
  Eye,
  Globe,
  Globe2,
  KeyRound,
  Lock,
  LogIn,
  LogOut,
  MailCheck,
  MailSearch,
  MapPin,
  Minus,
  Plane,
  PlaneTakeoff,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  ScanSearch,
  Search,
  Share2,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
  Tag,
  Tags,
  Ticket,
  Trash2,
  Upload,
  UploadCloud,
  UserPlus,
  X
};

const AIRPORTS: Record<string, Airport> = { ...CURATED_AIRPORTS };
const AIRLINES: Record<string, Airline> = { ...CURATED_AIRLINES };
const PLANES: string[] = [...BASELINE_PLANES];
let catalogSyncPromise: Promise<void> | null = null;

/** Waits (bounded) for the worldwide airport/airline catalog so scans can resolve every airport. */
async function waitForCatalogs(timeoutMs = 20000): Promise<void> {
  if (!catalogSyncPromise) return;
  await Promise.race([
    catalogSyncPromise.catch(() => undefined),
    new Promise<void>((resolve) => window.setTimeout(resolve, timeoutMs))
  ]);
}

/** Flights as stored, validated; `rewrite` when older versions' cabin names need saving in the new form. */
function parseStoredFlights(raw: unknown): { flights: FlightRecord[]; rewrite: boolean } {
  if (!Array.isArray(raw)) return { flights: [], rewrite: false }; // new users start with an empty log
  const flights = raw.map(validateFlightRecord).filter((f): f is FlightRecord => f !== null);
  // Older versions stored other cabin names ("Basic Economy", "Private / Charter"); save the
  // four-class value so stored data and backups match what the app shows.
  const rewrite = raw.some(
    (r) => r !== null && typeof r === 'object' && (r as { cabin?: unknown }).cabin !== normalizeCabin((r as { cabin?: unknown }).cabin)
  );
  return { flights, rewrite };
}

function parseStoredKeywords(raw: ScanKeywords | null): ScanKeywords {
  if (raw && Array.isArray(raw.tickets) && Array.isArray(raw.airlines)) {
    return { tickets: raw.tickets, airlines: raw.airlines };
  }
  return {
    tickets: DEFAULT_SCAN_KEYWORDS.tickets.slice(),
    airlines: DEFAULT_SCAN_KEYWORDS.airlines.slice()
  };
}

function parseStoredPassengerFilter(raw: PassengerFilterConfig | null): PassengerFilterConfig {
  if (raw && typeof raw.enabled === 'boolean' && typeof raw.keyword === 'string') {
    return { enabled: raw.enabled, keyword: raw.keyword };
  }
  return { enabled: false, keyword: '' };
}

const state = {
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
function showToast(msg: string): void {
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

/**
 * False until this account's data has been read from the device: saving before then would write
 * the empty start-up state over the user's log.
 */
let userStateLoaded = false;

function saveFlights(): void {
  if (!userStateLoaded) return;
  writeLocalString(STORAGE_KEYS.SEEDED, '1');
  void saveUserValue(STORAGE_KEYS.FLIGHTS, state.flights);
}

function saveAccounts(): void {
  if (userStateLoaded) void saveUserValue(STORAGE_KEYS.ACCOUNTS, state.connectedAccounts);
}

function saveScanKeywords(): void {
  if (userStateLoaded) void saveUserValue(STORAGE_KEYS.KEYWORDS, state.scanKeywords);
}

function saveDismissedDuplicates(): void {
  if (userStateLoaded) void saveUserValue(STORAGE_KEYS.DISMISSED_DUPLICATES, state.dismissedDuplicatePairs);
}

function savePassengerFilter(): void {
  if (userStateLoaded) void saveUserValue(STORAGE_KEYS.PASSENGER_FILTER, state.passengerFilter);
}

function saveAirportCorrections(): void {
  if (userStateLoaded) void saveUserValue(STORAGE_KEYS.AIRPORT_CORRECTIONS, state.airportCorrections);
}

/** Reads the current account's data from the device (decrypting it, and sealing older plain data). */
async function loadUserState(): Promise<void> {
  userStateLoaded = false;
  const keys = { ...STORAGE_KEYS };
  const [flights, accounts, keywords, passengerFilter, dismissed, corrections, gmailKey] = await Promise.all([
    loadUserValue<unknown>(keys.FLIGHTS),
    loadUserValue<ConnectedAccount[]>(keys.ACCOUNTS),
    loadUserValue<ScanKeywords>(keys.KEYWORDS),
    loadUserValue<PassengerFilterConfig>(keys.PASSENGER_FILTER),
    loadUserValue<unknown>(keys.DISMISSED_DUPLICATES),
    loadUserValue<AirportCorrections>(keys.AIRPORT_CORRECTIONS),
    loadUserValue<unknown>(keys.GMAIL_KEY)
  ]);
  const parsed = parseStoredFlights(flights);
  state.flights = parsed.flights;
  state.connectedAccounts = Array.isArray(accounts) ? accounts : [];
  state.scanKeywords = parseStoredKeywords(keywords);
  state.passengerFilter = parseStoredPassengerFilter(passengerFilter);
  state.dismissedDuplicatePairs = Array.isArray(dismissed) ? dismissed.filter((x): x is string => typeof x === 'string') : [];
  state.airportCorrections = corrections && typeof corrections === 'object' && !Array.isArray(corrections) ? corrections : {};
  const ownKey = typeof gmailKey === 'string' ? checkOwnClientId(gmailKey) : null;
  state.ownGmailKey = ownKey?.ok ? ownKey.clientId : null;
  userStateLoaded = true;
  if (parsed.rewrite) saveFlights();
}

function syncPassengerFilterInputs(): void {
  const toggleEl = document.getElementById('passengerFilterToggle') as HTMLInputElement | null;
  const inputEl = document.getElementById('passengerNameInput') as HTMLInputElement | null;
  if (toggleEl) toggleEl.checked = state.passengerFilter.enabled;
  if (inputEl && inputEl.value !== state.passengerFilter.keyword) {
    inputEl.value = state.passengerFilter.keyword;
  }
}

function renderStats(): void {
  const stats = computeFlightStats(state.flights, AIRPORTS, AIRLINES, state.todayIso);
  const elTotal = document.getElementById('statTotalFlights');
  const elUpcoming = document.getElementById('statUpcomingBadge');
  const elKm = document.getElementById('statTotalKm');
  const elLaps = document.getElementById('statEarthLaps');
  const elAirports = document.getElementById('statAirports');
  const elCountries = document.getElementById('statCountries');
  const elWorldAirlines = document.getElementById('statWorldAirlines');
  const elWorldAirlinesLeft = document.getElementById('statWorldAirlinesLeft');

  if (elTotal) elTotal.textContent = String(stats.total);
  if (elUpcoming) {
    elUpcoming.textContent = stats.upcomingCount === 1 ? '1 upcoming' : `${stats.upcomingCount} upcoming`;
  }
  if (elKm) elKm.textContent = stats.totalKm.toLocaleString();
  if (elLaps) elLaps.textContent = `km (${stats.earthLaps}x Earth)`;
  if (elAirports) elAirports.textContent = String(stats.airportsCount);
  if (elCountries) {
    elCountries.textContent = stats.countriesCount === 1 ? '1 country' : `${stats.countriesCount} countries`;
  }
  if (elWorldAirlines) {
    elWorldAirlines.textContent = `${stats.worldAirlinesFlownCount}/${stats.worldAirlinesTotalCount}`;
  }
  if (elWorldAirlinesLeft) {
    elWorldAirlinesLeft.textContent =
      stats.worldAirlinesLeft === 0 ? 'All flown!' : `${stats.worldAirlinesLeft} yet to fly`;
  }
}

function flightYear(f: FlightRecord): string {
  return f.date.slice(0, 4);
}

function hasActiveMapFilters(): boolean {
  return state.mapFilter !== 'all' || state.mapAirlineFilter !== null || state.mapYearFilter !== null;
}

function styleMapStatusButtons(): void {
  document.querySelectorAll<HTMLButtonElement>('.map-filter-btn').forEach((b) => {
    const active = (b.getAttribute('data-map-filter') || 'all') === state.mapFilter;
    b.className = active
      ? 'map-filter-btn rounded-lg bg-sky-500 px-2.5 py-1 text-xs font-semibold text-slate-950 transition'
      : 'map-filter-btn rounded-lg px-2.5 py-1 text-xs font-medium text-slate-300 hover:text-white transition';
  });
}

/** Keeps the year dropdown's options and the Reset button in step with the flights and filters. */
function syncMapFilterControls(): void {
  const select = document.getElementById('mapYearFilter') as HTMLSelectElement | null;
  if (select) {
    const years = new Set<string>();
    state.flights.forEach((f) => {
      const y = flightYear(f);
      if (/^\d{4}$/.test(y)) years.add(y);
    });
    if (state.mapYearFilter) years.add(state.mapYearFilter);
    const sortedYears = Array.from(years).sort((a, b) => b.localeCompare(a));
    const html =
      '<option value="">All years</option>' +
      sortedYears.map((y) => `<option value="${escapeHtml(y)}">${escapeHtml(y)}</option>`).join('');
    if (select.innerHTML !== html) select.innerHTML = html;
    select.value = state.mapYearFilter || '';
    select.classList.toggle('border-sky-500', Boolean(state.mapYearFilter));
    select.classList.toggle('text-sky-200', Boolean(state.mapYearFilter));
  }
  document.getElementById('resetMapFiltersBtn')?.classList.toggle('hidden', !hasActiveMapFilters());
}

/** Plain-language description of the map filters, for the replay video and its file name. */
function describeMapFilters(): { label: string; fileTag: string } {
  const parts: string[] = [];
  const tags: string[] = [];
  if (state.mapFilter === 'past') {
    parts.push('Past flights');
    tags.push('past');
  } else if (state.mapFilter === 'upcoming') {
    parts.push('Upcoming flights');
    tags.push('upcoming');
  } else {
    parts.push('All flights');
  }
  if (state.mapYearFilter) {
    parts.push(state.mapYearFilter);
    tags.push(state.mapYearFilter);
  } else {
    parts.push('All years');
  }
  if (state.mapAirlineFilter) {
    parts.push(getAirlineMeta(state.mapAirlineFilter, AIRLINES).name);
    tags.push(state.mapAirlineFilter);
  }
  return { label: parts.join(' · '), fileTag: tags.join('_').replace(/[^A-Za-z0-9_-]/g, '') };
}

function renderMapAirlineChips(): void {
  syncMapFilterControls();
  // Chips follow the year filter so they list the airlines flown in that year
  const counts = new Map<string, number>();
  state.flights.forEach((f) => {
    if (state.mapYearFilter && flightYear(f) !== state.mapYearFilter) return;
    counts.set(f.airline, (counts.get(f.airline) || 0) + 1);
  });
  if (state.mapAirlineFilter && !counts.has(state.mapAirlineFilter)) counts.set(state.mapAirlineFilter, 0);
  const sorted = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
  const allCount = Array.from(counts.values()).reduce((n, c) => n + c, 0);
  const container = document.getElementById('mapAirlineChips');
  if (!container) return;

  let html = `<button type="button" data-map-airline="" class="map-airline-chip inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-semibold transition ${
    !state.mapAirlineFilter
      ? 'border-sky-400 bg-sky-500/20 text-sky-200'
      : 'border-slate-700 bg-slate-900 text-slate-300'
  }">All (${allCount})</button>`;

  sorted.forEach(([code, cnt]) => {
    const meta = getAirlineMeta(code, AIRLINES);
    const active = state.mapAirlineFilter === code;
    html += `
      <button type="button" data-map-airline="${escapeHtml(code)}" class="map-airline-chip inline-flex items-center gap-1.5 rounded-xl border px-2 py-1 text-xs font-medium transition ${
        active
          ? 'border-sky-400 bg-sky-500/20 text-white'
          : 'border-slate-800 bg-slate-900/90 text-slate-300 hover:border-slate-600'
      }">
        ${getAirlineSymbolSvg(code, AIRLINES, 20)}
        <span>${escapeHtml(meta.name)}</span>
        <span class="font-mono-code text-[10px] text-slate-400">${cnt}</span>
      </button>`;
  });
  container.innerHTML = html;
}

function openRouteInspector(corridor: CorridorGroup): void {
  const a = AIRPORTS[corridor.from];
  const b = AIRPORTS[corridor.to];
  const meta = getAirlineMeta(corridor.airline, AIRLINES);
  const dist = haversineKm(corridor.from, corridor.to, AIRPORTS);

  const titleEl = document.getElementById('inspectorTitle');
  const subEl = document.getElementById('inspectorSubtitle');
  const listEl = document.getElementById('inspectorList');
  if (titleEl) titleEl.textContent = `${corridor.from} ↔ ${corridor.to} · ${meta.name} (${corridor.airline})`;
  if (subEl) {
    subEl.textContent = `${a ? a.city : corridor.from} to ${b ? b.city : corridor.to} · ${dist.toLocaleString()} km · ${corridor.cabin} · ${corridor.flights.length} flight${corridor.flights.length > 1 ? 's' : ''}`;
  }
  if (listEl) {
    listEl.innerHTML = renderRouteListHtml(corridor.flights, AIRLINES, state.todayIso, false, AIRPORTS);
  }
  document.getElementById('mapInspector')?.classList.remove('hidden');
}

function openAirportInspector(code: string): void {
  const ap = AIRPORTS[code];
  if (!ap) return;
  const matching = mapController.getFilteredFlights().filter((f) => f.from === code || f.to === code);
  const titleEl = document.getElementById('inspectorTitle');
  const subEl = document.getElementById('inspectorSubtitle');
  const listEl = document.getElementById('inspectorList');
  if (titleEl) titleEl.textContent = `${ap.code} — ${ap.city} (${ap.countryName})`;
  if (subEl) {
    subEl.textContent = `${ap.name} · ${matching.length} logged flight${matching.length === 1 ? '' : 's'}`;
  }
  if (listEl) {
    listEl.innerHTML = renderRouteListHtml(matching, AIRLINES, state.todayIso, true, AIRPORTS);
  }
  document.getElementById('mapInspector')?.classList.remove('hidden');
}

const mapController = new WorldMapController(
  () => ({
    flights: state.flights,
    airports: AIRPORTS,
    airlines: AIRLINES,
    mapFilter: state.mapFilter,
    mapAirlineFilter: state.mapAirlineFilter,
    mapYearFilter: state.mapYearFilter,
    showSymbols: state.showSymbols,
    showLabels: state.showLabels,
    todayIso: state.todayIso
  }),
  showToast,
  openRouteInspector,
  openAirportInspector,
  renderMapAirlineChips
);

function renderFlightsList(): void {
  const q = state.logSearch.trim().toLowerCase();
  const filtered = state.flights.filter((f) => {
    const up = isFlightUpcoming(f, state.todayIso);
    if (state.logFilter === 'past' && up) return false;
    if (state.logFilter === 'upcoming' && !up) return false;
    if (q) {
      const a = AIRPORTS[f.from];
      const b = AIRPORTS[f.to];
      const air = getAirlineMeta(f.airline, AIRLINES);
      const hay = `${f.flightNo} ${f.from} ${f.to} ${a ? a.city : ''} ${b ? b.city : ''} ${air.name} ${f.pnr} ${f.date} ${f.aircraft || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  filtered.sort((a, b) =>
    state.logSortDesc ? b.date.localeCompare(a.date) : a.date.localeCompare(b.date)
  );

  const container = document.getElementById('flightsListContainer');
  if (!container) return;

  if (filtered.length === 0) {
    container.innerHTML = `
      <div class="glass-card rounded-2xl p-8 text-center">
        <p class="text-sm font-semibold text-white">No matching flights</p>
        <p class="mt-1 text-xs text-slate-400">Tap "Log Flight" or "Scan Email" to add past or upcoming trips.</p>
      </div>`;
    return;
  }

  container.innerHTML = filtered
    .map((f) => {
      const a = AIRPORTS[f.from] || { city: f.from };
      const b = AIRPORTS[f.to] || { city: f.to };
      const air = getAirlineMeta(f.airline, AIRLINES);
      const dist = haversineKm(f.from, f.to, AIRPORTS);
      const up = isFlightUpcoming(f, state.todayIso);
      const checkinCarrier = f.operatingAirline || f.airline;
      const checkinUrl = WEB_CHECKIN_URLS[checkinCarrier];
      return `
        <article class="glass-card rounded-2xl p-3.5 transition hover:border-slate-600/80">
          <div class="flex items-start justify-between gap-3">
            <div class="flex items-center gap-3">
              ${getAirlineSymbolSvg(f.airline, AIRLINES, 38)}
              <div>
                <div class="flex flex-wrap items-center gap-1.5">
                  <span class="font-mono-code text-sm font-bold text-white">${escapeHtml(f.flightNo)}</span>
                  <span class="text-xs text-slate-400">· ${escapeHtml(air.name)}</span>
                  <span class="rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
                    up
                      ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                      : 'bg-sky-500/15 text-sky-300'
                  }">${up ? 'Upcoming' : 'Past'}</span>
                </div>
                <div class="mt-1 flex items-center gap-2 text-sm font-bold text-slate-100">
                  <span class="font-mono-code">${escapeHtml(f.from)}</span>
                  <span class="text-xs font-normal text-slate-400">${escapeHtml(a.city)}</span>
                  <span class="text-sky-400">→</span>
                  <span class="font-mono-code">${escapeHtml(f.to)}</span>
                  <span class="text-xs font-normal text-slate-400">${escapeHtml(b.city)}</span>
                </div>
              </div>
            </div>
            <div class="text-right shrink-0">
              <div class="text-xs font-semibold text-white">${formatDateShort(f.date)}</div>
              <div class="font-mono-code text-[11px] text-slate-400">${dist.toLocaleString()} km</div>
            </div>
          </div>

          <div class="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/80 pt-2.5 text-[11px]">
            <div class="flex flex-wrap items-center gap-1.5 text-slate-400">
              ${
                f.depTime
                  ? `<span class="rounded-md bg-slate-900 px-2 py-0.5 font-mono-code text-slate-300">${escapeHtml(
                      f.depTime
                    )}–${escapeHtml(f.arrTime || '')}</span>`
                  : ''
              }
              ${
                f.pnr
                  ? `<button type="button" data-copy-pnr="${escapeHtml(
                      f.pnr
                    )}" aria-label="Copy PNR ${escapeHtml(
                      f.pnr
                    )}" title="Copy PNR" class="rounded-md bg-slate-900 px-2 py-0.5 font-mono-code text-sky-300 hover:bg-sky-500/20 active:scale-95">PNR ${escapeHtml(
                      f.pnr
                    )} ⧉</button>`
                  : ''
              }
              ${
                f.seat
                  ? `<span class="rounded-md bg-slate-900 px-2 py-0.5 font-mono-code text-slate-300">Seat ${escapeHtml(
                      f.seat
                    )}</span>`
                  : ''
              }
              ${
                f.aircraft
                  ? `<span class="rounded-md bg-slate-900 px-2 py-0.5 font-mono-code text-slate-300">${escapeHtml(
                      f.aircraft
                    )}</span>`
                  : ''
              }
              ${
                f.operatingAirline && f.operatingAirline !== f.airline
                  ? `<span class="rounded-md bg-indigo-500/15 px-2 py-0.5 font-mono-code text-indigo-300">Op by ${escapeHtml(
                      f.operatingAirline
                    )}</span>`
                  : ''
              }
              <span class="rounded-md bg-slate-900 px-2 py-0.5 text-slate-300">${cabinChipHtml(f.cabin)}</span>
            </div>
            <div class="flex flex-wrap items-center gap-1.5">
              ${
                up && checkinUrl
                  ? `<a href="${escapeHtml(
                      checkinUrl
                    )}" target="_blank" rel="noopener noreferrer" class="rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-300 hover:bg-emerald-500/25">Check-in ↗</a>`
                  : ''
              }
              <button type="button" data-ics-flight="${escapeHtml(
                f.id
              )}" aria-label="Download calendar invite for ${escapeHtml(
                f.flightNo
              )}" class="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] font-medium text-sky-300 hover:text-white">.ics</button>
              <button type="button" data-edit-flight="${escapeHtml(
                f.id
              )}" aria-label="Edit ${escapeHtml(
                f.flightNo
              )}" class="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-300 hover:text-white">Edit</button>
              <button type="button" data-delete-flight="${escapeHtml(
                f.id
              )}" aria-label="Delete ${escapeHtml(
                f.flightNo
              )}" class="rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-[11px] font-medium text-rose-300 hover:bg-rose-500/20">Delete</button>
            </div>
          </div>
        </article>`;
    })
    .join('');
}

function renderCountryOptions(): void {
  const sel = document.getElementById('countrySelect') as HTMLSelectElement | null;
  if (!sel) return;

  const counts = new Map<string, { active: number; legacy: number }>();
  const continentCounts = new Map<ContinentCode, { active: number; legacy: number }>();
  CONTINENT_OPTIONS.forEach((opt) => continentCounts.set(opt.code, { active: 0, legacy: 0 }));

  for (const a of Object.values(AIRLINES)) {
    if (a.isCatalogOnly || !a.country || a.country.length !== 2) continue;
    const prev = counts.get(a.country) || { active: 0, legacy: 0 };
    if (a.active) prev.active++;
    else prev.legacy++;
    counts.set(a.country, prev);

    const allPrev = continentCounts.get('ALL')!;
    if (a.active) allPrev.active++;
    else allPrev.legacy++;

    const cont = getContinentForCountry(a.country);
    if (cont) {
      const cPrev = continentCounts.get(cont)!;
      if (a.active) cPrev.active++;
      else cPrev.legacy++;
    }
  }

  const countries = Array.from(counts.entries())
    .filter(([, c]) => c.active > 0 || c.legacy > 0)
    .sort((a, b) => {
      if (a[0] === 'IN') return -1;
      if (b[0] === 'IN') return 1;
      return resolveCountryName(a[0]).localeCompare(resolveCountryName(b[0]));
    });

  const validContinentValues = new Set(CONTINENT_OPTIONS.map((c) => `CONTINENT:${c.code}`));
  if (!counts.has(state.selectedCountry) && !validContinentValues.has(state.selectedCountry)) {
    state.selectedCountry = 'IN';
  }

  const continentHtml = CONTINENT_OPTIONS.map((c) => {
    const val = `CONTINENT:${c.code}`;
    const cnt = continentCounts.get(c.code) || { active: 0, legacy: 0 };
    return `<option value="${escapeHtml(val)}" ${
      val === state.selectedCountry ? 'selected' : ''
    }>${escapeHtml(c.label)} — ${cnt.active} Airlines</option>`;
  }).join('');

  const countryHtml = countries
    .map(([iso, c]) => {
      const name = resolveCountryName(iso);
      const label =
        iso === 'IN'
          ? `${name} (${iso}) — ${c.active} Active DGCA`
          : `${name} (${iso}) — ${c.active} Airline${c.active === 1 ? '' : 's'}`;
      return `<option value="${escapeHtml(iso)}" ${
        iso === state.selectedCountry ? 'selected' : ''
      }>${escapeHtml(label)}</option>`;
    })
    .join('');

  sel.innerHTML = `<optgroup label="Continents">${continentHtml}</optgroup><optgroup label="Countries">${countryHtml}</optgroup>`;
}

function renderAirlinesChecklist(): void {
  const selection = state.selectedCountry;
  const isContinent = selection.startsWith('CONTINENT:');
  const contCode = isContinent ? (selection.slice('CONTINENT:'.length) as ContinentCode) : null;

  const matchesSelection = (a: Airline) => {
    if (isContinent && contCode) {
      if (contCode === 'ALL') return true;
      return getContinentForCountry(a.country) === contCode;
    }
    return a.country === selection;
  };

  const countryAirlinesActive = Object.values(AIRLINES).filter(
    (a) => matchesSelection(a) && a.active && !a.isCatalogOnly
  );
  const countryAirlinesLegacy = Object.values(AIRLINES).filter(
    (a) => matchesSelection(a) && !a.active && !a.isCatalogOnly
  );

  const flownMap = new Map<string, number>();
  state.flights.forEach((f) => {
    if (isFlightUpcoming(f, state.todayIso)) return;
    flownMap.set(f.airline, (flownMap.get(f.airline) || 0) + 1);
    const meta = getAirlineMeta(f.airline, AIRLINES);
    if (meta.countsAs) {
      flownMap.set(meta.countsAs, (flownMap.get(meta.countsAs) || 0) + 1);
    }
  });

  const flownActiveCount = countryAirlinesActive.filter((a) => (flownMap.get(a.code) || 0) > 0).length;
  const totalActive = countryAirlinesActive.length;
  const pct = totalActive > 0 ? Math.round((flownActiveCount / totalActive) * 100) : 0;

  const regionLabel =
    isContinent && contCode ? getContinentLabel(contCode) : resolveCountryName(selection);
  const labelEl = document.getElementById('countryProgressLabel');
  const numEl = document.getElementById('countryProgressNumbers');
  const barEl = document.getElementById('countryProgressBar') as HTMLElement | null;
  const hintEl = document.getElementById('countryProgressHint');

  if (labelEl) labelEl.textContent = `${regionLabel} Active Scheduled Airlines`;
  if (numEl) numEl.textContent = `${flownActiveCount} / ${totalActive} Flown (${pct}%)`;
  if (barEl) barEl.style.width = `${pct}%`;

  if (hintEl) {
    if (selection === 'IN') {
      const yetNames = countryAirlinesActive
        .filter((a) => !(flownMap.get(a.code)! > 0))
        .map((a) => `${a.name} (${a.code})`);
      hintEl.textContent = yetNames.length
        ? `Yet to fly in India: ${yetNames.join(', ')}. (Legacy Vistara UK flights are preserved separately.)`
        : 'You have flown every active scheduled passenger airline in India!';
    } else if (isContinent) {
      hintEl.textContent = `Showing active mainline, regional & LCC carriers across ${regionLabel}. Log a flight to mark one flown.`;
    } else {
      hintEl.textContent = `Showing major, mainline, regional & LCC carriers based in ${regionLabel}. Log a flight to mark one flown.`;
    }
  }

  let list: Airline[] = [];
  if (state.airlineChecklistFilter === 'legacy') {
    list = countryAirlinesLegacy;
  } else if (state.airlineChecklistFilter === 'yet') {
    list = countryAirlinesActive.filter((a) => !(flownMap.get(a.code)! > 0));
  } else if (state.airlineChecklistFilter === 'flown') {
    list = countryAirlinesActive.filter((a) => (flownMap.get(a.code) || 0) > 0);
  } else {
    list = countryAirlinesActive;
  }

  const container = document.getElementById('airlinesChecklistContainer');
  if (!container) return;

  if (list.length === 0) {
    container.innerHTML = `<div class="glass-card rounded-2xl p-6 text-center text-xs text-slate-400 sm:col-span-2">No airlines in this filter category for ${escapeHtml(
      regionLabel
    )}.</div>`;
    return;
  }

  container.innerHTML = list
    .map((a) => {
      const cnt = flownMap.get(a.code) || 0;
      const isFlown = cnt > 0;
      const statusBadge = !a.active
        ? `<span class="rounded-md bg-slate-800 px-2 py-0.5 text-[10px] font-semibold text-slate-300">Historical · ${cnt} flown</span>`
        : isFlown
          ? `<span class="rounded-md bg-emerald-500/20 px-2 py-0.5 text-[10px] font-semibold text-emerald-300 border border-emerald-500/30">Flown · ${cnt}x</span>`
          : `<span class="rounded-md bg-amber-500/20 px-2 py-0.5 text-[10px] font-semibold text-amber-300 border border-amber-500/30">Yet to Fly</span>`;

      return `
        <div class="glass-card rounded-2xl p-3.5 flex flex-col justify-between gap-2.5">
          <div class="flex items-start justify-between gap-2.5">
            <div class="flex items-center gap-3">
              ${getAirlineSymbolSvg(a.code, AIRLINES, 40)}
              <div>
                <div class="flex items-center gap-1.5">
                  <h3 class="text-sm font-bold text-white">${escapeHtml(a.name)}</h3>
                  <span class="font-mono-code text-[11px] text-slate-400">${escapeHtml(a.code)}/${escapeHtml(a.icao)}</span>
                </div>
                <p class="text-[11px] text-slate-400">${escapeHtml(a.type)}${
                  isContinent ? ` · ${escapeHtml(resolveCountryName(a.country))}` : ''
                }</p>
              </div>
            </div>
            ${statusBadge}
          </div>

          <div class="text-[11px] text-slate-400 space-y-1">
            ${a.hubs ? `<div><span class="text-slate-500">Hubs:</span> <span class="text-slate-300">${escapeHtml(a.hubs)}</span></div>` : ''}
            ${a.fleet ? `<div><span class="text-slate-500">Network:</span> <span class="text-slate-300">${a.destinations} destinations · ${a.fleet} aircraft</span></div>` : ''}
            ${a.note ? `<div class="text-sky-300/90">${escapeHtml(a.note)}</div>` : ''}
          </div>

          ${
            a.active
              ? `<div class="pt-1">
                  <button type="button" data-quick-log-airline="${escapeHtml(
                    a.code
                  )}" class="w-full rounded-xl border border-slate-700 bg-slate-900/90 py-2 text-xs font-semibold text-slate-200 transition hover:border-sky-500/50 hover:text-white active:scale-95">
                    + Log ${escapeHtml(a.name)} Flight
                  </button>
                </div>`
              : ''
          }
        </div>`;
    })
    .join('');
}

const SCAN_REVIEW_LABELS: Record<ScanReviewReason, string> = {
  unusual_route: 'unusual route for this airline',
  airline_not_verified: 'airline not in verified list',
  airport_not_in_catalog: 'airport not in catalog',
  year_inferred: 'year not printed in email',
  ambiguous_date: 'day/month order unclear'
};

function scanAirportPlace(code: string): string {
  const ap = AIRPORTS[code];
  return ap
    ? escapeHtml(ap.city || ap.name)
    : `<span class="text-amber-300">${escapeHtml(code)} (not in airport list)</span>`;
}

/** Inline 3-letter box for fixing one flight's origin or destination code. */
function renderScanAirportInput(c: ScannedCandidate, field: 'from' | 'to'): string {
  const code = field === 'from' ? c.from : c.to;
  const ap = AIRPORTS[code];
  const label = `${field === 'from' ? 'Origin' : 'Destination'} airport code for ${c.flightNo} on ${c.date}`;
  return `<input type="text" inputmode="text" maxlength="3" autocomplete="off" autocapitalize="characters" spellcheck="false" data-scan-ap="${field}" data-scan-cid="${escapeHtml(
    c.cid
  )}" value="${escapeHtml(code)}" aria-label="${escapeHtml(label)}" title="${escapeHtml(
    ap ? `${ap.code} — ${ap.name}, ${ap.city}` : `${code} is not in the airport list`
  )} · tap to change" class="scan-ap-input w-12 rounded-md border ${
    ap ? 'border-slate-600' : 'border-amber-500/70'
  } bg-slate-950 px-1 py-1 text-center font-mono-code text-xs font-semibold uppercase text-sky-300 focus:border-sky-400 focus:bg-slate-900 focus:text-white focus:outline-none" />`;
}

function renderScanCandidateRow(c: ScannedCandidate): string {
  const paxNames = c.passengers && c.passengers.length > 0 ? c.passengers.join(', ') : '';
  const paxBadge =
    c.passengerMatchStatus === 'matched'
      ? `<span class="rounded-md bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">Passenger Matched${
          paxNames ? `: ${escapeHtml(paxNames)}` : ''
        }</span>`
      : c.passengerMatchStatus === 'unknown'
        ? '<span class="rounded-md bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">Passenger Unknown</span>'
        : c.passengerMatchStatus === 'mismatch'
          ? `<span class="rounded-md bg-orange-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-orange-300">Passenger: ${escapeHtml(
              paxNames || 'No Match'
            )}</span>`
          : paxNames
            ? `<span class="rounded-md bg-slate-800 px-1.5 py-0.5 text-[10px] font-medium text-slate-300">Pax: ${escapeHtml(
                paxNames
              )}</span>`
            : '';

  return `
    <label class="flex items-start gap-3 rounded-xl border ${
      c.isCancelled
        ? 'border-rose-500/35 bg-rose-500/10'
        : c.isDuplicate
          ? 'border-slate-700 bg-slate-900/50 opacity-75'
          : c.passengerMatchStatus === 'unknown' || c.passengerMatchStatus === 'mismatch'
            ? 'border-amber-500/35 bg-slate-900/85'
            : 'border-slate-700/80 bg-slate-900/90'
    } p-3 cursor-pointer">
      <input type="checkbox" data-scan-cid="${escapeHtml(c.cid)}" ${
        c.selected ? 'checked' : ''
      } class="scan-check mt-1 h-4 w-4 rounded border-slate-600 bg-slate-950 text-sky-500 focus:ring-sky-500" />
      <div class="flex-1 min-w-0">
        <div class="flex flex-wrap items-center gap-1.5">
          ${getAirlineSymbolSvg(c.airline, AIRLINES, 24)}
          <span class="font-mono-code text-xs font-bold text-white">${escapeHtml(c.flightNo)}</span>
          <span class="inline-flex items-center gap-1 font-mono-code text-xs font-semibold text-sky-300">${renderScanAirportInput(
            c,
            'from'
          )}<span aria-hidden="true">→</span>${renderScanAirportInput(c, 'to')}</span>
          <span class="rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
            c.status === 'upcoming' ? 'bg-amber-500/20 text-amber-300' : 'bg-sky-500/15 text-sky-300'
          }">${c.status === 'upcoming' ? 'Upcoming' : 'Past'}</span>
          ${paxBadge}
          ${
            c.isCancelled
              ? '<span class="rounded-md bg-rose-500/25 px-1.5 py-0.5 text-[10px] font-bold text-rose-200">Cancellation Detected</span>'
              : ''
          }
          ${
            c.isScheduleUpdate
              ? '<span class="rounded-md bg-indigo-500/25 px-1.5 py-0.5 text-[10px] font-bold text-indigo-200">Schedule Update</span>'
              : ''
          }
          ${
            c.reviewReasons && c.reviewReasons.length
              ? `<span class="rounded-md bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">Check before importing: ${escapeHtml(
                  c.reviewReasons.map((r) => SCAN_REVIEW_LABELS[r] || r).join(', ')
                )}</span>`
              : ''
          }
          ${
            c.originalRoute
              ? `<span class="rounded-md bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-sky-200">Airports edited · email said ${escapeHtml(
                  c.originalRoute.from
                )} → ${escapeHtml(c.originalRoute.to)}</span>`
              : ''
          }
          ${
            c.isDuplicate
              ? '<span class="rounded-md bg-slate-700 px-1.5 py-0.5 text-[10px] font-semibold text-slate-300">Already Logged</span>'
              : ''
          }
        </div>
        <div class="mt-1 text-[11px] text-slate-300">${scanAirportPlace(c.from)} → ${scanAirportPlace(c.to)}</div>
        <div class="mt-0.5 text-[11px] text-slate-400">
          ${formatDateShort(c.date)}${
            c.depTime ? ` · ${escapeHtml(c.depTime)}–${escapeHtml(c.arrTime)}` : ''
          }${c.pnr ? ` · PNR ${escapeHtml(c.pnr)}` : ''}${
            c.seat ? ` · Seat ${escapeHtml(c.seat)}` : ''
          } · Source: ${escapeHtml(c.source)}
        </div>
      </div>
    </label>`;
}

function renderScanResults(): void {
  const card = document.getElementById('scanResultsCard');
  const listEl = document.getElementById('scanResultsList');
  const metaEl = document.getElementById('scanResultsMeta');
  const importBtn = document.getElementById('importScannedBtn');
  if (!card || !listEl || !metaEl) return;

  if (state.scannedCandidates.length === 0) {
    card.classList.add('hidden');
    return;
  }

  card.classList.remove('hidden');
  const readyCount = state.scannedCandidates.filter((c) => c.selected).length;
  metaEl.textContent = `${state.scannedCandidates.length} flight${
    state.scannedCandidates.length === 1 ? '' : 's'
  } listed · ${readyCount} selected for import`;

  if (importBtn) {
    const span = importBtn.querySelector('span');
    if (span) span.textContent = readyCount > 0 ? `Import Selected (${readyCount})` : 'Import Selected';
  }
  const bulkCountEl = document.getElementById('scanBulkSelectedCount');
  if (bulkCountEl) bulkCountEl.textContent = `${readyCount} selected flight${readyCount === 1 ? '' : 's'}`;

  const paxFilterActive = Boolean(state.passengerFilter.enabled && state.passengerFilter.keyword.trim());
  const isUnmatchedActive = (c: ScannedCandidate) =>
    !c.isCancelled &&
    (c.passengerMatchStatus === 'unknown' || c.passengerMatchStatus === 'mismatch');
  const unmatchedList = paxFilterActive ? state.scannedCandidates.filter(isUnmatchedActive) : [];
  const primaryList = paxFilterActive
    ? state.scannedCandidates.filter((c) => !isUnmatchedActive(c))
    : state.scannedCandidates;

  let html = '';
  if (primaryList.length > 0) {
    html += primaryList.map(renderScanCandidateRow).join('');
  }
  if (unmatchedList.length > 0) {
    const allUnmatchedSelected = unmatchedList.every((c) => c.selected);
    html += `
      <div class="mt-3 rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 space-y-2" data-unmatched-passenger-section>
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div class="text-xs font-bold text-amber-300">Passenger Unknown or Didn't Match (${unmatchedList.length})</div>
            <p class="text-[11px] text-slate-400">Not auto-added because no passenger matched "${escapeHtml(
              state.passengerFilter.keyword.trim()
            )}". Select any to add manually.</p>
          </div>
          <button type="button" id="toggleSelectUnmatchedBtn" class="shrink-0 rounded-lg border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 text-[11px] font-semibold text-amber-200 hover:bg-amber-500/25 active:scale-95">
            ${allUnmatchedSelected ? 'Unselect All' : 'Select All'}
          </button>
        </div>
        <div class="space-y-2">
          ${unmatchedList.map(renderScanCandidateRow).join('')}
        </div>
      </div>`;
  }

  listEl.innerHTML = html;
}

function scanEditContext() {
  return { airports: AIRPORTS, existingFlights: state.flights };
}

/** Applies airport fixes the user imported before, so a re-scan doesn't offer the wrong route again. */
function prepareScanCandidates(list: ScannedCandidate[]): ScannedCandidate[] {
  return applySavedAirportCorrections(list, state.airportCorrections, scanEditContext());
}

/**
 * Re-renders the detected-flights list after an inline edit without losing the box the user moved to
 * (e.g. tabbing from From to To), since the edit commits on blur and the list is rebuilt.
 */
function rerenderScanResultsKeepingFocus(): void {
  window.setTimeout(() => {
    const active = document.activeElement as HTMLInputElement | null;
    const cid = active?.getAttribute('data-scan-cid');
    const field = active?.getAttribute('data-scan-ap') || (active?.classList.contains('scan-check') ? 'check' : '');
    renderScanResults();
    if (!cid || !field) return;
    const target = Array.from(
      document.querySelectorAll<HTMLInputElement>('#scanResultsList .scan-ap-input, #scanResultsList .scan-check')
    ).find(
      (el) =>
        el.getAttribute('data-scan-cid') === cid &&
        (el.getAttribute('data-scan-ap') || (el.classList.contains('scan-check') ? 'check' : '')) === field
    );
    if (target) {
      target.focus();
      if (field !== 'check') target.select();
    }
  }, 0);
}

/** Applies an airport edit to the detected flights and reports what happened. */
function editScannedAirports(
  edit: AirportEdit,
  targetCids: ReadonlySet<string> | null,
  selectEdited = false
): number {
  const outcome = applyAirportEdit(state.scannedCandidates, targetCids, edit, scanEditContext(), { selectEdited });
  state.scannedCandidates = outcome.candidates;
  const notes: string[] = [];
  if (outcome.sameAirport > 0) {
    notes.push(
      `${outcome.sameAirport} skipped: From and To would be the same airport`
    );
  }
  if (outcome.nowDuplicate > 0) {
    notes.push(`${outcome.nowDuplicate} already in your log`);
  }
  if (outcome.changed > 0 && outcome.unknownCodes.length > 0) {
    notes.push(`${outcome.unknownCodes.join(', ')} not in the airport list, double-check it`);
  }
  if (outcome.changed > 0) {
    showToast(
      `Updated airports on ${outcome.changed} flight${outcome.changed === 1 ? '' : 's'}${
        notes.length ? ` · ${notes.join(' · ')}` : ''
      }`
    );
  } else if (notes.length) {
    showToast(`Nothing changed · ${notes.join(' · ')}`);
  }
  return outcome.changed;
}

function renderConnectedAccounts(): void {
  const el = document.getElementById('connectedAccountsList');
  if (!el) return;
  if (state.connectedAccounts.length === 0) {
    el.innerHTML =
      '';
    return;
  }
  el.innerHTML = state.connectedAccounts
    .map(
      (acc) => `
      <div class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-900/90 px-3 py-2.5 text-xs">
        <div class="flex items-center gap-2.5 min-w-0">
          <span class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 font-mono-code font-bold text-xs">@</span>
          <div class="min-w-0">
            <div class="truncate font-semibold text-white">${escapeHtml(acc.email)}</div>
            <div class="text-[11px] text-slate-400">${escapeHtml(acc.provider)} · Synced ${escapeHtml(
        acc.lastSynced
      )} · ${acc.foundCount} flight${acc.foundCount === 1 ? '' : 's'}</div>
          </div>
        </div>
        <div class="flex items-center gap-1.5">
          <button type="button" data-rescan-account="${escapeHtml(
            acc.email
          )}" class="rounded-lg border border-sky-500/40 bg-sky-500/15 px-2.5 py-1 text-[11px] font-semibold text-sky-300 hover:bg-sky-500/25">Re-scan</button>
          <button type="button" data-remove-account="${escapeHtml(
            acc.email
          )}" aria-label="Disconnect ${escapeHtml(
        acc.email
      )}" class="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-slate-400 hover:text-rose-300">Remove</button>
        </div>
      </div>`
    )
    .join('');
}

function renderScanKeywords(): void {
  const tEl = document.getElementById('ticketKeywordsList');
  const aEl = document.getElementById('airlineKeywordsList');
  const badge = document.getElementById('keywordCountBadge');
  const preview = document.getElementById('activeQueryPreview');
  if (!tEl || !aEl) return;

  const renderChip = (group: 'tickets' | 'airlines', kw: string) => `
    <span class="inline-flex items-center gap-1 rounded-lg border ${
      group === 'tickets'
        ? 'border-indigo-500/35 bg-indigo-500/15 text-indigo-200'
        : 'border-sky-500/35 bg-sky-500/15 text-sky-200'
    } px-2 py-1 text-[11px] font-medium">
      <span>${escapeHtml(kw)}</span>
      <button type="button" data-del-kw-group="${group}" data-del-kw-val="${escapeHtml(
    kw
  )}" aria-label="Remove ${escapeHtml(
    kw
  )}" class="ml-0.5 rounded px-1 text-slate-300 hover:bg-slate-800/80 hover:text-rose-300 leading-none">×</button>
    </span>`;

  tEl.innerHTML = state.scanKeywords.tickets.length
    ? state.scanKeywords.tickets.map((kw) => renderChip('tickets', kw)).join('')
    : '<span class="text-[11px] text-slate-500 italic">No extra ticket keywords (built-in flight phrases are always searched)</span>';

  aEl.innerHTML = state.scanKeywords.airlines.length
    ? state.scanKeywords.airlines.map((kw) => renderChip('airlines', kw)).join('')
    : '<span class="text-[11px] text-slate-500 italic">No airline/OTA keywords (optional: names only add extra matches)</span>';

  if (badge) badge.textContent = String(state.scanKeywords.tickets.length + state.scanKeywords.airlines.length);
  if (preview) preview.textContent = buildGmailFlightQuery(state.scanKeywords);
}

function addScanKeyword(): void {
  const input = document.getElementById('newKeywordInput') as HTMLInputElement | null;
  const groupSel = document.getElementById('newKeywordGroup') as HTMLSelectElement | null;
  if (!input || !groupSel) return;
  const group = groupSel.value === 'tickets' ? 'tickets' : 'airlines';
  const val = input.value.trim().replace(/"/g, '');
  if (!val) {
    showToast('Enter a keyword to add');
    return;
  }
  const exists = state.scanKeywords[group].some((k) => k.toLowerCase() === val.toLowerCase());
  if (exists) {
    showToast(`"${val}" is already in your scan keywords`);
    return;
  }
  state.scanKeywords[group].push(val);
  saveScanKeywords();
  renderScanKeywords();
  input.value = '';
  showToast(`Added "${val}" to scan keywords`);
}

function setScanProgress(visible: boolean, text = '', pct = 0): void {
  const box = document.getElementById('autoScanProgressBox');
  if (!box) return;
  if (!visible) {
    box.classList.add('hidden');
    return;
  }
  box.classList.remove('hidden');
  const txtEl = document.getElementById('autoScanStatusText');
  const cntEl = document.getElementById('autoScanCountText');
  const barEl = document.getElementById('autoScanProgressBar') as HTMLElement | null;
  if (txtEl) txtEl.textContent = text;
  if (cntEl) cntEl.textContent = `${pct}%`;
  if (barEl) barEl.style.width = `${Math.max(4, Math.min(100, pct))}%`;
}

/**
 * Adds or updates a flight from a scan candidate. Airline markup and boarding passes are
 * authoritative, and a flight the user ticked and imported themselves is confirmed by them; both are
 * stored as verified so the automatic clean-up never removes them.
 */
function applyScannedCandidate(c: ScannedCandidate, userConfirmed = false): 'added' | 'updated' {
  const verified = userConfirmed || c.evidence === 'structured' || c.evidence === 'boarding_pass';
  if (c.updateExistingId) {
    const ex = state.flights.find((x) => x.id === c.updateExistingId);
    if (ex) {
      ex.date = c.date || ex.date;
      if (c.depTime) ex.depTime = c.depTime;
      if (c.arrTime) ex.arrTime = c.arrTime;
      if (c.seat) ex.seat = c.seat;
      if (c.pnr && !ex.pnr) ex.pnr = c.pnr;
      if (verified) ex.verified = true;
      ex.status = ex.date > state.todayIso ? 'upcoming' : 'past';
      return 'updated';
    }
  }
  const existingExact = state.flights.find(
    (x) =>
      x.flightNo.trim().toUpperCase() === c.flightNo.trim().toUpperCase() &&
      x.date === c.date &&
      x.from === c.from &&
      x.to === c.to
  );
  if (existingExact) {
    if (c.depTime && !existingExact.depTime) existingExact.depTime = c.depTime;
    if (c.arrTime && !existingExact.arrTime) existingExact.arrTime = c.arrTime;
    if (c.seat && !existingExact.seat) existingExact.seat = c.seat;
    if (c.pnr && !existingExact.pnr) existingExact.pnr = c.pnr;
    if (verified) existingExact.verified = true;
    return 'updated';
  }
  state.flights.push({
    id: `f_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    date: c.date,
    airline: c.airline,
    flightNo: c.flightNo,
    from: c.from,
    to: c.to,
    depTime: c.depTime,
    arrTime: c.arrTime,
    pnr: c.pnr,
    seat: c.seat,
    cabin: normalizeCabin(c.cabin),
    aircraft: '',
    operatingAirline: '',
    status: c.status,
    source: 'scan',
    ...(verified ? { verified: true } : {})
  });
  return 'added';
}

function commitAutoScannedResults(
  accountEmail: string,
  candidates: ScannedCandidate[],
  providerLabel: string
): void {
  candidates = prepareScanCandidates(candidates);
  const autoLogEl = document.getElementById('autoLogToggle') as HTMLInputElement | null;
  const autoLog = autoLogEl ? autoLogEl.checked : true;
  const paxFilterActive = Boolean(state.passengerFilter.enabled && state.passengerFilter.keyword.trim());

  const validNew = candidates.filter(
    (c) =>
      !c.isCancelled &&
      !c.isDuplicate &&
      !(c.reviewReasons && c.reviewReasons.length) &&
      (!paxFilterActive || c.passengerMatchStatus === 'matched')
  );
  const reviewCount = candidates.filter(
    (c) => !c.isCancelled && !c.isDuplicate && c.reviewReasons && c.reviewReasons.length
  ).length;
  const validSet = new Set(validNew.map((c) => c.cid));
  const unmatchedCount = paxFilterActive
    ? candidates.filter(
        (c) =>
          !c.isCancelled &&
          (c.passengerMatchStatus === 'unknown' || c.passengerMatchStatus === 'mismatch')
      ).length
    : 0;

  const existingIdx = state.connectedAccounts.findIndex(
    (a) => a.email.toLowerCase() === accountEmail.toLowerCase()
  );
  const rec: ConnectedAccount = {
    email: accountEmail,
    provider: providerLabel,
    lastSynced: state.todayIso,
    foundCount: validNew.length
  };
  if (existingIdx >= 0) state.connectedAccounts[existingIdx] = rec;
  else state.connectedAccounts.push(rec);
  saveAccounts();
  renderConnectedAccounts();

  if (autoLog && validNew.length > 0) {
    let added = 0;
    let updated = 0;
    validNew.forEach((c) => {
      if (applyScannedCandidate(c) === 'updated') updated++;
      else added++;
    });
    refreshAll();
    state.scannedCandidates = candidates.filter((c) => !validSet.has(c.cid));
    renderScanResults();
    const unmatchedNote =
      (unmatchedCount > 0 ? ` · ${unmatchedCount} awaiting passenger review` : '') +
      (reviewCount > 0 ? ` · ${reviewCount} need your review` : '');
    showToast(
      `Auto-synced ${accountEmail}: ${added} added${updated ? `, ${updated} schedule updated` : ''}${unmatchedNote}!`
    );
  } else {
    state.scannedCandidates = candidates;
    renderScanResults();
    if (paxFilterActive && unmatchedCount > 0 && validNew.length === 0) {
      showToast(
        `Scanned ${accountEmail}: 0 matched "${state.passengerFilter.keyword.trim()}" · ${unmatchedCount} listed for manual selection`
      );
    } else {
      showToast(
        `Scanned ${accountEmail}: found ${candidates.length} flight email${
          candidates.length === 1 ? '' : 's'
        }`
      );
    }
  }
}

// ======================================================================= account & Google sign-in

const GMAIL_SCOPE = SCOPES.gmailRead;

/**
 * The OAuth client for a Gmail request: the signed-in account's own key for its own Gmail, else
 * StubAtlas's shared client while the owner keeps shared Gmail on (see auth/gmailAccess.ts).
 */
function gmailClientFor(otherAccount: boolean): GmailClientChoice | null {
  return pickGmailClient({
    ownKey: getSession() ? state.ownGmailKey : null,
    sharedClientId: GOOGLE_CLIENT_ID,
    sharedOn: isSharedGmailEnabled(),
    otherAccount
  });
}

/** An error from a request made with the person's own key, in words that say what to fix; null otherwise. */
function ownKeyProblemText(err: unknown, client: GmailClientChoice | null): string | null {
  if (!client?.own) return null;
  if (err instanceof GmailForbiddenError) return describeOwnKeyProblem('gmail_forbidden');
  return err instanceof AuthError ? describeOwnKeyProblem(err.code) : null;
}

/** Google often shows a key's setup errors in its own window; closing it is all the app hears. */
function ownKeyPopupClosedHint(client: GmailClientChoice | null): void {
  if (client?.own) showToast('Google’s window closed. If it showed an error, see “Something went wrong?” under Use your own Google key.');
}

function goToTab(tab: typeof state.activeTab): void {
  document.querySelector<HTMLButtonElement>(`.nav-btn[data-tab="${tab}"]`)?.click();
}

/** Re-reads everything stored for the current account (after signing in or out) and redraws. */
async function reloadUserState(): Promise<void> {
  await loadUserState();
  state.scannedCandidates = [];
  state.ambiguousGroups = [];
  state.selectedDuplicateIds.clear();
  state.seenGroupIds.clear();
  state.mapAirlineFilter = null;
  state.mapYearFilter = null;
  state.mapFilter = 'all';
  styleMapStatusButtons();
  syncPassengerFilterInputs();
  renderScanResults();
  renderConnectedAccounts();
  renderScanKeywords();
  refreshAll({ skipDupCheck: true });
  renderDuplicateReview();
  scheduleBackgroundDuplicateCheck();
}

function initialOf(s: { name?: string; email: string }): string {
  return escapeHtml((s.name || s.email || '?').trim().charAt(0).toUpperCase() || '?');
}

function avatarHtml(s: Session, sizeClass: string): string {
  const fallback = `<span class="flex ${sizeClass} shrink-0 items-center justify-center rounded-full bg-sky-500/20 text-sm font-bold text-sky-200">${initialOf(s)}</span>`;
  if (!s.picture) return fallback;
  return `<img src="${escapeHtml(s.picture)}" alt="" referrerpolicy="no-referrer" data-avatar-fallback="${initialOf(s)}" class="${sizeClass} shrink-0 rounded-full object-cover" />`;
}

/** Google profile photos occasionally fail to load; show the initial instead. */
function wireAvatarFallbacks(root: ParentNode): void {
  root.querySelectorAll<HTMLImageElement>('img[data-avatar-fallback]').forEach((img) => {
    img.addEventListener(
      'error',
      () => {
        const span = document.createElement('span');
        span.className = `${img.className} flex items-center justify-center bg-sky-500/20 text-sm font-bold text-sky-200`;
        span.textContent = img.getAttribute('data-avatar-fallback') || '?';
        img.replaceWith(span);
      },
      { once: true }
    );
  });
}

function renderHeaderAccountButton(): void {
  const btn = document.getElementById('accountBtn');
  if (!btn) return;
  const s = getSession();
  if (s) {
    btn.setAttribute('aria-label', `Account: ${s.email}`);
    btn.className =
      'inline-flex h-9 w-9 items-center justify-center overflow-hidden rounded-full border border-slate-700/80 bg-slate-900/90 transition hover:border-sky-500/60 active:scale-95';
    btn.innerHTML = avatarHtml(s, 'h-8 w-8');
    wireAvatarFallbacks(btn);
  } else {
    btn.setAttribute('aria-label', 'Sign in');
    btn.className =
      'inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-slate-700/80 bg-slate-900/90 px-2.5 text-xs font-semibold text-slate-200 transition hover:border-sky-500/50 hover:text-white active:scale-95';
    btn.innerHTML = '<i data-lucide="log-in" class="h-4 w-4"></i><span class="hidden sm:inline">Sign in</span>';
    createIcons({ icons: APP_ICONS });
  }
}

const BTN_PRIMARY =
  'inline-flex items-center justify-center gap-1.5 rounded-xl bg-sky-500 px-3.5 py-2.5 text-xs font-bold text-slate-950 shadow-md shadow-sky-500/20 transition hover:bg-sky-400 active:scale-95';
const BTN_SECONDARY =
  'inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2.5 text-xs font-semibold text-slate-200 transition hover:border-sky-500/50 hover:text-white active:scale-95';

function renderAccountSection(): void {
  const el = document.getElementById('accountSection');
  if (!el) return;
  const s = getSession();
  if (!s) {
    el.innerHTML = isGoogleSignInConfigured()
      ? `<div class="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5 space-y-3">
          <p class="text-xs text-slate-300">You're using StubAtlas without an account. Sign in to find flights in Gmail automatically and keep your flights separate from anyone else using this device.</p>
          <button type="button" data-account-action="signin" class="${BTN_PRIMARY} w-full"><i data-lucide="log-in" class="h-4 w-4"></i><span>Continue with Google</span></button>
        </div>`
      : `<div class="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5 text-xs text-slate-400">Sign-up with Google isn't switched on for this site yet, so your flights are saved on this device only.</div>`;
    createIcons({ icons: APP_ICONS });
    return;
  }
  const client = gmailClientFor(false);
  const gmailOn = Boolean(client) && s.gmail === 'allowed';
  const gmailStatus = !client ? 'Needs your own Google key' : gmailOn ? `On · read-only${client.own ? ' · your key' : ''}` : 'Off';
  const gmailAction = !client ? 'own-key' : gmailOn ? 'scan' : 'allow-gmail';
  const gmailLabel = !client ? 'Set up' : gmailOn ? 'Scan now' : 'Turn on';
  el.innerHTML = `
    <div class="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5 space-y-3">
      <div class="flex items-center gap-3 min-w-0">
        ${avatarHtml(s, 'h-10 w-10')}
        <div class="min-w-0">
          <div class="truncate text-sm font-semibold text-white">${escapeHtml(s.name || s.email)}</div>
          <div class="truncate text-xs text-slate-400">${escapeHtml(s.email)}</div>
        </div>
      </div>
      <div class="flex items-center justify-between gap-3 rounded-lg border border-slate-800 bg-slate-900/80 px-3 py-2.5">
        <div class="min-w-0">
          <div class="text-xs font-semibold text-white">Find flights in Gmail</div>
          <div class="text-[11px] ${gmailOn ? 'text-emerald-300' : 'text-slate-400'}">${gmailStatus}</div>
        </div>
        <button type="button" data-account-action="${gmailAction}" class="${gmailOn ? BTN_SECONDARY : BTN_PRIMARY} shrink-0 !py-2">${gmailLabel}</button>
      </div>
      <div class="flex flex-wrap gap-x-4 gap-y-1.5 px-1 text-[11px] text-slate-400">
        ${gmailOn ? '<button type="button" data-account-action="gmail-off" class="underline decoration-slate-700 underline-offset-2 hover:text-white">Turn off Gmail access</button>' : ''}
        <button type="button" data-account-action="own-key" class="inline-flex items-center gap-1 underline decoration-slate-700 underline-offset-2 hover:text-white"><i data-lucide="key-round" class="h-3 w-3"></i>${state.ownGmailKey ? 'Your own Google key: on' : 'Use my own Google key'}</button>
        <a href="https://myaccount.google.com/connections" target="_blank" rel="noopener noreferrer" class="underline decoration-slate-700 underline-offset-2 hover:text-white">Manage access in your Google Account</a>
      </div>
      <button type="button" data-account-action="signout" class="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 py-2.5 text-xs font-semibold text-rose-300 transition hover:bg-rose-500/20 active:scale-95"><i data-lucide="log-out" class="h-4 w-4"></i><span>Sign out</span></button>
    </div>`;
  createIcons({ icons: APP_ICONS });
  wireAvatarFallbacks(el);
}

function renderGmailConnectPanel(): void {
  const el = document.getElementById('gmailConnectPanel');
  if (!el) return;
  if (!isGoogleSignInConfigured()) {
    el.innerHTML =
      '<div class="rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-xs text-slate-400">Gmail scanning needs Google sign-in, which isn\'t switched on for this site yet. Upload .eml or PDF files below instead.</div>';
    return;
  }
  const s = getSession();
  const client = s ? gmailClientFor(false) : null;
  const otherButton = (label: string) =>
    gmailClientFor(true)
      ? `<button type="button" data-account-action="scan-other" class="${BTN_SECONDARY}"><i data-lucide="user-plus" class="h-4 w-4"></i><span>${label}</span></button>`
      : '';
  const ownKeyLine = client?.own
    ? '<p class="flex items-center gap-1.5 text-[11px] text-slate-400"><i data-lucide="key-round" class="h-3.5 w-3.5 text-sky-400"></i><span>Using your own Google key. <button type="button" data-account-action="own-key" class="underline underline-offset-2 hover:text-white">Manage</button></span></p>'
    : '';
  let html: string;
  if (s && !client) {
    html = `<div class="rounded-xl border border-sky-500/25 bg-sky-500/10 p-3.5 space-y-3">
        <p class="text-xs text-slate-200">To read <strong class="font-semibold text-white">${escapeHtml(s.email)}</strong>, StubAtlas uses your own free Google key. Making one takes about 10 minutes, once.</p>
        <div class="flex flex-col gap-2 sm:flex-row">
          <button type="button" data-account-action="own-key" class="${BTN_PRIMARY} flex-1"><i data-lucide="key-round" class="h-4 w-4"></i><span>Set up my Google key</span></button>
          <button type="button" data-account-action="import-export" class="${BTN_SECONDARY}"><i data-lucide="upload" class="h-4 w-4"></i><span>Import a Gmail export</span></button>
        </div>
      </div>`;
  } else if (!s) {
    html = `<div class="rounded-xl border border-sky-500/25 bg-sky-500/10 p-3.5 space-y-3">
        <p class="text-xs text-slate-200">Sign in with Google and StubAtlas finds every flight booking in your Gmail.</p>
        <button type="button" data-account-action="signin" class="${BTN_PRIMARY} w-full sm:w-auto"><i data-lucide="log-in" class="h-4 w-4"></i><span>Continue with Google</span></button>
      </div>`;
  } else if (s.gmail === 'allowed') {
    html = `<div class="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5 space-y-3">
        <div class="flex items-center gap-2 text-xs text-slate-300 min-w-0"><i data-lucide="circle-check" class="h-4 w-4 shrink-0 text-emerald-400"></i><span class="truncate">Read-only access to <strong class="font-semibold text-white">${escapeHtml(s.email)}</strong></span></div>
        <div class="flex flex-col gap-2 sm:flex-row">
          <button type="button" data-account-action="scan" class="${BTN_PRIMARY} flex-1"><i data-lucide="mail-search" class="h-4 w-4"></i><span>Scan Gmail now</span></button>
          ${otherButton('Scan another Gmail account')}
        </div>
        ${ownKeyLine}
      </div>`;
  } else {
    html = `<div class="rounded-xl border border-sky-500/25 bg-sky-500/10 p-3.5 space-y-3">
        <p class="text-xs text-slate-200">Let StubAtlas read flight emails in <strong class="font-semibold text-white">${escapeHtml(s.email)}</strong>. Read-only, on this device.</p>
        <div class="flex flex-col gap-2 sm:flex-row">
          <button type="button" data-account-action="allow-gmail" class="${BTN_PRIMARY} flex-1"><i data-lucide="mail-check" class="h-4 w-4"></i><span>Allow &amp; find my flights</span></button>
          ${otherButton('Use another Gmail account')}
        </div>
        ${ownKeyLine}
      </div>`;
  }
  el.innerHTML = html;
  createIcons({ icons: APP_ICONS });
}

function renderAccountUi(): void {
  renderHeaderAccountButton();
  renderAccountSection();
  renderGmailConnectPanel();
}

// ---------------------------------------------------------------- welcome screen

type GateStep = 'welcome' | 'gmail' | 'busy';

function setNote(id: string, html: string | null): void {
  const el = document.getElementById(id);
  if (!el) return;
  if (html) {
    el.innerHTML = html;
    el.classList.remove('hidden');
  } else {
    el.innerHTML = '';
    el.classList.add('hidden');
  }
}

function showGate(step: GateStep, busyText = 'Signing you in…'): void {
  const gate = document.getElementById('authGate');
  if (!gate) return;
  const wasHidden = gate.classList.contains('hidden');
  gate.classList.remove('hidden');
  document.body.classList.add('overflow-hidden');
  (['welcome', 'gmail', 'busy'] as GateStep[]).forEach((st) => {
    const id = st === 'welcome' ? 'authStepWelcome' : st === 'gmail' ? 'authStepGmail' : 'authStepBusy';
    document.getElementById(id)?.classList.toggle('hidden', st !== step);
  });
  if (step === 'busy') {
    const t = document.getElementById('authBusyText');
    if (t) t.textContent = busyText;
    return;
  }
  if (step === 'welcome') {
    resetButton('googleSignInBtn');
    const configured = isGoogleSignInConfigured();
    // the sign-up button is always shown; it is only greyed out while Google sign-in is off
    const googleBtn = document.getElementById('googleSignInBtn') as HTMLButtonElement | null;
    if (googleBtn) {
      googleBtn.disabled = !configured;
      googleBtn.classList.toggle('!cursor-not-allowed', !configured);
    }
    const inApp = inAppBrowserName();
    if (!configured) {
      setNote(
        'authGateNote',
        'Sign-up with Google isn\'t switched on for this site yet (the site owner still needs to add a Google Client ID). Until then you can use StubAtlas without an account; your flights are saved on this device.'
      );
    } else if (inApp) {
      setNote(
        'authGateNote',
        `Google doesn't allow sign-in inside ${escapeHtml(inApp)}'s built-in browser. Open this page in Safari or Chrome (use the menu and choose <strong>Open in browser</strong>), or <button type="button" data-copy-link class="font-semibold underline">copy the link</button>.`
      );
    } else if (wasHidden) {
      setNote('authGateNote', null);
    }
  }
  if (step === 'gmail') {
    resetButton('allowGmailBtn');
    const s = getSession();
    const hello = document.getElementById('authGmailHello');
    const email = document.getElementById('authGmailEmail');
    const avatar = document.getElementById('authGmailAvatar');
    if (s) {
      if (hello) hello.textContent = `Welcome${s.givenName ? `, ${s.givenName}` : ''}`;
      if (email) email.textContent = s.email;
      if (avatar) {
        avatar.innerHTML = avatarHtml(s, 'h-11 w-11');
        wireAvatarFallbacks(avatar);
      }
    }
    if (wasHidden) setNote('authGmailNote', null);
  }
  // screen readers start at the step's heading; no focus ring appears on a button nobody pressed
  const titleId = step === 'welcome' ? 'authGateTitle' : 'authGmailTitle';
  gate.setAttribute('aria-labelledby', titleId);
  window.setTimeout(() => document.getElementById(titleId)?.focus({ preventScroll: true }), 30);
}

function hideGate(): void {
  document.getElementById('authGate')?.classList.add('hidden');
  document.body.classList.remove('overflow-hidden');
}

/** First visit: welcome screen. Signed in but never asked about Gmail: the permission step. */
function showGateIfNeeded(): void {
  const s = getSession();
  if (!s) {
    if (!isGuest()) showGate('welcome');
    else hideGate();
  } else if (!s.gmail && gmailClientFor(false)) {
    showGate('gmail');
  } else {
    hideGate();
  }
}

const buttonLabels = new Map<string, string>();

function setButtonWaiting(id: string, text: string): void {
  const btn = document.getElementById(id) as HTMLButtonElement | null;
  if (!btn) return;
  const label = btn.querySelector('span:last-child');
  if (label && !buttonLabels.has(id)) buttonLabels.set(id, label.textContent || '');
  if (label) label.textContent = text;
  btn.disabled = true;
}

function resetButton(id: string): void {
  const btn = document.getElementById(id) as HTMLButtonElement | null;
  if (!btn) return;
  const label = btn.querySelector('span:last-child');
  if (label && buttonLabels.has(id)) label.textContent = buttonLabels.get(id) || '';
  btn.disabled = false;
}

function authErrorText(err: unknown): string {
  return err instanceof AuthError ? err.message : 'Google sign-in did not finish.';
}

// ---------------------------------------------------------------- sign up / sign in

/** Tap on "Continue with Google". Must stay synchronous up to requestGoogleAccess (popup rules). */
function startSignIn(): void {
  if (!isGoogleSignInConfigured()) {
    showGate('welcome');
    return;
  }
  showGate('welcome');
  setNote('authGateNote', null);
  setButtonWaiting('googleSignInBtn', 'Waiting for Google…');
  requestGoogleAccess({ intent: 'signin', scopes: SCOPES.identity, prompt: 'select_account' })
    .then((token) => completeSignIn(token))
    .catch((err) => {
      showGate('welcome');
      resetButton('googleSignInBtn');
      if (!(err instanceof AuthError && err.code === 'popup_closed')) setNote('authGateNote', escapeHtml(authErrorText(err)));
    });
}

async function completeSignIn(token: GrantedToken): Promise<void> {
  showGate('busy', 'Signing you in…');
  let profile;
  try {
    profile = await fetchGoogleProfile(token.accessToken);
  } catch (err) {
    showGate('welcome');
    setNote('authGateNote', escapeHtml(authErrorText(err)));
    return;
  }
  token.loginHint = profile.email.toLowerCase();

  // anything saved on this device without an account becomes this account's (sign-up keeps it)
  await adoptDeviceDataInto(profile.sub);
  setStorageAccount(profile.sub);
  const priorChoice = readLocalString(STORAGE_KEYS.GMAIL_CHOICE);
  const gmailGranted = hasScope(token.scopes, GMAIL_SCOPE);
  const session: Session = {
    ...profile,
    signedInAt: new Date().toISOString(),
    gmail: gmailGranted ? 'allowed' : priorChoice === 'declined' ? 'declined' : undefined
  };
  saveSession(session);
  setGuest(false);
  await reloadUserState();
  if (!state.passengerFilter.keyword.trim() && profile.name) {
    // used to tell the user's own tickets from ones booked for others; the filter stays off
    state.passengerFilter.keyword = profile.name;
    savePassengerFilter();
    syncPassengerFilterInputs();
  }
  renderAccountUi();
  if (!session.gmail && gmailClientFor(false)) {
    showGate('gmail');
  } else {
    hideGate();
    showToast(`Signed in as ${profile.email}`);
  }
}

/** Tap on "Allow & find my flights". */
function startGmailAllow(): void {
  const s = getSession();
  if (!s) {
    startSignIn();
    return;
  }
  const client = gmailClientFor(false);
  if (!client) {
    hideGate();
    openOwnKeyModal();
    return;
  }
  const inGate = !document.getElementById('authGate')?.classList.contains('hidden');
  if (inGate) {
    setNote('authGmailNote', null);
    setButtonWaiting('allowGmailBtn', 'Waiting for Google…');
  }
  requestGoogleAccess({ intent: 'gmail-allow', scopes: [GMAIL_SCOPE], loginHint: s.email, clientId: client.clientId })
    .then((token) => afterGmailGranted(token))
    .catch((err) => {
      const closed = err instanceof AuthError && err.code === 'popup_closed';
      if (closed) ownKeyPopupClosedHint(client);
      const keyProblem = ownKeyProblemText(err, client);
      if (inGate) {
        resetButton('allowGmailBtn');
        if (!closed) setNote('authGmailNote', importInsteadNoteHtml(keyProblem || authErrorText(err)));
      } else if (keyProblem) {
        openOwnKeyModal(keyProblem);
      } else if (!closed) {
        openFileImport(withImportHint(authErrorText(err)));
      }
    });
}

function afterGmailGranted(token: GrantedToken): void {
  if (!hasScope(token.scopes, GMAIL_SCOPE)) {
    const msg = 'Gmail access was not granted. Tick the Gmail box on Google’s screen to let StubAtlas find your flights.';
    if (!document.getElementById('authGate')?.classList.contains('hidden')) {
      showGate('gmail');
      setNote('authGmailNote', importInsteadNoteHtml(msg));
    } else {
      openFileImport(withImportHint(msg));
    }
    return;
  }
  updateSession({ gmail: 'allowed' });
  writeLocalString(STORAGE_KEYS.GMAIL_CHOICE, 'allowed');
  hideGate();
  renderAccountUi();
  goToTab('scanner');
  void runGmailScanWithToken(token);
}

function skipGmail(): void {
  updateSession({ gmail: 'declined' });
  writeLocalString(STORAGE_KEYS.GMAIL_CHOICE, 'declined');
  hideGate();
  renderAccountUi();
  showToast('You can find flights in Gmail any time from Scan Email');
}

const IMPORT_INSTEAD_HINT = 'You can also import a Gmail export instead.';

/** An error message followed by the hint that a Gmail export can be imported without Gmail access. */
function withImportHint(msg: string): string {
  const text = msg.trim();
  return `${text}${/[.!?]$/.test(text) ? '' : '.'} ${IMPORT_INSTEAD_HINT}`;
}

/** The same, for the permission step's note: the hint is a button that opens the import card. */
function importInsteadNoteHtml(msg: string): string {
  const text = msg.trim();
  return `${escapeHtml(`${text}${/[.!?]$/.test(text) ? '' : '.'}`)} <button type="button" data-import-instead class="font-semibold underline">${IMPORT_INSTEAD_HINT}</button>`;
}

/** Shows the Scan tab's import card (Gmail export, saved emails, PDFs), opened and in view. */
function openFileImport(note?: string): void {
  goToTab('scanner');
  document.getElementById('manualFallbackBody')?.classList.remove('hidden');
  document.getElementById('toggleManualFallbackBtn')?.setAttribute('aria-expanded', 'true');
  window.setTimeout(() => {
    document.getElementById('fileImportCard')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, 60);
  if (note) showToast(note);
}

/** Leaves the permission step without Gmail access and opens the import card. */
function importInsteadOfGmail(): void {
  skipGmail();
  openFileImport();
}

/** Withdraws Gmail permission: stops scanning and removes StubAtlas's access at Google when this tab can. */
async function turnOffGmail(): Promise<void> {
  const removedAtGoogle = hasLiveTokens();
  await revokeAllTokens();
  updateSession({ gmail: 'declined' });
  writeLocalString(STORAGE_KEYS.GMAIL_CHOICE, 'declined');
  renderAccountUi();
  showToast(
    removedAtGoogle
      ? 'Gmail access turned off and removed from your Google account'
      : 'Gmail access turned off. To remove it at Google too, use “Manage access in your Google Account”.'
  );
}

function continueAsGuest(): void {
  setGuest(true);
  hideGate();
  renderAccountUi();
}

// ---------------------------------------------------------------- Gmail scan

/** Scans the signed-in Gmail (or `loginHint`'s); `other` lets the user pick any account. */
function scanGmail(loginHint = '', other = false): void {
  const s = getSession();
  const hint = (other ? '' : loginHint || s?.email || '').toLowerCase();
  const otherAccount = other || Boolean(s && hint && hint !== s.email.toLowerCase());
  const client = gmailClientFor(otherAccount);
  if (!client) {
    if (otherAccount) openFileImport('Scanning another Gmail account needs a key made with that account. You can import its Gmail export instead.');
    else openOwnKeyModal();
    return;
  }
  const cached = hint ? cachedToken(GMAIL_SCOPE, hint, client.clientId) : null;
  if (cached) {
    void runGmailScanWithToken(cached);
    return;
  }
  requestGoogleAccess({
    intent: other ? 'gmail-scan-other' : 'gmail-scan',
    scopes: [GMAIL_SCOPE],
    loginHint: hint || undefined,
    prompt: other ? 'select_account' : undefined,
    clientId: client.clientId
  })
    .then((token) => {
      if (!hasScope(token.scopes, GMAIL_SCOPE)) {
        openFileImport(withImportHint('Gmail access was not granted'));
        return;
      }
      if (!other && s && token.loginHint === s.email.toLowerCase() && s.gmail !== 'allowed') {
        updateSession({ gmail: 'allowed' });
        writeLocalString(STORAGE_KEYS.GMAIL_CHOICE, 'allowed');
        renderAccountUi();
      }
      void runGmailScanWithToken(token);
    })
    .catch((err) => {
      const keyProblem = ownKeyProblemText(err, client);
      if (keyProblem) openOwnKeyModal(keyProblem);
      else if (err instanceof AuthError && err.code === 'popup_closed') ownKeyPopupClosedHint(client);
      else openFileImport(withImportHint(authErrorText(err)));
    });
}

/** One Gmail scan or file import at a time. */
let scanInProgress = false;

async function runGmailScanWithToken(token: GrantedToken): Promise<void> {
  if (scanInProgress) {
    showToast('A scan is already running. Wait for it to finish.');
    return;
  }
  scanInProgress = true;
  try {
    const rangeSel = document.getElementById('scanRangeSelect') as HTMLSelectElement | null;
    const scanPdfToggle = document.getElementById('scanPdfToggle') as HTMLInputElement | null;
    const incToggle = document.getElementById('incrementalScanToggle') as HTMLInputElement | null;

    setScanProgress(true, 'Loading worldwide airport & airline catalog...', 5);
    await waitForCatalogs();
    const { email, candidates, stats } = await executeLiveGmailScan({
      accessToken: token.accessToken,
      scanRange: (rangeSel?.value as 'all' | '3y' | '1y') || 'all',
      scanPdfs: scanPdfToggle ? scanPdfToggle.checked : true,
      incremental: incToggle ? incToggle.checked : true,
      keywords: state.scanKeywords,
      passengerFilter: state.passengerFilter,
      existingFlights: state.flights,
      airports: AIRPORTS,
      airlines: AIRLINES,
      onProgress: setScanProgress
    });
    window.setTimeout(() => setScanProgress(false), 1200);
    commitAutoScannedResults(email, candidates, 'Gmail');
    if (stats.authExpired) {
      forgetToken(token.accessToken);
      window.setTimeout(() => {
        showToast(
          `Google access expired after ${stats.scanned.toLocaleString()} emails. Progress is saved — tap Scan again to continue where it stopped.`
        );
      }, 2600);
    } else if (stats.failed > 0) {
      window.setTimeout(() => {
        showToast(`${stats.matched.toLocaleString()} emails checked · ${stats.failed} could not be read (will retry next scan)`);
      }, 2600);
    }
  } catch (err) {
    setScanProgress(false);
    forgetToken(token.accessToken);
    const own = Boolean(token.clientId && token.clientId !== GOOGLE_CLIENT_ID);
    const keyProblem = ownKeyProblemText(err, own ? { clientId: token.clientId as string, own } : null);
    if (keyProblem) {
      openOwnKeyModal(keyProblem);
      return;
    }
    const msg = err instanceof Error ? err.message : 'Gmail could not be read';
    openFileImport(withImportHint(`Gmail scan error: ${msg}`));
  } finally {
    scanInProgress = false;
  }
}

// ---------------------------------------------------------------- Google Drive backup

function driveSync(mode: 'backup' | 'restore'): void {
  const s = getSession();
  const hint = (s?.email || '').toLowerCase();
  const cached = hint ? cachedToken(SCOPES.driveAppData, hint) : null;
  if (cached) {
    void runDriveSync(mode, cached);
    return;
  }
  if (!isGoogleSignInConfigured()) {
    showToast('Sign-in with Google isn’t switched on for this site yet');
    return;
  }
  requestGoogleAccess({
    intent: mode === 'backup' ? 'drive-backup' : 'drive-restore',
    scopes: [SCOPES.driveAppData],
    loginHint: hint || undefined
  })
    .then((token) => runDriveSync(mode, token))
    .catch((err) => {
      if (!(err instanceof AuthError && err.code === 'popup_closed')) showToast(authErrorText(err));
    });
}

async function runDriveSync(mode: 'backup' | 'restore', token: GrantedToken): Promise<void> {
  if (!hasScope(token.scopes, SCOPES.driveAppData)) {
    showToast('Google Drive access was not granted');
    return;
  }
  try {
    const result = await runDriveAppDataSync(mode, token.accessToken, state.flights, state.scanKeywords);
    if (mode === 'restore' && result.restoredFlights) {
      state.flights = result.restoredFlights;
      if (result.restoredKeywords) {
        state.scanKeywords = result.restoredKeywords;
        saveScanKeywords();
        renderScanKeywords();
      }
      refreshAll();
      closeSettingsModal();
      showToast(`Restored ${result.count} flights from Google Drive!`);
    } else {
      showToast(`Backed up ${result.count} flights privately to Google Drive!`);
    }
  } catch (err) {
    forgetToken(token.accessToken);
    const msg = err instanceof Error ? err.message : 'Drive sync error';
    showToast(`Drive sync error: ${msg}`);
  }
}

// ---------------------------------------------------------------- sign out

function openSignOutModal(): void {
  const s = getSession();
  if (!s) return;
  const body = document.getElementById('signOutBody');
  if (body) {
    body.textContent = `Your flights stay saved on this device for ${s.email} and come back when you sign in again. ${
      hasLiveTokens()
        ? 'StubAtlas’s access to your Google account is removed.'
        : 'To also remove the Gmail permission you gave StubAtlas, use the Google Account link below.'
    }`;
  }
  const erase = document.getElementById('signOutEraseToggle') as HTMLInputElement | null;
  if (erase) erase.checked = false;
  const modal = document.getElementById('signOutModal');
  modal?.classList.remove('hidden');
  modal?.classList.add('flex');
  window.setTimeout(() => document.getElementById('cancelSignOutBtn')?.focus(), 30);
}

function closeSignOutModal(): void {
  const modal = document.getElementById('signOutModal');
  modal?.classList.add('hidden');
  modal?.classList.remove('flex');
}

async function confirmSignOut(): Promise<void> {
  const s = getSession();
  const erase = (document.getElementById('signOutEraseToggle') as HTMLInputElement | null)?.checked === true;
  const btn = document.getElementById('confirmSignOutBtn') as HTMLButtonElement | null;
  if (btn) btn.disabled = true;
  try {
    await revokeAllTokens();
    if (erase && s) await eraseAccountData(s.sub, state.connectedAccounts.map((a) => a.email));
  } finally {
    if (btn) btn.disabled = false;
  }
  clearSession();
  setGuest(false);
  setStorageAccount(null);
  closeSignOutModal();
  closeSettingsModal();
  setScanProgress(false);
  await reloadUserState();
  renderAccountUi();
  showGate('welcome');
  showToast(erase ? 'Signed out · this account’s data was removed from this device' : 'Signed out');
}

function handleAccountAction(action: string | null): void {
  switch (action) {
    case 'signin':
      closeSettingsModal();
      startSignIn();
      break;
    case 'allow-gmail':
      startGmailAllow();
      break;
    case 'scan':
      closeSettingsModal();
      goToTab('scanner');
      scanGmail();
      break;
    case 'scan-other':
      scanGmail('', true);
      break;
    case 'gmail-off':
      void turnOffGmail();
      break;
    case 'own-key':
      openOwnKeyModal();
      break;
    case 'import-export':
      closeSettingsModal();
      openFileImport();
      break;
    case 'signout':
      openSignOutModal();
      break;
  }
}

// ---------------------------------------------------------------- your own Google key for Gmail

function setOwnKeyNote(text: string | null): void {
  const el = document.getElementById('ownKeyNote');
  if (!el) return;
  el.textContent = text || '';
  el.classList.toggle('hidden', !text);
}

/** Shows the guide to making a Personal mode key, the key in use (if any) and, optionally, what went wrong. */
function openOwnKeyModal(note?: string): void {
  const s = getSession();
  if (!s) {
    startSignIn();
    return;
  }
  const { origin, redirectUri } = ownKeySetupValues(document.baseURI);
  const setText = (id: string, text: string) => {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
  };
  setText('ownKeyAccount', s.email);
  setText('ownKeyOrigin', origin);
  setText('ownKeyRedirect', redirectUri);
  setText('ownKeySavedId', state.ownGmailKey || '');
  document.getElementById('ownKeySaved')?.classList.toggle('hidden', !state.ownGmailKey);
  const save = document.getElementById('saveOwnKeyBtn');
  if (save) save.textContent = state.ownGmailKey ? 'Use this key instead and find my flights' : 'Save and find my flights';
  setOwnKeyNote(note || null);
  const modal = document.getElementById('ownKeyModal');
  modal?.classList.remove('hidden');
  modal?.classList.add('flex');
  window.setTimeout(() => document.getElementById('ownKeyTitle')?.focus({ preventScroll: true }), 30);
}

function closeOwnKeyModal(): void {
  const modal = document.getElementById('ownKeyModal');
  modal?.classList.add('hidden');
  modal?.classList.remove('flex');
}

/** Saves the pasted Client ID for this account and starts a scan inside the same tap (popup rules). */
function saveOwnKey(e: Event): void {
  e.preventDefault();
  const input = document.getElementById('ownKeyInput') as HTMLInputElement | null;
  const check = checkOwnClientId(input?.value || '');
  if (!check.ok) {
    setOwnKeyNote(ownKeyErrorText(check.error));
    input?.focus();
    return;
  }
  if (!getSession()) return;
  const previous = state.ownGmailKey;
  if (previous && previous !== check.clientId) void revokeTokens(forgetTokensFor(previous));
  state.ownGmailKey = check.clientId;
  const keyName = STORAGE_KEYS.GMAIL_KEY;
  void saveUserValue(keyName, check.clientId).then(() => settingsSignal?.announce(keyName));
  if (input) input.value = '';
  closeOwnKeyModal();
  closeSettingsModal();
  renderAccountUi();
  goToTab('scanner');
  scanGmail();
}

/** Stops using the key: its tokens in this tab are dropped and revoked, and it is deleted from the device. */
function removeOwnKey(): void {
  const key = state.ownGmailKey;
  if (!key) return;
  state.ownGmailKey = null;
  void revokeTokens(forgetTokensFor(key));
  const keyName = STORAGE_KEYS.GMAIL_KEY;
  void deleteUserValue(keyName).then(() => settingsSignal?.announce(keyName));
  closeOwnKeyModal();
  renderAccountUi();
  showToast('Your Google key was removed from StubAtlas. To delete it at Google, delete its project in Google Cloud.');
}

/** Tells other open tabs when this one saves or removes the account's own Google key. */
let settingsSignal: ChangeSignal | null = null;

/** Another tab saved or removed this account's own Google key: use what's stored now. */
async function reloadOwnKey(): Promise<void> {
  const stored = await loadUserValue<unknown>(STORAGE_KEYS.GMAIL_KEY);
  const check = typeof stored === 'string' ? checkOwnClientId(stored) : null;
  const next = check?.ok ? check.clientId : null;
  const previous = state.ownGmailKey;
  if (next === previous) return;
  // the other tab already revoked the old key's access at Google; just stop using its tokens here
  if (previous) forgetTokensFor(previous);
  state.ownGmailKey = next;
  renderAccountUi();
}

function bindOwnKeyEvents(): void {
  settingsSignal = createChangeSignal('stubatlas-settings', (key) => {
    if (key === STORAGE_KEYS.GMAIL_KEY) void reloadOwnKey();
  });
  const modal = document.getElementById('ownKeyModal');
  document.getElementById('ownKeyForm')?.addEventListener('submit', saveOwnKey);
  document.getElementById('removeOwnKeyBtn')?.addEventListener('click', removeOwnKey);
  document.getElementById('closeOwnKeyBtn')?.addEventListener('click', closeOwnKeyModal);
  modal?.addEventListener('click', (e) => {
    if (e.target === e.currentTarget) {
      closeOwnKeyModal();
      return;
    }
    const target = e.target as HTMLElement;
    if (target.closest('[data-own-key-import]')) {
      closeOwnKeyModal();
      closeSettingsModal();
      openFileImport();
      return;
    }
    const copy = target.closest('[data-copy-from]');
    if (!copy) return;
    const text = document.getElementById(copy.getAttribute('data-copy-from') || '')?.textContent || '';
    if (!text) return;
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(() => showToast('Copied'), () => fallbackCopy(text));
    else fallbackCopy(text);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !modal?.classList.contains('hidden')) closeOwnKeyModal();
  });
}

function bindAccountEvents(): void {
  bindOwnKeyEvents();
  document.getElementById('googleSignInBtn')?.addEventListener('click', startSignIn);
  document.getElementById('continueGuestBtn')?.addEventListener('click', continueAsGuest);
  document.getElementById('allowGmailBtn')?.addEventListener('click', startGmailAllow);
  document.getElementById('skipGmailBtn')?.addEventListener('click', skipGmail);
  document.getElementById('importInsteadBtn')?.addEventListener('click', importInsteadOfGmail);
  document.getElementById('authGmailNote')?.addEventListener('click', (e) => {
    if ((e.target as HTMLElement).closest('[data-import-instead]')) importInsteadOfGmail();
  });
  document.getElementById('authGateNote')?.addEventListener('click', (e) => {
    if (!(e.target as HTMLElement).closest('[data-copy-link]')) return;
    const link = window.location.href.split('#')[0];
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(link).then(() => showToast('Link copied'), () => fallbackCopy(link));
    } else {
      fallbackCopy(link);
    }
  });
  document.getElementById('accountBtn')?.addEventListener('click', () => {
    if (getSession()) openSettingsModal();
    else startSignIn();
  });
  ['accountSection', 'gmailConnectPanel'].forEach((id) => {
    document.getElementById(id)?.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest('[data-account-action]');
      if (btn) handleAccountAction(btn.getAttribute('data-account-action'));
    });
  });
  document.getElementById('confirmSignOutBtn')?.addEventListener('click', () => void confirmSignOut());
  document.getElementById('cancelSignOutBtn')?.addEventListener('click', closeSignOutModal);
  document.getElementById('signOutModal')?.addEventListener('click', (e) => {
    if (e.target === e.currentTarget) closeSignOutModal();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !document.getElementById('signOutModal')?.classList.contains('hidden')) closeSignOutModal();
  });
  // another tab signed in or out: follow it so two tabs never write to different accounts
  window.addEventListener('storage', (e) => {
    if (e.key === 'aerolog_session_v1') window.location.reload();
  });
}

/** Startup: finish a sign-in that came back through a full-page redirect, else show what's needed. */
async function initAccount(): Promise<void> {
  await restoreTabTokens();
  removeLegacyClientId();
  preloadGoogleSignIn();
  renderAccountUi();
  let pendingReply = false;
  try {
    pendingReply = Boolean(sessionStorage.getItem('aerolog_oauth_result')) || /(^#|&)(access_token|error)=/.test(window.location.hash);
  } catch {
    pendingReply = false;
  }
  if (!pendingReply) {
    showGateIfNeeded();
    return;
  }
  showGate('busy', 'Finishing sign-in…');
  const outcome = await consumeRedirectResult();
  if (!outcome) {
    showGateIfNeeded();
    return;
  }
  if (outcome.error) {
    const msg = escapeHtml(outcome.error.message);
    if (outcome.intent === 'signin' || !getSession()) {
      showGate('welcome');
      if (outcome.error.code !== 'access_denied' || outcome.intent !== 'signin') setNote('authGateNote', msg);
    } else if (outcome.intent === 'gmail-allow') {
      showGate('gmail');
      const keyProblem = redirectKeyProblem({ clientId: outcome.clientId, code: outcome.error.code }, state.ownGmailKey);
      setNote('authGmailNote', importInsteadNoteHtml(keyProblem || outcome.error.message));
    } else {
      showGateIfNeeded();
      const keyProblem =
        outcome.intent === 'gmail-scan' ? redirectKeyProblem({ clientId: outcome.clientId, code: outcome.error.code }, state.ownGmailKey) : null;
      if (keyProblem) openOwnKeyModal(keyProblem);
      else showToast(outcome.error.message);
    }
    return;
  }
  const token = outcome.token as GrantedToken;
  switch (outcome.intent) {
    case 'signin':
      await completeSignIn(token);
      return;
    case 'gmail-allow':
      afterGmailGranted(token);
      return;
    case 'gmail-scan':
    case 'gmail-scan-other':
      showGateIfNeeded();
      goToTab('scanner');
      if (hasScope(token.scopes, GMAIL_SCOPE)) void runGmailScanWithToken(token);
      else showToast('Gmail access was not granted');
      return;
    case 'drive-backup':
    case 'drive-restore':
      showGateIfNeeded();
      void runDriveSync(outcome.intent === 'drive-backup' ? 'backup' : 'restore', token);
      return;
  }
}

function updateCatalogStatusBanner(): void {
  const statusEl = document.getElementById('globalCatalogStatus');
  if (statusEl) {
    statusEl.textContent = `Worldwide catalog ready: ${Object.keys(
      AIRPORTS
    ).length.toLocaleString()} airports · ${Object.keys(
      AIRLINES
    ).length.toLocaleString()} airlines · ${PLANES.length} aircraft`;
  }
}

function openFlightModal(editId: string | null = null, prefillAirline: string | null = null): void {
  const modal = document.getElementById('flightModal');
  const form = document.getElementById('flightForm') as HTMLFormElement | null;
  if (!modal || !form) return;
  form.reset();

  const editInput = document.getElementById('editFlightId') as HTMLInputElement;
  const titleEl = document.getElementById('flightModalTitle')!;
  const fromEl = document.getElementById('inputFrom') as HTMLInputElement;
  const toEl = document.getElementById('inputTo') as HTMLInputElement;
  const airlineEl = document.getElementById('inputAirline') as HTMLInputElement;
  const flightNoEl = document.getElementById('inputFlightNo') as HTMLInputElement;
  const dateEl = document.getElementById('inputDate') as HTMLInputElement;
  const statusEl = document.getElementById('inputStatus') as HTMLSelectElement;
  const depEl = document.getElementById('inputDepTime') as HTMLInputElement;
  const arrEl = document.getElementById('inputArrTime') as HTMLInputElement;
  const pnrEl = document.getElementById('inputPnr') as HTMLInputElement;
  const seatEl = document.getElementById('inputSeat') as HTMLInputElement;
  const cabinEl = document.getElementById('inputCabin') as HTMLSelectElement;
  const aircraftEl = document.getElementById('inputAircraft') as HTMLInputElement;
  const opEl = document.getElementById('inputOperatingAirline') as HTMLInputElement;

  editInput.value = editId || '';

  if (editId) {
    const f = state.flights.find((x) => x.id === editId);
    if (!f) return;
    titleEl.textContent = 'Edit Flight';
    fromEl.value = AIRPORTS[f.from] ? formatAirportOption(AIRPORTS[f.from]) : f.from;
    toEl.value = AIRPORTS[f.to] ? formatAirportOption(AIRPORTS[f.to]) : f.to;
    airlineEl.value = AIRLINES[f.airline] ? formatAirlineOption(AIRLINES[f.airline]) : f.airline;
    flightNoEl.value = f.flightNo;
    dateEl.value = f.date;
    statusEl.value = f.status || 'auto';
    depEl.value = f.depTime || '';
    arrEl.value = f.arrTime || '';
    pnrEl.value = f.pnr || '';
    seatEl.value = f.seat || '';
    cabinEl.value = normalizeCabin(f.cabin);
    aircraftEl.value = f.aircraft || '';
    opEl.value = f.operatingAirline || '';
  } else {
    titleEl.textContent = 'Log a Flight';
    fromEl.value = AIRPORTS.BLR ? formatAirportOption(AIRPORTS.BLR) : 'BLR';
    toEl.value = '';
    const alCode = prefillAirline || 'AI';
    airlineEl.value = AIRLINES[alCode] ? formatAirlineOption(AIRLINES[alCode]) : alCode;
    flightNoEl.value = `${alCode} `;
    dateEl.value = state.todayIso;
    statusEl.value = 'auto';
    aircraftEl.value = '';
    opEl.value = '';
  }

  modal.classList.remove('hidden');
  modal.classList.add('flex');
}

function closeFlightModal(): void {
  const modal = document.getElementById('flightModal');
  modal?.classList.add('hidden');
  modal?.classList.remove('flex');
}

function openSettingsModal(): void {
  const modal = document.getElementById('settingsModal');
  modal?.classList.remove('hidden');
  modal?.classList.add('flex');
}

function closeSettingsModal(): void {
  const modal = document.getElementById('settingsModal');
  modal?.classList.add('hidden');
  modal?.classList.remove('flex');
}

function renderDuplicateReview(): void {
  const section = document.getElementById('duplicateReviewSection');
  const container = document.getElementById('duplicateGroupsContainer');
  const summaryEl = document.getElementById('duplicateReviewSummary');
  const removeBtn = document.getElementById('dupRemoveSelectedBtn') as HTMLButtonElement | null;
  const removeLabel = document.getElementById('dupRemoveSelectedLabel');
  const selectBtn = document.getElementById('dupSelectSuggestedBtn');
  const navBadge = document.getElementById('flightsNavDupBadge');

  const groups = state.ambiguousGroups;

  if (navBadge) {
    if (groups.length > 0) {
      navBadge.textContent = String(groups.length);
      navBadge.classList.remove('hidden');
      navBadge.classList.add('flex');
    } else {
      navBadge.classList.add('hidden');
      navBadge.classList.remove('flex');
    }
  }

  if (!section || !container) return;

  if (groups.length === 0) {
    section.classList.add('hidden');
    container.innerHTML = '';
    return;
  }

  section.classList.remove('hidden');

  const totalSuggested = groups.reduce((acc, g) => acc + g.suggestedRemoveIds.length, 0);
  const selectedCount = state.selectedDuplicateIds.size;

  if (summaryEl) {
    summaryEl.textContent = `${groups.length} conflict group${groups.length === 1 ? '' : 's'} · ${totalSuggested} suggested removal${totalSuggested === 1 ? '' : 's'} · Select rows or resolve per group`;
  }
  if (removeLabel) {
    removeLabel.textContent = `Remove Selected (${selectedCount})`;
  }
  if (removeBtn) {
    removeBtn.disabled = selectedCount === 0;
  }
  if (selectBtn) {
    const allSuggestedSelected =
      totalSuggested > 0 &&
      groups.every((g) => g.suggestedRemoveIds.every((id) => state.selectedDuplicateIds.has(id)));
    selectBtn.textContent = allSuggestedSelected ? 'Clear Selection' : 'Select Suggested';
  }

  container.innerHTML = renderDuplicateReviewHtml(groups, state.selectedDuplicateIds, AIRPORTS, AIRLINES);
}

function runDuplicateCheck(options: { announceClean?: boolean; silentAuto?: boolean } = {}): void {
  const hallucinationCheck = removeHallucinatedFlights(state.flights, AIRPORTS, AIRLINES);
  let hallucinationsRemoved = 0;
  if (hallucinationCheck.removedCount > 0) {
    state.flights = hallucinationCheck.flights;
    hallucinationsRemoved = hallucinationCheck.removedCount;
  }

  const dedup = autoRemoveExactDuplicates(state.flights);
  let autoRemoved = 0;
  if (dedup.removedCount > 0) {
    state.flights = dedup.flights;
    autoRemoved = dedup.removedCount;
  }

  if (hallucinationsRemoved > 0 || autoRemoved > 0) {
    saveFlights();
    renderStats();
    mapController.drawCountries();
    mapController.renderRoutes();
    renderFlightsList();
    renderAirlinesChecklist();
  }

  // Prune dismissed pairs for flights that no longer exist
  const activeIds = new Set(state.flights.map((f) => f.id));
  const prunedDismissed = state.dismissedDuplicatePairs.filter((pk) => {
    const [a, b] = pk.split('::');
    return Boolean(a && b && activeIds.has(a) && activeIds.has(b));
  });
  if (prunedDismissed.length !== state.dismissedDuplicatePairs.length) {
    state.dismissedDuplicatePairs = prunedDismissed;
    saveDismissedDuplicates();
  }

  const groups = findAmbiguousDuplicateGroups(state.flights, state.dismissedDuplicatePairs);
  state.ambiguousGroups = groups;

  // Keep valid manual selections and auto-select suggested removals for newly detected groups
  const validGroupFlightIds = new Set(groups.flatMap((g) => g.flights.map((f) => f.id)));
  for (const id of Array.from(state.selectedDuplicateIds)) {
    if (!validGroupFlightIds.has(id)) {
      state.selectedDuplicateIds.delete(id);
    }
  }
  const currentGroupIds = new Set<string>();
  for (const g of groups) {
    currentGroupIds.add(g.groupId);
    if (!state.seenGroupIds.has(g.groupId)) {
      g.suggestedRemoveIds.forEach((id) => state.selectedDuplicateIds.add(id));
    }
  }
  state.seenGroupIds = currentGroupIds;

  renderDuplicateReview();

  if ((hallucinationsRemoved > 0 || autoRemoved > 0) && !options.silentAuto) {
    const parts: string[] = [];
    if (hallucinationsRemoved > 0) {
      parts.push(
        `${hallucinationsRemoved} hallucinated flight${hallucinationsRemoved === 1 ? '' : 's'}`
      );
    }
    if (autoRemoved > 0) {
      parts.push(`${autoRemoved} exact duplicate${autoRemoved === 1 ? '' : 's'}`);
    }
    showToast(
      `Removed ${parts.join(' and ')}${
        groups.length > 0 ? ` · ${groups.length} conflict${groups.length === 1 ? '' : 's'} need review` : ''
      }`
    );
  } else if (options.announceClean) {
    if (groups.length > 0) {
      showToast(
        `Found ${groups.length} possible duplicate group${groups.length === 1 ? '' : 's'} to review`
      );
    } else {
      showToast('No duplicates or hallucinations found');
    }
  }
}

let bgDupTimer: number | null = null;
function scheduleBackgroundDuplicateCheck(delayMs = 120): void {
  if (bgDupTimer) window.clearTimeout(bgDupTimer);
  bgDupTimer = window.setTimeout(() => {
    const run = () => runDuplicateCheck({ silentAuto: false });
    if (typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(run, { timeout: 1000 });
    } else {
      run();
    }
  }, delayMs);
}

function refreshAll(options: { skipDupCheck?: boolean } = {}): void {
  if (!options.skipDupCheck) {
    const dedup = autoRemoveExactDuplicates(state.flights);
    if (dedup.removedCount > 0) {
      state.flights = dedup.flights;
      showToast(`Auto-removed ${dedup.removedCount} exact duplicate flight${dedup.removedCount === 1 ? '' : 's'}`);
    }
  }
  saveFlights();
  renderStats();
  mapController.drawCountries();
  mapController.renderRoutes();
  renderFlightsList();
  renderAirlinesChecklist();
  runDuplicateCheck({ silentAuto: true });
}

function fallbackCopy(text: string): void {
  const ta = document.createElement('textarea');
  ta.value = text;
  document.body.appendChild(ta);
  ta.select();
  try {
    document.execCommand('copy');
    showToast('Copied to clipboard!');
  } catch {
    showToast('Copy failed — select manually');
  }
  document.body.removeChild(ta);
}

function downloadFlightIcs(f: FlightRecord): void {
  const ics = buildFlightIcs(f, state.todayIso);
  const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${f.flightNo.replace(/\s+/g, '_')}_${f.date}.ics`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  showToast(`Downloaded calendar invite for ${f.flightNo}`);
}

function setupAutocompletes(): void {
  const fromEl = document.getElementById('inputFrom') as HTMLInputElement | null;
  const toEl = document.getElementById('inputTo') as HTMLInputElement | null;
  const airlineEl = document.getElementById('inputAirline') as HTMLInputElement | null;
  const opEl = document.getElementById('inputOperatingAirline') as HTMLInputElement | null;
  const aircraftEl = document.getElementById('inputAircraft') as HTMLInputElement | null;

  const airportOptions = (q: string) =>
    searchAirports(q, AIRPORTS, 20).map((a) => ({
      value: formatAirportOption(a),
      label: `${a.code} — ${a.city || a.name}`,
      sublabel: a.countryName || a.country
    }));

  if (fromEl) attachAutocomplete(fromEl, airportOptions);
  if (toEl) attachAutocomplete(toEl, airportOptions);
  for (const id of ['bulkFromInput', 'bulkToInput', 'bulkReplaceWithInput']) {
    const el = document.getElementById(id) as HTMLInputElement | null;
    if (el) attachAutocomplete(el, airportOptions);
  }

  const airlineOptions = (q: string) =>
    searchAirlines(q, AIRLINES, 20).map((a) => ({
      value: formatAirlineOption(a),
      label: `${a.code} — ${a.name}`,
      sublabel: a.active ? `${resolveCountryName(a.country)} · ${a.type}` : 'Legacy'
    }));

  if (airlineEl) {
    attachAutocomplete(airlineEl, airlineOptions, (opt) => {
      const editId = (document.getElementById('editFlightId') as HTMLInputElement | null)?.value;
      const fnInput = document.getElementById('inputFlightNo') as HTMLInputElement | null;
      const code = extractIataFromInput(opt.value, 2);
      const curFn = fnInput?.value.trim().toUpperCase() || '';
      if (!editId && fnInput && code && (!curFn || /^[A-Z0-9]{2}$/.test(curFn))) {
        fnInput.value = `${code} `;
      }
    });
  }

  if (opEl) {
    attachAutocomplete(opEl, (q) =>
      searchAirlines(q, AIRLINES, 16).map((a) => ({
        value: a.code,
        label: `${a.code} — ${a.name}`,
        sublabel: resolveCountryName(a.country)
      }))
    );
  }

  if (aircraftEl) {
    attachAutocomplete(aircraftEl, (q) =>
      searchPlanes(q, PLANES, 16).map((p) => ({
        value: p,
        label: p
      }))
    );
  }
}

function bindEvents(): void {
  // Bottom Nav Tab Switching
  document.querySelectorAll<HTMLButtonElement>('.nav-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = (btn.getAttribute('data-tab') || 'map') as typeof state.activeTab;
      state.activeTab = tab;
      document.querySelectorAll('.nav-btn').forEach((b) => {
        const isCurrent = b === btn;
        b.classList.toggle('active', isCurrent);
        b.setAttribute('aria-selected', isCurrent ? 'true' : 'false');
      });
      document
        .querySelectorAll('.tab-panel')
        .forEach((p) => p.classList.toggle('active', p.id === `tab-${tab}`));
      if (tab === 'map') {
        mapController.renderRoutes();
      }
    });
  });

  // Map Filters
  document.querySelectorAll<HTMLButtonElement>('.map-filter-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.mapFilter = (btn.getAttribute('data-map-filter') || 'all') as typeof state.mapFilter;
      styleMapStatusButtons();
      mapController.renderRoutes();
    });
  });

  document.getElementById('mapYearFilter')?.addEventListener('change', (e) => {
    const val = (e.target as HTMLSelectElement).value;
    state.mapYearFilter = val || null;
    mapController.renderRoutes();
  });

  document.getElementById('resetMapFiltersBtn')?.addEventListener('click', () => {
    state.mapFilter = 'all';
    state.mapYearFilter = null;
    state.mapAirlineFilter = null;
    styleMapStatusButtons();
    document.getElementById('mapInspector')?.classList.add('hidden');
    mapController.renderRoutes();
    showToast('Map filters reset');
  });

  document.getElementById('toggleSymbolsBtn')?.addEventListener('click', (e) => {
    state.showSymbols = !state.showSymbols;
    const btn = e.currentTarget as HTMLElement;
    btn.className = state.showSymbols
      ? 'inline-flex items-center gap-1 rounded-lg border border-sky-500/40 bg-sky-500/15 px-2.5 py-1.5 text-[11px] font-semibold text-sky-300 transition active:scale-95'
      : 'inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900/90 px-2.5 py-1.5 text-[11px] font-medium text-slate-400 transition active:scale-95';
    mapController.renderRoutes();
  });

  document.getElementById('toggleLabelsBtn')?.addEventListener('click', (e) => {
    state.showLabels = !state.showLabels;
    const btn = e.currentTarget as HTMLElement;
    btn.className = state.showLabels
      ? 'inline-flex items-center gap-1 rounded-lg border border-sky-500/40 bg-sky-500/15 px-2.5 py-1.5 text-[11px] font-semibold text-sky-300 transition active:scale-95'
      : 'inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900/90 px-2.5 py-1.5 text-[11px] font-medium text-slate-300 transition active:scale-95';
    mapController.renderRoutes();
  });

  document.getElementById('replayRoutesBtn')?.addEventListener('click', () =>
    mapController.replayRoutes(describeMapFilters().label)
  );
  document.getElementById('downloadReplayBtn')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget as HTMLButtonElement;
    if (mapController.isRecording()) return;
    const label = btn.querySelector('span');
    const prev = label?.textContent || 'Download Replay';
    btn.disabled = true;
    if (label) label.textContent = 'Recording…';
    try {
      const { label: filterLabel, fileTag } = describeMapFilters();
      await mapController.downloadReplayVideo(filterLabel, fileTag);
    } finally {
      btn.disabled = false;
      if (label) label.textContent = prev;
    }
  });
  document.getElementById('exportShareCardBtn')?.addEventListener('click', () => {
    const stats = computeFlightStats(state.flights, AIRPORTS, AIRLINES, state.todayIso);
    void mapController.exportShareCardPng(stats);
  });

  document.querySelectorAll<HTMLButtonElement>('.zoom-preset-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const reg = (btn.getAttribute('data-zoom-region') || 'india') as 'india' | 'asia' | 'world';
      mapController.zoomToRegion(reg, true);
    });
  });
  document.getElementById('zoomInBtn')?.addEventListener('click', () => mapController.zoomBy(1.5));
  document.getElementById('zoomOutBtn')?.addEventListener('click', () => mapController.zoomBy(0.67));
  document.getElementById('closeInspectorBtn')?.addEventListener('click', () => {
    document.getElementById('mapInspector')?.classList.add('hidden');
  });

  document.getElementById('mapAirlineChips')?.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest('[data-map-airline]');
    if (!btn) return;
    const code = btn.getAttribute('data-map-airline');
    state.mapAirlineFilter = code || null;
    mapController.renderRoutes();
  });

  // Flight Log Controls
  document.getElementById('flightSearchInput')?.addEventListener('input', (e) => {
    state.logSearch = (e.target as HTMLInputElement).value;
    renderFlightsList();
  });
  document.querySelectorAll<HTMLButtonElement>('.log-filter-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.logFilter = (btn.getAttribute('data-log-filter') || 'all') as typeof state.logFilter;
      document.querySelectorAll('.log-filter-btn').forEach((b) => {
        const active = b === btn;
        b.className = active
          ? 'log-filter-btn rounded-xl bg-sky-500 px-3 py-2 text-xs font-semibold text-slate-950'
          : 'log-filter-btn rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-300';
      });
      renderFlightsList();
    });
  });
  document.getElementById('sortFlightsBtn')?.addEventListener('click', () => {
    state.logSortDesc = !state.logSortDesc;
    const lbl = document.getElementById('sortFlightsLabel');
    if (lbl) lbl.textContent = state.logSortDesc ? 'Newest' : 'Oldest';
    renderFlightsList();
  });

  document.getElementById('runDuplicateCheckBtn')?.addEventListener('click', () => {
    runDuplicateCheck({ announceClean: true });
  });

  document.getElementById('dupSelectSuggestedBtn')?.addEventListener('click', () => {
    const allSuggested = state.ambiguousGroups.flatMap((g) => g.suggestedRemoveIds);
    const allSelected =
      allSuggested.length > 0 && allSuggested.every((id) => state.selectedDuplicateIds.has(id));
    if (allSelected) {
      state.selectedDuplicateIds.clear();
    } else {
      allSuggested.forEach((id) => state.selectedDuplicateIds.add(id));
    }
    renderDuplicateReview();
  });

  document.getElementById('dupRemoveSelectedBtn')?.addEventListener('click', () => {
    const toRemove = new Set(state.selectedDuplicateIds);
    if (toRemove.size === 0) return;
    const before = state.flights.length;
    state.flights = state.flights.filter((f) => !toRemove.has(f.id));
    state.selectedDuplicateIds.clear();
    const removed = before - state.flights.length;
    refreshAll({ skipDupCheck: true });
    showToast(`Removed ${removed} duplicate flight${removed === 1 ? '' : 's'}`);
  });

  document.getElementById('dupKeepAllRecommendedBtn')?.addEventListener('click', () => {
    const toRemove = new Set(state.ambiguousGroups.flatMap((g) => g.suggestedRemoveIds));
    if (toRemove.size === 0) return;
    const before = state.flights.length;
    state.flights = state.flights.filter((f) => !toRemove.has(f.id));
    state.selectedDuplicateIds.clear();
    const removed = before - state.flights.length;
    refreshAll({ skipDupCheck: true });
    showToast(`Kept recommended flights and removed ${removed} duplicate${removed === 1 ? '' : 's'}`);
  });

  document.getElementById('dupDismissAllBtn')?.addEventListener('click', () => {
    const allKeys = state.ambiguousGroups.flatMap((g) => g.pairKeys);
    if (allKeys.length === 0) return;
    const set = new Set(state.dismissedDuplicatePairs);
    allKeys.forEach((k) => set.add(k));
    state.dismissedDuplicatePairs = Array.from(set);
    state.selectedDuplicateIds.clear();
    saveDismissedDuplicates();
    runDuplicateCheck({ silentAuto: true });
    showToast('Marked all flagged groups as distinct flights');
  });

  document.getElementById('duplicateGroupsContainer')?.addEventListener('change', (e) => {
    const cb = (e.target as HTMLElement).closest('.dup-flight-check') as HTMLInputElement | null;
    if (!cb) return;
    const id = cb.getAttribute('data-dup-flight-id');
    if (!id) return;
    if (cb.checked) state.selectedDuplicateIds.add(id);
    else state.selectedDuplicateIds.delete(id);
    renderDuplicateReview();
  });

  document.getElementById('duplicateGroupsContainer')?.addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
    const remOne = target.closest('[data-dup-remove-one]');
    if (remOne) {
      const id = remOne.getAttribute('data-dup-remove-one');
      if (!id) return;
      state.flights = state.flights.filter((f) => f.id !== id);
      state.selectedDuplicateIds.delete(id);
      refreshAll({ skipDupCheck: true });
      showToast('Removed duplicate flight');
      return;
    }

    const keepBest = target.closest('[data-dup-keep-best]');
    if (keepBest) {
      const gid = keepBest.getAttribute('data-dup-keep-best');
      const group = state.ambiguousGroups.find((g) => g.groupId === gid);
      if (!group) return;
      const toRemove = new Set(group.suggestedRemoveIds);
      state.flights = state.flights.filter((f) => !toRemove.has(f.id));
      toRemove.forEach((id) => state.selectedDuplicateIds.delete(id));
      refreshAll({ skipDupCheck: true });
      showToast(`Kept best entry and removed ${toRemove.size} duplicate${toRemove.size === 1 ? '' : 's'}`);
      return;
    }

    const dismiss = target.closest('[data-dup-dismiss]');
    if (dismiss) {
      const gid = dismiss.getAttribute('data-dup-dismiss');
      const group = state.ambiguousGroups.find((g) => g.groupId === gid);
      if (!group) return;
      const set = new Set(state.dismissedDuplicatePairs);
      group.pairKeys.forEach((k) => set.add(k));
      state.dismissedDuplicatePairs = Array.from(set);
      group.flights.forEach((f) => state.selectedDuplicateIds.delete(f.id));
      saveDismissedDuplicates();
      runDuplicateCheck({ silentAuto: true });
      showToast('Kept all flights in group');
    }
  });

  document.getElementById('flightsListContainer')?.addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
    const copyBtn = target.closest('[data-copy-pnr]');
    if (copyBtn) {
      const pnr = copyBtn.getAttribute('data-copy-pnr') || '';
      if (navigator.clipboard?.writeText) {
        navigator.clipboard
          .writeText(pnr)
          .then(() => showToast(`Copied PNR ${pnr}`))
          .catch(() => fallbackCopy(pnr));
      } else {
        fallbackCopy(pnr);
      }
      return;
    }
    const icsBtn = target.closest('[data-ics-flight]');
    if (icsBtn) {
      const fl = state.flights.find((x) => x.id === icsBtn.getAttribute('data-ics-flight'));
      if (fl) downloadFlightIcs(fl);
      return;
    }
    const editBtn = target.closest('[data-edit-flight]');
    if (editBtn) {
      openFlightModal(editBtn.getAttribute('data-edit-flight'));
      return;
    }
    const delBtn = target.closest('[data-delete-flight]');
    if (delBtn) {
      const id = delBtn.getAttribute('data-delete-flight');
      state.flights = state.flights.filter((f) => f.id !== id);
      refreshAll();
      showToast('Flight removed from log');
    }
  });

  // Country Airlines Checklist Controls
  document.getElementById('countrySelect')?.addEventListener('change', (e) => {
    state.selectedCountry = (e.target as HTMLSelectElement).value;
    renderAirlinesChecklist();
  });
  document.querySelectorAll<HTMLButtonElement>('.airline-filter-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.airlineChecklistFilter = (btn.getAttribute('data-airline-filter') ||
        'yet') as typeof state.airlineChecklistFilter;
      document.querySelectorAll('.airline-filter-btn').forEach((b) => {
        const active = b === btn;
        const isYet = b.getAttribute('data-airline-filter') === 'yet';
        b.className = active
          ? `airline-filter-btn rounded-xl ${
              isYet ? 'bg-amber-500' : 'bg-sky-500'
            } px-3 py-1.5 text-xs font-semibold text-slate-950`
          : 'airline-filter-btn rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-300';
      });
      renderAirlinesChecklist();
    });
  });
  document.getElementById('airlinesChecklistContainer')?.addEventListener('click', (e) => {
    const quickBtn = (e.target as HTMLElement).closest('[data-quick-log-airline]');
    if (!quickBtn) return;
    openFlightModal(null, quickBtn.getAttribute('data-quick-log-airline'));
  });

  // Scanner Controls
  document.getElementById('toggleManualFallbackBtn')?.addEventListener('click', (e) => {
    const open = !document.getElementById('manualFallbackBody')?.classList.toggle('hidden');
    (e.currentTarget as HTMLElement).setAttribute('aria-expanded', String(open));
  });
  document.getElementById('addKeywordBtn')?.addEventListener('click', addScanKeyword);
  document.getElementById('newKeywordInput')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addScanKeyword();
    }
  });
  document.getElementById('resetKeywordsBtn')?.addEventListener('click', () => {
    state.scanKeywords = {
      tickets: DEFAULT_SCAN_KEYWORDS.tickets.slice(),
      airlines: DEFAULT_SCAN_KEYWORDS.airlines.slice()
    };
    saveScanKeywords();
    renderScanKeywords();
    showToast('Scan keywords reset to defaults');
  });

  ['ticketKeywordsList', 'airlineKeywordsList'].forEach((listId) => {
    document.getElementById(listId)?.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest('[data-del-kw-val]');
      if (!btn) return;
      const grp = btn.getAttribute('data-del-kw-group') as 'tickets' | 'airlines';
      const val = btn.getAttribute('data-del-kw-val') || '';
      if (!state.scanKeywords[grp]) return;
      state.scanKeywords[grp] = state.scanKeywords[grp].filter((k) => k !== val);
      saveScanKeywords();
      renderScanKeywords();
      showToast(`Removed "${val}" from scan keywords`);
    });
  });

  document.getElementById('connectedAccountsList')?.addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
    const rescan = target.closest('[data-rescan-account]');
    if (rescan) {
      scanGmail(rescan.getAttribute('data-rescan-account') || '');
      return;
    }
    const rem = target.closest('[data-remove-account]');
    if (rem) {
      const em = rem.getAttribute('data-remove-account') || '';
      state.connectedAccounts = state.connectedAccounts.filter((a) => a.email !== em);
      saveAccounts();
      renderConnectedAccounts();
      showToast(`Disconnected ${em}`);
    }
  });

  document.getElementById('copyGmailQueryBtn')?.addEventListener('click', () => {
    const query = buildGmailFlightQuery(state.scanKeywords);
    if (navigator.clipboard?.writeText) {
      navigator.clipboard
        .writeText(query)
        .then(() => showToast('Gmail search query copied!'))
        .catch(() => fallbackCopy(query));
    } else {
      fallbackCopy(query);
    }
  });

  document.getElementById('passengerFilterToggle')?.addEventListener('change', (e) => {
    state.passengerFilter.enabled = (e.target as HTMLInputElement).checked;
    savePassengerFilter();
    if (state.scannedCandidates.length > 0) {
      state.scannedCandidates = applyPassengerFilterToCandidates(
        state.scannedCandidates,
        state.passengerFilter
      );
      renderScanResults();
    }
  });

  document.getElementById('passengerNameInput')?.addEventListener('input', (e) => {
    const val = (e.target as HTMLInputElement).value;
    const wasEmpty = !state.passengerFilter.keyword.trim();
    state.passengerFilter.keyword = val;
    if (wasEmpty && val.trim() && !state.passengerFilter.enabled) {
      state.passengerFilter.enabled = true;
      const toggleEl = document.getElementById('passengerFilterToggle') as HTMLInputElement | null;
      if (toggleEl) toggleEl.checked = true;
    }
    savePassengerFilter();
    if (state.scannedCandidates.length > 0) {
      state.scannedCandidates = applyPassengerFilterToCandidates(
        state.scannedCandidates,
        state.passengerFilter
      );
      renderScanResults();
    }
  });

  document.getElementById('parseEmailBtn')?.addEventListener('click', () => {
    const pasteEl = document.getElementById('emailPasteInput') as HTMLTextAreaElement | null;
    const text = pasteEl?.value || '';
    const found = prepareScanCandidates(
      parseEmailText(
        text,
        'Pasted Email',
        state.flights,
        AIRPORTS,
        AIRLINES,
        state.todayIso,
        state.passengerFilter
      )
    );
    state.scannedCandidates = found;
    renderScanResults();
    showToast(
      found.length
        ? `Detected ${found.length} flight${found.length > 1 ? 's' : ''}`
        : 'No legit flights with valid PNR and route found'
    );
  });

  document.getElementById('clearScannerBtn')?.addEventListener('click', () => {
    const pasteEl = document.getElementById('emailPasteInput') as HTMLTextAreaElement | null;
    if (pasteEl) pasteEl.value = '';
    state.scannedCandidates = [];
    renderScanResults();
  });

  document.getElementById('emlFileInput')?.addEventListener('change', async (e) => {
    const input = e.target as HTMLInputElement;
    const files = Array.from(input.files || []);
    if (!files.length) return;
    if (scanInProgress) {
      showToast('A scan is already running. Wait for it to finish.');
      input.value = '';
      return;
    }
    scanInProgress = true;
    try {
      setScanProgress(true, 'Loading worldwide airport & airline catalog...', 2);
      await waitForCatalogs();
      const scanPdfToggle = document.getElementById('scanPdfToggle') as HTMLInputElement | null;
      const { candidates, stats } = await importEmailFiles(
        files,
        { extractPdfText: extractTextFromPdfBytes },
        {
          keywords: state.scanKeywords,
          scanPdfs: scanPdfToggle ? scanPdfToggle.checked : true,
          existingFlights: state.flights,
          airports: AIRPORTS,
          airlines: AIRLINES,
          todayIso: state.todayIso,
          passengerFilter: state.passengerFilter,
          onProgress: (text, pct) => setScanProgress(true, text, pct)
        }
      );
      state.scannedCandidates = prepareScanCandidates(candidates);
      renderScanResults();
      window.setTimeout(() => setScanProgress(false), 1200);
      showToast(fileImportSummary(stats, state.scannedCandidates.length));
    } catch {
      setScanProgress(false);
      showToast(files.length > 1 ? 'These files could not be read' : `${files[0].name} could not be read`);
    } finally {
      scanInProgress = false;
      input.value = '';
    }
  });

  document.getElementById('scanResultsList')?.addEventListener('input', (e) => {
    const box = (e.target as HTMLElement).closest('.scan-ap-input') as HTMLInputElement | null;
    if (!box) return;
    const clean = box.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3);
    if (clean !== box.value) box.value = clean;
  });

  document.getElementById('scanResultsList')?.addEventListener('keydown', (e) => {
    const box = (e.target as HTMLElement).closest('.scan-ap-input') as HTMLInputElement | null;
    if (!box) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      box.blur();
    } else if (e.key === 'Escape') {
      const cand = state.scannedCandidates.find((x) => x.cid === box.getAttribute('data-scan-cid'));
      if (cand) box.value = box.getAttribute('data-scan-ap') === 'from' ? cand.from : cand.to;
      box.blur();
    }
  });

  document.getElementById('scanResultsList')?.addEventListener('change', (e) => {
    const box = (e.target as HTMLElement).closest('.scan-ap-input') as HTMLInputElement | null;
    if (box) {
      const cid = box.getAttribute('data-scan-cid') || '';
      const field = box.getAttribute('data-scan-ap') === 'from' ? 'from' : 'to';
      const cand = state.scannedCandidates.find((x) => x.cid === cid);
      if (!cand) return;
      const code = box.value.trim().toUpperCase();
      if (!/^[A-Z]{3}$/.test(code)) {
        box.value = cand[field];
        showToast('Type a 3-letter airport code, e.g. BLR');
        return;
      }
      if (code === cand[field]) return;
      editScannedAirports(
        field === 'from' ? { kind: 'set', from: code } : { kind: 'set', to: code },
        new Set([cid]),
        true
      );
      rerenderScanResultsKeepingFocus();
      return;
    }
    const cb = (e.target as HTMLElement).closest('.scan-check') as HTMLInputElement | null;
    if (!cb) return;
    const cid = cb.getAttribute('data-scan-cid');
    const item = state.scannedCandidates.find((x) => x.cid === cid);
    if (item) {
      item.selected = cb.checked;
      renderScanResults();
    }
  });

  document.getElementById('scanResultsList')?.addEventListener('click', (e) => {
    const toggleBtn = (e.target as HTMLElement).closest('#toggleSelectUnmatchedBtn');
    if (!toggleBtn) return;
    const unmatched = state.scannedCandidates.filter(
      (c) =>
        !c.isCancelled &&
        (c.passengerMatchStatus === 'unknown' || c.passengerMatchStatus === 'mismatch')
    );
    if (unmatched.length === 0) return;
    const allSelected = unmatched.every((c) => c.selected);
    unmatched.forEach((c) => {
      c.selected = !allSelected;
    });
    renderScanResults();
  });

  const bulkInput = (id: string) => document.getElementById(id) as HTMLInputElement | null;
  const selectedScanCids = () =>
    new Set(state.scannedCandidates.filter((c) => c.selected).map((c) => c.cid));

  document.getElementById('bulkSetRouteBtn')?.addEventListener('click', () => {
    const fromEl = bulkInput('bulkFromInput');
    const toEl = bulkInput('bulkToInput');
    const rawFrom = fromEl?.value.trim() || '';
    const rawTo = toEl?.value.trim() || '';
    if (!rawFrom && !rawTo) {
      showToast('Type the new From and/or To airport first');
      return;
    }
    const from = resolveAirportInput(rawFrom, AIRPORTS);
    const to = resolveAirportInput(rawTo, AIRPORTS);
    if ((rawFrom && !from) || (rawTo && !to)) {
      showToast(`Couldn't find airport "${rawFrom && !from ? rawFrom : rawTo}". Type its 3-letter code.`);
      return;
    }
    const targets = selectedScanCids();
    if (targets.size === 0) {
      showToast('Tick the flights to change first');
      return;
    }
    const changed = editScannedAirports({ kind: 'set', from: from || undefined, to: to || undefined }, targets);
    if (changed > 0) {
      if (fromEl) fromEl.value = '';
      if (toEl) toEl.value = '';
    }
    renderScanResults();
  });

  document.getElementById('bulkSwapRouteBtn')?.addEventListener('click', () => {
    const targets = selectedScanCids();
    if (targets.size === 0) {
      showToast('Tick the flights to change first');
      return;
    }
    editScannedAirports({ kind: 'swap' }, targets);
    renderScanResults();
  });

  document.getElementById('bulkReplaceFindInput')?.addEventListener('input', (e) => {
    const el = e.target as HTMLInputElement;
    const clean = el.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3);
    if (clean !== el.value) el.value = clean;
  });

  document.getElementById('bulkReplaceCodeBtn')?.addEventListener('click', () => {
    const findEl = bulkInput('bulkReplaceFindInput');
    const withEl = bulkInput('bulkReplaceWithInput');
    const find = (findEl?.value || '').trim().toUpperCase();
    const rawWith = withEl?.value.trim() || '';
    if (!/^[A-Z]{3}$/.test(find)) {
      showToast('Type the wrong 3-letter code to replace');
      return;
    }
    const replaceWith = resolveAirportInput(rawWith, AIRPORTS);
    if (!replaceWith) {
      showToast(rawWith ? `Couldn't find airport "${rawWith}". Type its 3-letter code.` : 'Type the right airport code');
      return;
    }
    if (replaceWith === find) {
      showToast('The new code is the same as the old one');
      return;
    }
    if (!state.scannedCandidates.some((c) => c.from === find || c.to === find)) {
      showToast(`No listed flight uses ${find}`);
      return;
    }
    const changed = editScannedAirports({ kind: 'replace', find, replaceWith }, null);
    if (changed > 0) {
      if (findEl) findEl.value = '';
      if (withEl) withEl.value = '';
    }
    renderScanResults();
  });

  document.getElementById('importScannedBtn')?.addEventListener('click', () => {
    const toImport = state.scannedCandidates.filter((c) => c.selected);
    if (!toImport.length) {
      showToast('Select at least one detected flight to import');
      return;
    }
    const importedIds = new Set(toImport.map((c) => c.cid));
    if (toImport.some((c) => c.originalRoute)) {
      state.airportCorrections = rememberAirportCorrections(state.airportCorrections, toImport);
      saveAirportCorrections();
    }
    toImport.forEach((c) => applyScannedCandidate(c, true));
    state.scannedCandidates = state.scannedCandidates.filter((c) => !importedIds.has(c.cid));
    if (state.scannedCandidates.length === 0) {
      const pasteEl = document.getElementById('emailPasteInput') as HTMLTextAreaElement | null;
      if (pasteEl) pasteEl.value = '';
    }
    renderScanResults();
    refreshAll();
    showToast(`Imported ${toImport.length} flight${toImport.length > 1 ? 's' : ''} to your log & map!`);
  });

  // Add/Edit Flight Modal
  document.getElementById('openAddFlightTopBtn')?.addEventListener('click', () => openFlightModal());
  document.getElementById('closeFlightModalBtn')?.addEventListener('click', closeFlightModal);
  document.getElementById('cancelFlightModalBtn')?.addEventListener('click', closeFlightModal);
  document.getElementById('inputAirline')?.addEventListener('change', (e) => {
    const fnInput = document.getElementById('inputFlightNo') as HTMLInputElement | null;
    const editId = (document.getElementById('editFlightId') as HTMLInputElement | null)?.value;
    const code = extractIataFromInput((e.target as HTMLInputElement).value, 2);
    const curFn = fnInput?.value.trim().toUpperCase() || '';
    if (
      !editId &&
      fnInput &&
      code &&
      AIRLINES[code] &&
      (!curFn || /^[A-Z0-9]{2}$/.test(curFn))
    ) {
      fnInput.value = `${code} `;
    }
  });

  document.getElementById('flightForm')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const rawFrom = (document.getElementById('inputFrom') as HTMLInputElement).value;
    const rawTo = (document.getElementById('inputTo') as HTMLInputElement).value;
    const rawAirline = (document.getElementById('inputAirline') as HTMLInputElement).value;

    let from = extractIataFromInput(rawFrom, 3);
    if (!AIRPORTS[from] && rawFrom.trim()) {
      const bestFrom = searchAirports(rawFrom, AIRPORTS, 1)[0];
      if (bestFrom) from = bestFrom.code;
    }
    let to = extractIataFromInput(rawTo, 3);
    if (!AIRPORTS[to] && rawTo.trim()) {
      const bestTo = searchAirports(rawTo, AIRPORTS, 1)[0];
      if (bestTo) to = bestTo.code;
    }
    let airlineCode = extractIataFromInput(rawAirline, 2);
    if (!AIRLINES[airlineCode] && rawAirline.trim()) {
      const bestAl = searchAirlines(rawAirline, AIRLINES, 1)[0];
      if (bestAl) airlineCode = bestAl.code;
    }

    if (!/^[A-Z]{3}$/.test(from) || !/^[A-Z]{3}$/.test(to)) {
      showToast('Select valid 3-letter origin and destination airports from the list');
      return;
    }
    if (from === to) {
      showToast('Origin and destination airports must be different');
      return;
    }
    if (!/^[A-Z0-9]{2}$/.test(airlineCode)) {
      showToast('Select a valid 2-character airline from the list');
      return;
    }

    const editId = (document.getElementById('editFlightId') as HTMLInputElement).value;
    const dateVal = (document.getElementById('inputDate') as HTMLInputElement).value;
    const statusSel = (document.getElementById('inputStatus') as HTMLSelectElement).value;
    const resolvedStatus: FlightRecord['status'] =
      statusSel === 'auto' ? (dateVal > state.todayIso ? 'upcoming' : 'past') : (statusSel as FlightRecord['status']);

    const rawOp = (document.getElementById('inputOperatingAirline') as HTMLInputElement).value;
    const opCode = rawOp.trim() ? extractIataFromInput(rawOp, 2) : '';

    const existingEditing = editId ? state.flights.find((x) => x.id === editId) : undefined;
    const record: FlightRecord = {
      id: editId || `f_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      from,
      to,
      airline: airlineCode,
      flightNo: normalizeManualFlightNo(
        (document.getElementById('inputFlightNo') as HTMLInputElement).value,
        airlineCode
      ),
      date: dateVal,
      status: resolvedStatus,
      depTime: (document.getElementById('inputDepTime') as HTMLInputElement).value,
      arrTime: (document.getElementById('inputArrTime') as HTMLInputElement).value,
      pnr: (document.getElementById('inputPnr') as HTMLInputElement).value.trim().toUpperCase(),
      seat: (document.getElementById('inputSeat') as HTMLInputElement).value.trim().toUpperCase(),
      cabin: normalizeCabin((document.getElementById('inputCabin') as HTMLSelectElement).value),
      aircraft: (document.getElementById('inputAircraft') as HTMLInputElement).value.trim(),
      operatingAirline: /^[A-Z0-9]{2}$/.test(opCode) ? opCode : '',
      source: existingEditing?.source || 'manual'
    };

    const prevCount = state.flights.length;
    if (editId) {
      const idx = state.flights.findIndex((x) => x.id === editId);
      if (idx >= 0) state.flights[idx] = record;
    } else {
      state.flights.push(record);
    }
    closeFlightModal();
    refreshAll();
    const afterCount = state.flights.length;

    if (!editId && afterCount === prevCount) {
      showToast(`Exact duplicate ${record.flightNo} merged automatically`);
    } else if (state.ambiguousGroups.some((g) => g.flights.some((f) => f.id === record.id))) {
      showToast(`Logged ${record.flightNo} — possible duplicate flagged in Flights`);
    } else {
      showToast(editId ? 'Flight updated' : `Logged ${record.flightNo} (${record.from} → ${record.to})`);
    }
  });

  // Settings / Backup Modal
  document.getElementById('openSettingsBtn')?.addEventListener('click', openSettingsModal);
  document.getElementById('closeSettingsModalBtn')?.addEventListener('click', closeSettingsModal);

  document.getElementById('driveBackupBtn')?.addEventListener('click', () => driveSync('backup'));
  document.getElementById('driveRestoreBtn')?.addEventListener('click', () => driveSync('restore'));

  document.getElementById('exportJsonBtn')?.addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(state.flights, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `stubatlas_flights_${state.todayIso}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast('Exported flights JSON backup');
  });

  document.getElementById('importJsonInput')?.addEventListener('change', (e) => {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    const r = new FileReader();
    r.onload = () => {
      try {
        const parsed = JSON.parse(String(r.result || '[]'));
        if (!Array.isArray(parsed)) throw new Error('Invalid JSON');
        const validated = parsed
          .map(validateFlightRecord)
          .filter((f): f is FlightRecord => f !== null);
        if (parsed.length > 0 && validated.length === 0) {
          throw new Error('No valid flight records found');
        }
        state.flights = validated;
        refreshAll();
        closeSettingsModal();
        showToast(`Imported ${validated.length} flights from backup`);
      } catch {
        showToast('Invalid JSON backup file');
      }
    };
    r.readAsText(file);
    input.value = '';
  });

  document.getElementById('clearScannedCacheBtn')?.addEventListener('click', async () => {
    await AeroDB.clearStore('scannedMsgs');
    showToast('Incremental Gmail scan cache cleared — next scan will re-read all emails');
  });

  document.getElementById('clearAllFlightsBtn')?.addEventListener('click', () => {
    state.flights = [];
    refreshAll();
    closeSettingsModal();
    showToast('Cleared all flights from log');
  });
}

/** Tells someone who used StubAtlas (formerly AeroLog) before its rename, once, about its new name and address. */
function showRenameNoticeOnce(): void {
  let storage: Storage;
  try {
    storage = window.localStorage;
  } catch {
    return;
  }
  if (!takeRenameNotice(storage)) return;
  const notice = document.getElementById('renameNotice');
  notice?.classList.remove('hidden');
  document.getElementById('renameNoticeClose')?.addEventListener('click', () => notice?.classList.add('hidden'));
}

window.addEventListener('DOMContentLoaded', async () => {
  // before anything is saved, so only data from earlier visits counts
  showRenameNoticeOnce();
  createIcons({ icons: APP_ICONS });
  updateCatalogStatusBanner();
  renderCountryOptions();
  setupAutocompletes();
  bindEvents();
  bindAccountEvents();
  initPwaControls(showToast);
  // the log is stored encrypted: read it before drawing anything from it
  await loadUserState();
  renderStats();
  renderFlightsList();
  renderAirlinesChecklist();
  renderConnectedAccounts();
  renderScanKeywords();
  syncPassengerFilterInputs();
  mapController.init();

  scheduleBackgroundDuplicateCheck(50);
  window.setInterval(() => {
    runDuplicateCheck({ silentAuto: false });
  }, 30000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      scheduleBackgroundDuplicateCheck(100);
    }
  });

  void initAccount();
  catalogSyncPromise = syncGlobalCatalogs(AIRPORTS, AIRLINES, PLANES, () => {
    updateCatalogStatusBanner();
    renderStats();
    mapController.drawCountries();
    mapController.renderRoutes();
  });

  registerSW({
    immediate: true,
    onOfflineReady() {
      // Ready for offline PWA usage
    }
  });
});
