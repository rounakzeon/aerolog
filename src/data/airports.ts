import type { Airport } from '../types';

const regionDisplay =
  typeof Intl !== 'undefined' && typeof Intl.DisplayNames === 'function'
    ? new Intl.DisplayNames(['en'], { type: 'region' })
    : null;

const COUNTRY_NAME_ALIASES: Record<string, string> = {
  US: 'United States of America',
  GB: 'United Kingdom',
  AE: 'United Arab Emirates',
  KR: 'South Korea',
  TW: 'Taiwan',
  VN: 'Vietnam',
  TR: 'Turkey',
  RU: 'Russia',
  CZ: 'Czechia'
};

export function resolveCountryName(isoOrName: string): string {
  const clean = String(isoOrName || '').trim();
  if (!clean) return 'Unknown';
  const upper = clean.toUpperCase();
  if (/^[A-Z]{2}$/.test(upper)) {
    if (COUNTRY_NAME_ALIASES[upper]) return COUNTRY_NAME_ALIASES[upper];
    try {
      const resolved = regionDisplay?.of(upper);
      if (resolved && resolved !== upper) return resolved;
    } catch {
      // ignore unsupported region code
    }
  }
  return clean;
}

import { buildGlobalAirportsRecord } from './globalAirports';

// Exhaustive curated offline airport catalog (all active Indian airports + global commercial hubs across all continents)
export const CURATED_AIRPORTS: Record<string, Airport> = buildGlobalAirportsRecord(resolveCountryName);

export const BASELINE_PLANES: string[] = [
  'Airbus A320',
  'Airbus A320neo',
  'Airbus A321',
  'Airbus A321neo',
  'Airbus A330-300',
  'Airbus A350-900',
  'Airbus A350-1000',
  'Airbus A380-800',
  'ATR 72-600',
  'Boeing 737 MAX 8',
  'Boeing 737-800',
  'Boeing 777-300ER',
  'Boeing 787-8 Dreamliner',
  'Boeing 787-9 Dreamliner',
  'CRJ-900',
  'Embraer E175'
];
