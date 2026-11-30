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
  cabin: string;
  aircraft?: string;
  operatingAirline?: string;
  status: FlightStatus;
  source?: FlightSource;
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
  selected: boolean;
}

export interface CorridorGroup {
  from: string;
  to: string;
  airline: string;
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

