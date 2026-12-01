import type { Airline } from '../types';
import { buildGlobalAirlinesRecord } from './globalAirlines';

export const WEB_CHECKIN_URLS: Record<string, string> = {
  '6E': 'https://www.goindigo.in/web-check-in.html',
  AI: 'https://www.airindia.com/in/en/manage/web-checkin.html',
  IX: 'https://www.airindiaexpress.com/checkin',
  QP: 'https://www.akasaair.com/check-in',
  SG: 'https://www.spicejet.com/',
  EK: 'https://www.emirates.com/english/manage-booking/online-check-in/',
  SQ: 'https://www.singaporeair.com/en_uk/plan-and-book/check-in-online/',
  MH: 'https://www.malaysiaairlines.com/hq/en/travel-info/check-in.html',
  BR: 'https://www.evaair.com/en-global/check-in/',
  VN: 'https://www.vietnamairlines.com/vn/en/travel-information/check-in',
  PR: 'https://www.philippineairlines.com/en/before-you-fly/check-in',
  QR: 'https://www.qatarairways.com/en/services-checking-in.html',
  EY: 'https://www.etihad.com/en/manage/check-in',
  LH: 'https://www.lufthansa.com/in/en/online-check-in',
  BA: 'https://www.britishairways.com/travel/olcilandingpageauthreq/public/en_gb',
  FR: 'https://www.ryanair.com/gb/en/check-in',
  U2: 'https://www.easyjet.com/en/help/boarding-and-flying/checking-in',
  W6: 'https://wizzair.com/en-gb/information-and-services/booking-information/check-in-and-boarding',
  DL: 'https://www.delta.com/us/en/check-in-security/overview',
  UA: 'https://www.united.com/en/us/checkin',
  AA: 'https://www.aa.com/i18n/plan-travel/check-in.jsp',
  QF: 'https://www.qantas.com/au/en/travel-info/check-in.html'
};

