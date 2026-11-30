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

// 60 curated airports (original 33 + 27 modern Indian & international airports from v2 upgrade)
export const CURATED_AIRPORTS: Record<string, Airport> = {
  BLR: { code: 'BLR', city: 'Bengaluru', name: 'Kempegowda Intl', country: 'IN', countryName: 'India', lat: 13.1979, lng: 77.7063 },
  CCU: { code: 'CCU', city: 'Kolkata', name: 'Netaji Subhas Chandra Bose Intl', country: 'IN', countryName: 'India', lat: 22.6547, lng: 88.4467 },
  BOM: { code: 'BOM', city: 'Mumbai', name: 'Chhatrapati Shivaji Maharaj Intl', country: 'IN', countryName: 'India', lat: 19.0887, lng: 72.8679 },
  DEL: { code: 'DEL', city: 'New Delhi', name: 'Indira Gandhi Intl', country: 'IN', countryName: 'India', lat: 28.5665, lng: 77.1031 },
  MAA: { code: 'MAA', city: 'Chennai', name: 'Chennai Intl', country: 'IN', countryName: 'India', lat: 12.9900, lng: 80.1693 },
  HYD: { code: 'HYD', city: 'Hyderabad', name: 'Rajiv Gandhi Intl', country: 'IN', countryName: 'India', lat: 17.2313, lng: 78.4299 },
  CCJ: { code: 'CCJ', city: 'Kozhikode', name: 'Calicut Intl', country: 'IN', countryName: 'India', lat: 11.1368, lng: 75.9553 },
  COK: { code: 'COK', city: 'Kochi', name: 'Cochin Intl', country: 'IN', countryName: 'India', lat: 10.1520, lng: 76.4019 },
  AMD: { code: 'AMD', city: 'Ahmedabad', name: 'Sardar Vallabhbhai Patel Intl', country: 'IN', countryName: 'India', lat: 23.0772, lng: 72.6347 },
  PNQ: { code: 'PNQ', city: 'Pune', name: 'Pune Airport', country: 'IN', countryName: 'India', lat: 18.5821, lng: 73.9197 },
  BDQ: { code: 'BDQ', city: 'Vadodara', name: 'Vadodara Airport', country: 'IN', countryName: 'India', lat: 22.3362, lng: 73.2263 },
  IXE: { code: 'IXE', city: 'Mangaluru', name: 'Mangaluru Intl', country: 'IN', countryName: 'India', lat: 12.9613, lng: 74.8901 },
  VTZ: { code: 'VTZ', city: 'Visakhapatnam', name: 'Visakhapatnam Airport', country: 'IN', countryName: 'India', lat: 17.7212, lng: 83.2245 },
  GOX: { code: 'GOX', city: 'Goa (Mopa)', name: 'Manohar Intl Airport', country: 'IN', countryName: 'India', lat: 15.7312, lng: 73.8682 },
  GOI: { code: 'GOI', city: 'Goa (Dabolim)', name: 'Dabolim Airport', country: 'IN', countryName: 'India', lat: 15.3808, lng: 73.8314 },
  AYJ: { code: 'AYJ', city: 'Ayodhya', name: 'Maharishi Valmiki Intl', country: 'IN', countryName: 'India', lat: 26.7484, lng: 82.1507 },
  RQY: { code: 'RQY', city: 'Shivamogga', name: 'Kuvempu Airport', country: 'IN', countryName: 'India', lat: 13.8965, lng: 75.5966 },
  HSR: { code: 'HSR', city: 'Rajkot', name: 'Rajkot Intl (Hirasar)', country: 'IN', countryName: 'India', lat: 22.3822, lng: 71.0315 },
  BBI: { code: 'BBI', city: 'Bhubaneswar', name: 'Biju Patnaik Intl', country: 'IN', countryName: 'India', lat: 20.2444, lng: 85.8178 },
  SXR: { code: 'SXR', city: 'Srinagar', name: 'Sheikh ul-Alam Intl', country: 'IN', countryName: 'India', lat: 33.9871, lng: 74.7742 },
  IXL: { code: 'IXL', city: 'Leh', name: 'Kushok Bakula Rimpochee', country: 'IN', countryName: 'India', lat: 34.1359, lng: 77.5465 },
  SHL: { code: 'SHL', city: 'Shillong', name: 'Shillong Airport', country: 'IN', countryName: 'India', lat: 25.7036, lng: 91.9787 },
  HKT: { code: 'HKT', city: 'Phuket', name: 'Phuket Intl', country: 'TH', countryName: 'Thailand', lat: 8.1132, lng: 98.3169 },
  BKK: { code: 'BKK', city: 'Bangkok', name: 'Suvarnabhumi Airport', country: 'TH', countryName: 'Thailand', lat: 13.6900, lng: 100.7501 },
  DMK: { code: 'DMK', city: 'Bangkok', name: 'Don Mueang Intl', country: 'TH', countryName: 'Thailand', lat: 13.9126, lng: 100.6068 },
  SIN: { code: 'SIN', city: 'Singapore', name: 'Changi Airport', country: 'SG', countryName: 'Singapore', lat: 1.3502, lng: 103.9940 },
  KUL: { code: 'KUL', city: 'Kuala Lumpur', name: 'Kuala Lumpur Intl', country: 'MY', countryName: 'Malaysia', lat: 2.7456, lng: 101.7100 },
  LGK: { code: 'LGK', city: 'Langkawi', name: 'Langkawi Intl', country: 'MY', countryName: 'Malaysia', lat: 6.3297, lng: 99.7287 },
  DXB: { code: 'DXB', city: 'Dubai', name: 'Dubai Intl', country: 'AE', countryName: 'United Arab Emirates', lat: 25.2528, lng: 55.3644 },
  AUH: { code: 'AUH', city: 'Abu Dhabi', name: 'Zayed Intl', country: 'AE', countryName: 'United Arab Emirates', lat: 24.4330, lng: 54.6511 },
  DOH: { code: 'DOH', city: 'Doha', name: 'Hamad Intl', country: 'QA', countryName: 'Qatar', lat: 25.2611, lng: 51.5651 },
  LHR: { code: 'LHR', city: 'London', name: 'Heathrow Airport', country: 'GB', countryName: 'United Kingdom', lat: 51.4706, lng: -0.4619 },
  FRA: { code: 'FRA', city: 'Frankfurt', name: 'Frankfurt Airport', country: 'DE', countryName: 'Germany', lat: 50.0333, lng: 8.5706 },
  ZRH: { code: 'ZRH', city: 'Zürich', name: 'Zürich Airport', country: 'CH', countryName: 'Switzerland', lat: 47.4647, lng: 8.5492 },
  CDG: { code: 'CDG', city: 'Paris', name: 'Charles de Gaulle', country: 'FR', countryName: 'France', lat: 49.0097, lng: 2.5479 },
  AMS: { code: 'AMS', city: 'Amsterdam', name: 'Schiphol Airport', country: 'NL', countryName: 'Netherlands', lat: 52.3086, lng: 4.7639 },
  IST: { code: 'IST', city: 'Istanbul', name: 'Istanbul Airport', country: 'TR', countryName: 'Turkey', lat: 41.2753, lng: 28.7519 },
  TOS: { code: 'TOS', city: 'Tromsø', name: 'Tromsø Langnes', country: 'NO', countryName: 'Norway', lat: 69.6833, lng: 18.9189 },
  RVN: { code: 'RVN', city: 'Rovaniemi', name: 'Rovaniemi Airport', country: 'FI', countryName: 'Finland', lat: 66.5648, lng: 25.8304 },
  HKG: { code: 'HKG', city: 'Hong Kong', name: 'Hong Kong Intl', country: 'HK', countryName: 'Hong Kong', lat: 22.3089, lng: 113.9150 },
  TPE: { code: 'TPE', city: 'Taipei', name: 'Taoyuan Intl', country: 'TW', countryName: 'Taiwan', lat: 25.0777, lng: 121.2330 },
  NRT: { code: 'NRT', city: 'Tokyo', name: 'Narita Intl', country: 'JP', countryName: 'Japan', lat: 35.7647, lng: 140.3860 },
  HND: { code: 'HND', city: 'Tokyo (Haneda)', name: 'Tokyo Haneda Intl', country: 'JP', countryName: 'Japan', lat: 35.5494, lng: 139.7798 },
  KIX: { code: 'KIX', city: 'Osaka', name: 'Kansai Intl', country: 'JP', countryName: 'Japan', lat: 34.4347, lng: 135.2441 },
  NGO: { code: 'NGO', city: 'Nagoya', name: 'Chubu Centrair Intl', country: 'JP', countryName: 'Japan', lat: 34.8584, lng: 136.8054 },
  ICN: { code: 'ICN', city: 'Seoul', name: 'Incheon Intl', country: 'KR', countryName: 'South Korea', lat: 37.4691, lng: 126.4510 },
  PUS: { code: 'PUS', city: 'Busan', name: 'Gimhae Intl', country: 'KR', countryName: 'South Korea', lat: 35.1796, lng: 128.9382 },
  HAN: { code: 'HAN', city: 'Hanoi', name: 'Noi Bai Intl', country: 'VN', countryName: 'Vietnam', lat: 21.2212, lng: 105.8072 },
  DAD: { code: 'DAD', city: 'Da Nang', name: 'Da Nang Intl', country: 'VN', countryName: 'Vietnam', lat: 16.0439, lng: 108.1994 },
  SGN: { code: 'SGN', city: 'Ho Chi Minh City', name: 'Tan Son Nhat Intl', country: 'VN', countryName: 'Vietnam', lat: 10.8188, lng: 106.6519 },
  CEB: { code: 'CEB', city: 'Cebu', name: 'Mactan-Cebu Intl', country: 'PH', countryName: 'Philippines', lat: 10.3075, lng: 123.9794 },
  MPH: { code: 'MPH', city: 'Caticlan (Boracay)', name: 'Godofredo P. Ramos', country: 'PH', countryName: 'Philippines', lat: 11.9244, lng: 121.9540 },
  MNL: { code: 'MNL', city: 'Manila', name: 'Ninoy Aquino Intl', country: 'PH', countryName: 'Philippines', lat: 14.5086, lng: 121.0198 },
  ALA: { code: 'ALA', city: 'Almaty', name: 'Almaty Intl', country: 'KZ', countryName: 'Kazakhstan', lat: 43.3521, lng: 77.0405 },
  SCO: { code: 'SCO', city: 'Aktau', name: 'Aktau Intl', country: 'KZ', countryName: 'Kazakhstan', lat: 43.8601, lng: 51.0920 },
  JFK: { code: 'JFK', city: 'New York', name: 'John F. Kennedy Intl', country: 'US', countryName: 'United States of America', lat: 40.6398, lng: -73.7789 },
  SYD: { code: 'SYD', city: 'Sydney', name: 'Kingsford Smith', country: 'AU', countryName: 'Australia', lat: -33.9461, lng: 151.1770 },
  MLE: { code: 'MLE', city: 'Malé', name: 'Velana Intl', country: 'MV', countryName: 'Maldives', lat: 4.1918, lng: 73.5291 },
  DAC: { code: 'DAC', city: 'Dhaka', name: 'Hazrat Shahjalal Intl', country: 'BD', countryName: 'Bangladesh', lat: 23.8433, lng: 90.3978 },
  PBH: { code: 'PBH', city: 'Paro', name: 'Paro Intl', country: 'BT', countryName: 'Bhutan', lat: 27.4032, lng: 89.4246 }
};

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
