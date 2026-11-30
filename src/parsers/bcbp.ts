// IATA Resolution 792 Bar Coded Boarding Pass (BCBP) decoder.
// Layout: "M" + leg count + passenger name(20) + e-ticket flag(1), then per leg:
// PNR(7) from(3) to(3) carrier(3) flight(5) julian date(3) cabin(1) seat(4) sequence(5)
// passenger status(1) size of variable field(2, hex) + variable field.

import { inferDateForDayOfYear } from './dateTime';

export interface BcbpLeg {
  passenger: string;
  pnr: string;
  from: string;
  to: string;
  carrier: string;
  flightNumber: string;
  dayOfYear: number;
  date: string | null;
  compartment: string;
  seat: string;
}

const HEADER_RE = /(?:^|[^A-Z0-9])M([1-4])([A-Z0-9 /.'\-]{20})([A-Z ])/g;

function parseLegAt(s: string, pos: number): { leg: Omit<BcbpLeg, 'passenger' | 'date'>; next: number } | null {
  // Mandatory fields up to the seat (29 chars) are required; printed/OCR'd strings are often cut
  // after the seat, so the trailing sequence/status/size fields are optional.
  if (pos + 29 > s.length) return null;
  const pnr = s.slice(pos, pos + 7).trim();
  const from = s.slice(pos + 7, pos + 10);
  const to = s.slice(pos + 10, pos + 13);
  const carrier = s.slice(pos + 13, pos + 16).trim();
  const flightRaw = s.slice(pos + 16, pos + 21);
  const julianRaw = s.slice(pos + 21, pos + 24);
  const compartment = s.slice(pos + 24, pos + 25);
  const seatRaw = s.slice(pos + 25, pos + 29);
  const sizeHex = pos + 37 <= s.length ? s.slice(pos + 35, pos + 37) : '';

  if (!/^[A-Z0-9]{5,7}$/.test(pnr)) return null;
  if (!/^[A-Z]{3}$/.test(from) || !/^[A-Z]{3}$/.test(to) || from === to) return null;
  if (!/^[A-Z0-9]{2,3}$/.test(carrier)) return null;
  const fm = flightRaw.match(/^\s*(\d{1,4})\s*([A-Z])?\s*$/);
  if (!fm) return null;
  if (!/^[\d ]{3}$/.test(julianRaw)) return null;
  if (!/^[0-9A-Z ]{4}$/.test(seatRaw) || !/^[A-Z ]$/.test(compartment)) return null;
  const dayOfYear = parseInt(julianRaw.trim(), 10);
  if (!Number.isFinite(dayOfYear) || dayOfYear < 1 || dayOfYear > 366) return null;
  const size = /^[0-9A-F]{2}$/i.test(sizeHex) ? parseInt(sizeHex, 16) : 0;

  return {
    leg: {
      pnr,
      from,
      to,
      carrier,
      flightNumber: String(parseInt(fm[1], 10)),
      dayOfYear,
      compartment: compartment.trim(),
      seat: seatRaw.trim().replace(/^0+(?=\d)/, '')
    },
    next: pos + 37 + size
  };
}

/** Finds and decodes every BCBP barcode string (and every leg in it) contained in `raw`. */
export function decodeBcbpStrings(raw: string, refIso: string): BcbpLeg[] {
  if (!raw || raw.indexOf('M') === -1) return [];
  const out: BcbpLeg[] = [];
  HEADER_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = HEADER_RE.exec(raw)) !== null) {
    const legCount = parseInt(m[1], 10);
    const passenger = m[2].trim();
    let pos = m.index + m[0].length;
    const legs: BcbpLeg[] = [];
    for (let i = 0; i < legCount; i++) {
      const parsed = parseLegAt(raw, pos);
      if (!parsed) break;
      legs.push({ ...parsed.leg, passenger, date: inferDateForDayOfYear(parsed.leg.dayOfYear, refIso) });
      pos = parsed.next;
    }
    if (legs.length) {
      out.push(...legs);
      HEADER_RE.lastIndex = Math.max(HEADER_RE.lastIndex, pos);
    }
  }
  return out;
}