const INDIA_AND_LEGACY_AIRLINES: Record<string, Airline> = {
  // --- INDIA: 9 ACTIVE SCHEDULED PASSENGER AIRLINES ---
  '6E': {
    code: '6E',
    icao: 'IGO',
    name: 'IndiGo',
    country: 'IN',
    type: 'Mainline LCC',
    active: true,
    hubs: 'BLR, MAA, DEL, HYD, COK, CCU, BOM',
    destinations: 140,
    fleet: 422,
    color: '#1d4ed8',
    accent: '#38bdf8',
    textColor: '#ffffff'
  },
  AI: {
    code: 'AI',
    icao: 'AIC',
    name: 'Air India',
    country: 'IN',
    type: 'Flag Carrier',
    active: true,
    hubs: 'BLR, DEL, BOM',
    destinations: 85,
    fleet: 187,
    note: 'Vistara (UK) merged into Air India on 12 Nov 2024',
    color: '#b91c1c',
    accent: '#f59e0b',
    textColor: '#ffffff'
  },
  IX: {
    code: 'IX',
    icao: 'AXB',
    name: 'Air India Express',
    country: 'IN',
    type: 'Mainline LCC',
    active: true,
    hubs: 'BLR, DEL, BOM',
    destinations: 62,
    fleet: 106,
    aliases: ['I5'],
    note: 'Absorbed AIX Connect / AirAsia India (I5) in Oct 2024',
    color: '#ea580c',
    accent: '#fdba74',
    textColor: '#ffffff'
  },
  QP: {
    code: 'QP',
    icao: 'AKJ',
    name: 'Akasa Air',
    country: 'IN',
    type: 'Mainline LCC',
    active: true,
    hubs: 'BLR, BOM',
    destinations: 30,
    fleet: 43,
    color: '#5b21b6',
    accent: '#fb923c',
    textColor: '#ffffff'
  },
  SG: {
    code: 'SG',
    icao: 'SEJ',
    name: 'SpiceJet',
    country: 'IN',
    type: 'Mainline LCC',
    active: true,
    hubs: 'DEL, HYD',
    destinations: 63,
    fleet: 54,
    color: '#dc2626',
    accent: '#fde047',
    textColor: '#ffffff'
  },
  '9I': {
    code: '9I',
    icao: 'LLR',
    name: 'Alliance Air',
    country: 'IN',
    type: 'Regional (Govt)',
    active: true,
    hubs: 'BLR, MAA, DEL, HYD, CCU, BOM',
    destinations: 72,
    fleet: 21,
    color: '#0369a1',
    accent: '#f97316',
    textColor: '#ffffff'
  },
  S5: {
    code: 'S5',
    icao: 'SDG',
    name: 'Star Air',
    country: 'IN',
    type: 'Regional',
    active: true,
    hubs: 'BLR, HYD',
    destinations: 32,
    fleet: 11,
    color: '#1e3a8a',
    accent: '#eab308',
    textColor: '#ffffff'
  },
  IC: {
    code: 'IC',
    icao: 'GOA',
    name: 'FLY91',
    country: 'IN',
    type: 'Regional',
    active: true,
    hubs: 'Goa–Mopa (GOX)',
    destinations: 9,
    fleet: 6,
    color: '#0f766e',
    accent: '#2dd4bf',
    textColor: '#ffffff'
  },
  I7: {
    code: 'I7',
    icao: 'IOA',
    name: 'IndiaOne Air',
    country: 'IN',
    type: 'Regional Commuter',
    active: true,
    hubs: 'Bhubaneswar (BBI)',
    destinations: 7,
    fleet: 3,
    color: '#312e81',
    accent: '#fb923c',
    textColor: '#ffffff'
  },

  // --- INDIA: LEGACY / DEFUNCT ---
  UK: {
    code: 'UK',
    icao: 'VTI',
    name: 'Vistara',
    country: 'IN',
    type: 'Merged into Air India (Nov 2024)',
    active: false,
    hubs: 'DEL, BOM, BLR',
    destinations: 0,
    fleet: 0,
    color: '#581c87',
    accent: '#d97706',
    textColor: '#ffffff'
  },
  G8: {
    code: 'G8',
    icao: 'GOW',
    name: 'Go First (GoAir)',
    country: 'IN',
    type: 'Defunct (May 2023)',
    active: false,
    hubs: 'BOM, DEL',
    destinations: 0,
    fleet: 0,
    color: '#1e40af',
    accent: '#60a5fa',
    textColor: '#ffffff'
  },
  I5: {
    code: 'I5',
    icao: 'IAD',
    name: 'AIX Connect (AirAsia India)',
    country: 'IN',
    type: 'Merged into Air India Express (Oct 2024)',
    active: false,
    countsAs: 'IX',
    hubs: 'BLR, DEL',
    destinations: 0,
    fleet: 0,
    color: '#c2410c',
    accent: '#fb923c',
    textColor: '#ffffff'
  },
  '9W': {
    code: '9W',
    icao: 'JAI',
    name: 'Jet Airways',
    country: 'IN',
    type: 'Defunct (Apr 2019)',
    active: false,
    hubs: 'BOM, DEL',
    destinations: 0,
    fleet: 0,
    color: '#1e3a8a',
    accent: '#facc15',
    textColor: '#ffffff'
  },
  S2: {
    code: 'S2',
    icao: 'JLL',
    name: 'JetLite (Air Sahara)',
    country: 'IN',
    type: 'Defunct (Merged 2019)',
    active: false,
    hubs: 'DEL, BOM',
    destinations: 0,
    fleet: 0,
    color: '#1d4ed8',
    accent: '#fde047',
    textColor: '#ffffff'
  }
};

export const CURATED_AIRLINES: Record<string, Airline> = {
  ...buildGlobalAirlinesRecord(),
  ...INDIA_AND_LEGACY_AIRLINES
};

