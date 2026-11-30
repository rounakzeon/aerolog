import type { CabinClass } from './data/cabins';

export type { CabinClass };

export type FlightStatus = 'past' | 'upcoming' | 'auto';

export interface Airport {
  code: string;
  city: string;
  name: string;
  country: string;
  countryName: string;
  lat: number;
  lng: number;
}

export interface Airline {
  code: string;
  icao: string;
  name: string;
  country: string;
  type: string;
  active: boolean;
  isCatalogOnly?: boolean;
  hubs?: string;
  destinations?: number;
  fleet?: number;
  aliases?: string[];
  countsAs?: string;
  note?: string;
  color: string;
  accent: string;
  textColor: string;
}

export type FlightSource = 'baseline' | 'manual' | 'scan';

export type ContinentCode = 'ALL' | 'AS' | 'EU' | 'NA' | 'SA' | 'AF' | 'OC';

export interface PassengerFilterConfig {
  enabled: boolean;
  keyword: string;
}

export interface FlightRecord {
  id: string;
  date: string;
  airline: string;
  flightNo: string;
  from: string;
  to: string;
  depTime: string;
  arrTime: string;
  pnr: string;
  seat: string;
  /** Always one of the four classes: Economy, Premium Economy, Business, First */
  cabin: CabinClass;
  aircraft?: string;
  operatingAirline?: string;
  status: FlightStatus;
  source?: FlightSource;
  /**
   * True when the flight came from authoritative data (airline Schema.org markup or a boarding-pass
   * barcode) or the user explicitly reviewed and imported it. Verified flights are never removed by
   * the automatic hallucination clean-up.
   */
  verified?: boolean;
}

export interface ConnectedAccount {
  email: string;
  provider: string;
  lastSynced: string;
  foundCount: number;
  isBaseline?: boolean;
}

export interface ScanKeywords {
  tickets: string[];
  airlines: string[];
}

export type PassengerMatchStatus = 'matched' | 'unknown' | 'mismatch';

/** Where a scanned flight came from, strongest first. */
export type ScanEvidence = 'structured' | 'boarding_pass' | 'text';

/** Why a plausible flight was surfaced for manual review instead of being auto-imported. */
export type ScanReviewReason =
  | 'unusual_route'
  | 'airline_not_verified'
  | 'airport_not_in_catalog'
  | 'year_inferred'
  | 'ambiguous_date';

export interface ScannedCandidate {
  cid: string;
  source: string;
  airline: string;
  flightNo: string;
  from: string;
  to: string;
  routeMissing: boolean;
  date: string;
  depTime: string;
  arrTime: string;
  pnr: string;
  seat: string;
  cabin: string;
  status: 'past' | 'upcoming';
  isCancelled: boolean;
  isDuplicate: boolean;
  isScheduleUpdate?: boolean;
  updateExistingId?: string;
  passengers?: string[];
  passengerMatchStatus?: PassengerMatchStatus;
  evidence: ScanEvidence;
  reviewReasons?: ScanReviewReason[];
  /** Route as read from the email, set once the user changes the airport codes by hand */
  originalRoute?: { from: string; to: string };
  selected: boolean;
}

export interface CorridorGroup {
  from: string;
  to: string;
  airline: string;
  cabin: CabinClass;
  upcoming: boolean;
  flights: FlightRecord[];
}

export type DuplicateReason =
  | 'exact_conflict_meta'
  | 'same_pnr_route'
  | 'adjacent_date_flight'
  | 'same_route_date';

export interface AutoDedupResult {
  flights: FlightRecord[];
  removedCount: number;
  mergedPairs: Array<{
    keptId: string;
    removedId: string;
    flightNo: string;
    date: string;
  }>;
}

export interface AmbiguousDuplicateGroup {
  groupId: string;
  reason: DuplicateReason;
  reasonLabel: string;
  explanation: string;
  recommendedKeepId: string;
  flights: FlightRecord[];
  suggestedRemoveIds: string[];
  pairKeys: string[];
}