export function getAirlineMeta(code: string, airlines: Record<string, Airline>): Airline {
  return (
    airlines[code] || {
      code: code || '??',
      icao: '---',
      name: code || 'Unknown Airline',
      country: 'INT',
      type: 'Carrier',
      active: true,
      color: '#334155',
      accent: '#94a3b8',
      textColor: '#ffffff'
    }
  );
}

export function escapeHtmlText(str: unknown): string {
  return String(str ?? '').replace(/[&<>"']/g, (s) => {
    const map: Record<string, string> = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    };
    return map[s] || s;
  });
}

export function getAirlineSymbolSvg(code: string, airlines: Record<string, Airline>, size = 32): string {
  const a = getAirlineMeta(code, airlines);
  let motif = '';
  if (code === '6E') {
    motif = `<circle cx="11" cy="11" r="1.4" fill="${a.accent}"/><circle cx="15" cy="11" r="1.4" fill="#fff"/><circle cx="19" cy="11" r="1.4" fill="${a.accent}"/><circle cx="15" cy="7.5" r="1.4" fill="#fff"/><circle cx="15" cy="14.5" r="1.4" fill="${a.accent}"/>`;
  } else if (code === 'AI') {
    motif = `<path d="M9 15 L15 6 L21 15 Z" fill="none" stroke="${a.accent}" stroke-width="2" stroke-linejoin="round"/><circle cx="15" cy="12" r="1.6" fill="#fff"/>`;
  } else if (code === 'IX' || code === 'I5') {
    motif = `<path d="M10 7.5 L20 15.5 M20 7.5 L10 15.5" stroke="${a.accent}" stroke-width="2.4" stroke-linecap="round"/>`;
  } else if (code === 'QP') {
    motif = `<path d="M9.5 15.5 L15 6.5 L20.5 15.5" fill="none" stroke="${a.accent}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/><path d="M12.5 13 L17.5 13" stroke="#fff" stroke-width="1.6" stroke-linecap="round"/>`;
  } else if (code === 'SG') {
    motif = `<circle cx="10" cy="13.5" r="1.5" fill="${a.accent}"/><circle cx="14.5" cy="11" r="1.8" fill="#fff"/><circle cx="19.5" cy="8.5" r="2.1" fill="${a.accent}"/>`;
  } else if (code === 'UK') {
    motif = `<polygon points="15,6 17,11 22,11.5 18,14.5 19.5,19 15,16 10.5,19 12,14.5 8,11.5 13,11" fill="none" stroke="${a.accent}" stroke-width="1.5"/>`;
  } else if (code === 'S5') {
    motif = `<polygon points="15,6.5 16.8,10.5 21,10.8 17.8,13.5 18.8,17.5 15,15.3 11.2,17.5 12.2,13.5 9,10.8 13.2,10.5" fill="${a.accent}"/>`;
  } else if (code === 'IC') {
    motif = `<path d="M8.5 13.5 Q12 7.5 15 11.5 Q18 7.5 21.5 13.5" fill="none" stroke="${a.accent}" stroke-width="2.2" stroke-linecap="round"/>`;
  } else {
    motif = `<path d="M9 14.5 L15 7.5 L21 11.5 L15 12.5 Z" fill="${a.accent}"/>`;
  }
  return `<svg width="${size}" height="${size}" viewBox="0 0 30 30" class="shrink-0 rounded-lg shadow-sm" aria-hidden="true">
    <rect width="30" height="30" rx="7" fill="${a.color}"/>
    <rect x="0.75" y="0.75" width="28.5" height="28.5" rx="6.25" fill="none" stroke="rgba(255,255,255,0.22)" stroke-width="1"/>
    ${motif}
    <text x="15" y="25.5" text-anchor="middle" font-family="'JetBrains Mono Variable', 'JetBrains Mono', monospace" font-weight="700" font-size="8.2" fill="${a.textColor}">${escapeHtmlText(code)}</text>
  </svg>`;
}
