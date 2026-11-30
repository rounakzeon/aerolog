// Date and time mention extraction for flight emails. Every mention keeps its position so callers can
// associate it with the nearest flight, and carries flags describing how trustworthy it is.

const MONTH_RE =
  '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12
};

function monthNumber(name: string): number {
  return MONTHS[name.slice(0, 3).toLowerCase()] || 0;
}

const DAY_MS = 86400000;

export function isoToUtcMs(iso: string): number {
  return Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);
}

export function isValidCalendarDate(y: number, m: number, d: number): boolean {
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return false;
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function toIso(y: number, m: number, d: number): string {
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/**
 * Picks the year for a date printed without one, relative to the email's date. Upcoming dates are
 * preferred (bookings and boarding passes precede travel); past dates are only chosen when much
 * closer (receipts sent after the trip). Returns null when no candidate is plausible.
 */
export function inferYearForMonthDay(
  month: number,
  day: number,
  refIso: string
): { iso: string; ambiguous: boolean } | null {
  const ref = isoToUtcMs(refIso);
  const refYear = parseInt(refIso.slice(0, 4), 10);
  const scored: Array<{ iso: string; cost: number }> = [];
  for (const y of [refYear - 1, refYear, refYear + 1]) {
    if (!isValidCalendarDate(y, month, day)) continue;
    const diffDays = (Date.UTC(y, month - 1, day) - ref) / DAY_MS;
    if (diffDays < -300 || diffDays > 340) continue;
    scored.push({ iso: toIso(y, month, day), cost: diffDays >= -2 ? Math.max(0, diffDays) : -diffDays * 3 });
  }
  if (scored.length === 0) return null;
  scored.sort((a, b) => a.cost - b.cost);
  const ambiguous = scored.length > 1 && scored[0].cost > 0 && scored[0].cost / scored[1].cost > 0.6;
  return { iso: scored[0].iso, ambiguous };
}

export function inferDateForDayOfYear(dayOfYear: number, refIso: string): string | null {
  const refYear = parseInt(refIso.slice(0, 4), 10);
  let best: { iso: string; cost: number } | null = null;
  const ref = isoToUtcMs(refIso);
  for (const y of [refYear - 1, refYear, refYear + 1]) {
    const dt = new Date(Date.UTC(y, 0, dayOfYear));
    if (dt.getUTCFullYear() !== y) continue;
    const diffDays = (dt.getTime() - ref) / DAY_MS;
    const cost = diffDays >= -2 ? Math.max(0, diffDays) : -diffDays * 3;
    if (!best || cost < best.cost) best = { iso: dt.toISOString().slice(0, 10), cost };
  }
  return best ? best.iso : null;
}

export interface DateMention {
  iso: string;
  index: number;
  end: number;
  /** The year was not printed and had to be inferred. */
  yearInferred: boolean;
  /** Year inference had two comparable candidates. */
  ambiguous: boolean;
  /** Labelled as booking/issue/payment/birth/expiry/deadline date, never a travel date. */
  excluded: boolean;
  /** Labelled as the original/previous date in a schedule change. */
  superseded: boolean;
}

// A label may sit on the previous line (label cell / <br> / value), so allow one line break.
const LABEL_TAIL = '(?:[^\\n\\d]{0,24}\\n)?[^\\n\\d]{0,24}$';

// Labels that, right before a date, mean it is not the travel date.
const NON_TRAVEL_DATE_LABEL = new RegExp(
  '(?:\\b(?:booking|booked|issue|issued|purchase|purchased|payment|paid|transaction|invoice|order|ordered|creation|created|generated|printed|modified|requested|cancell?ation|cancell?ed|refund(?:ed)?|e-?mail)\\s*(?:date|on|at|time|dt)\\b' +
    '|\\bdate\\s+of\\s+(?:booking|issue|issuance|purchase|payment|transaction|invoice|birth|expiry|cancell?ation)\\b' +
    '|\\b(?:birth|dob|d\\.o\\.b|born|expiry|expires?|expiration|valid(?:ity)?|until|till|deadline|last\\s+date|book\\s+(?:by|before)|offer\\s+(?:ends|valid)|sale\\s+ends|due(?:\\s+date)?|statement\\s+date|bill(?:ing)?\\s+date|sent(?:\\s+on)?|received(?:\\s+on)?|issued)\\b)' +
    LABEL_TAIL,
  'i'
);
const SUPERSEDED_LABEL = /\b(?:original(?:ly)?|old|previous(?:ly)?|earlier|initial(?:ly)?|was\s+scheduled|instead\s+of)\b[^\n]{0,40}$/i;

function lookback(text: string, index: number, floor: number, span: number): string {
  return text.slice(Math.max(floor, index - span), index);
}

/**
 * Finds every date mention in normalized text. `refIso` is the email's sent date (or today) and is
 * used both to infer missing years and to discard implausible years (birth dates, passport expiry).
 */
export function findDateMentions(text: string, refIso: string, hasSentDate: boolean): DateMention[] {
  const raw: Array<{ y?: number; m: number; d: number; index: number; end: number; numericAmbiguous?: boolean }> = [];
  const push = (y: number | undefined, m: number, d: number, index: number, end: number, numericAmbiguous = false) => {
    raw.push({ y, m, d, index, end, numericAmbiguous });
  };
  const yearOf = (s: string | undefined): number | undefined => {
    if (!s) return undefined;
    const n = parseInt(s, 10);
    return s.length === 2 ? 2000 + n : n;
  };

  let m: RegExpExecArray | null;
  // 1. ISO-like: 2027-01-15, 2027/01/15, 2027.01.15 (optionally followed by a time)
  const isoRe = /\b((?:19|20)\d{2})[-/.](\d{1,2})[-/.](\d{1,2})(?=T|\b)/g;
  while ((m = isoRe.exec(text)) !== null) push(+m[1], +m[2], +m[3], m.index, m.index + m[0].length);

  // 2. Day Month [Year]: 15 Jan 2027, 15th January, 2027, 15-Jan-27, 15JAN27, 15 Jan'27, Sat, 15 Jan
  const dmyRe = new RegExp(
    `\\b(\\d{1,2})(?:st|nd|rd|th)?[\\s\\-/.]*${MONTH_RE}\\.?(?![a-z])(?:[\\s,\\-/.]*(?:'\\s?(\\d{2})(?!\\d)|((?:19|20)\\d{2})(?!\\d)|(\\d{2})(?![\\d:.h])))?`,
    'gi'
  );
  while ((m = dmyRe.exec(text)) !== null) {
    push(yearOf(m[3] || m[4] || m[5]), monthNumber(m[2]), +m[1], m.index, m.index + m[0].length);
  }

  // 3. Month Day[, Year]: Jan 15th, 2027 / January 15 2027 / Jan 15
  const mdyRe = new RegExp(`\\b${MONTH_RE}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?![\\d:.])(?:,?\\s*((?:19|20)\\d{2})(?!\\d))?`, 'gi');
  while ((m = mdyRe.exec(text)) !== null) {
    push(yearOf(m[3]), monthNumber(m[1]), +m[2], m.index, m.index + m[0].length);
  }

  // 4. Numeric D/M/Y or M/D/Y: 15.01.2027, 15/01/27, 01-15-2027
  const numRe = /\b(\d{1,2})([./-])(\d{1,2})\2((?:19|20)\d{2}|\d{2})(?![\d.:/-])/g;
  while ((m = numRe.exec(text)) !== null) {
    const a = +m[1];
    const b = +m[3];
    const y = yearOf(m[4])!;
    if (a > 12 && b <= 12) push(y, b, a, m.index, m.index + m[0].length);
    else if (b > 12 && a <= 12) push(y, a, b, m.index, m.index + m[0].length);
    else if (a <= 12 && b <= 12) push(y, b, a, m.index, m.index + m[0].length, a !== b);
  }

  // Resolve overlaps: earliest start wins, then longest match.
  raw.sort((p, q) => p.index - q.index || q.end - p.end);
  const kept: typeof raw = [];
  for (const r of raw) {
    const last = kept[kept.length - 1];
    if (last && r.index < last.end) continue;
    kept.push(r);
  }

  const ref = isoToUtcMs(refIso);
  const minMs = hasSentDate ? ref - 2 * 366 * DAY_MS : ref - 25 * 366 * DAY_MS;
  const maxMs = ref + (hasSentDate ? 400 : 2 * 366) * DAY_MS;

  const out: DateMention[] = [];
  let prevEnd = 0;
  for (const r of kept) {
    const before = lookback(text, r.index, prevEnd, 48);
    const excluded = NON_TRAVEL_DATE_LABEL.test(before);
    const superseded = SUPERSEDED_LABEL.test(lookback(text, r.index, 0, 60).split('\n').pop() || '');
    prevEnd = r.end;
    let iso: string | null = null;
    let yearInferred = false;
    let ambiguous = Boolean(r.numericAmbiguous);
    if (r.y !== undefined) {
      if (!isValidCalendarDate(r.y, r.m, r.d)) continue;
      iso = toIso(r.y, r.m, r.d);
      const t = isoToUtcMs(iso);
      if (t < minMs || t > maxMs) continue;
    } else {
      if (!isValidCalendarDate(2000, r.m, r.d) && !(r.m === 2 && r.d === 29)) continue;
      const inferred = inferYearForMonthDay(r.m, r.d, refIso);
      if (!inferred) continue;
      iso = inferred.iso;
      yearInferred = true;
      ambiguous = ambiguous || inferred.ambiguous;
    }
    out.push({ iso, index: r.index, end: r.end, yearInferred, ambiguous, excluded, superseded });
  }
  return out;
}

export interface TimeMention {
  hhmm: string;
  index: number;
  end: number;
  excluded: boolean;
  role?: 'dep' | 'arr';
}

const NON_FLIGHT_TIME_LABEL = new RegExp(
  '\\b(?:board(?:ing)?|gate|clos(?:e|es|ed|ing)|check[\\s-]?in|reporting|report|bag(?:gage)?\\s*drop|drop|latest|counter|duration|layover|lay-over|stop\\s*over|connection|travel\\s+time|journey\\s+time|flying\\s+time|flight\\s+time|total\\s+time|by|before|until|till|issued|booked|generated|printed|sent|transaction)\\b' +
    LABEL_TAIL,
  'i'
);
const DEP_LABEL = new RegExp('(?:\\b(?:dep(?:art(?:s|ure|ing)?)?|std|etd|take[\\s-]?off|leaves?)\\b|\\bfrom\\s*:)' + LABEL_TAIL, 'i');
const ARR_LABEL = new RegExp('(?:\\b(?:arr(?:iv(?:e|es|al|ing))?|sta|eta|land(?:s|ing)?)\\b|\\bto\\s*:)' + LABEL_TAIL, 'i');

/** Finds clock times (24h, 12h with AM/PM, "0615 hrs", "06h15"), flagging boarding/gate/duration times. */
export function findTimeMentions(text: string, blocked: Array<{ index: number; end: number }> = []): TimeMention[] {
  const found: Array<{ hhmm: string; index: number; end: number }> = [];
  const re = /\b(\d{1,2})(?:(:)|(\.)|(h))(\d{2})(?!\d)(?:\s*(?:hrs?|h)\b)?(?:\s*([AaPp])\.?\s?[Mm]\b\.?)?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const after = text.slice(m.index + m[0].length, m.index + m[0].length + 3);
    if (m[4] && /^\s*m/i.test(after)) continue; // "2h30m" duration
    if (m[3] && !m[6] && !/hrs?/i.test(m[0])) continue; // "2.30" price unless "6.15 pm"
    let h = parseInt(m[1], 10);
    const min = parseInt(m[5], 10);
    if (min > 59) continue;
    if (m[6]) {
      if (h < 1 || h > 12) continue;
      const pm = /p/i.test(m[6]);
      if (pm && h !== 12) h += 12;
      if (!pm && h === 12) h = 0;
    } else if (h > 23) {
      continue;
    }
    found.push({ hhmm: `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`, index: m.index, end: m.index + m[0].length });
  }
  const compactRe = /\b([01]\d|2[0-3])([0-5]\d)\s*(?:hrs|HRS|Hrs|hours)\b/g;
  while ((m = compactRe.exec(text)) !== null) {
    found.push({ hhmm: `${m[1]}:${m[2]}`, index: m.index, end: m.index + m[0].length });
  }
  found.sort((a, b) => a.index - b.index);

  const out: TimeMention[] = [];
  let prevEnd = 0;
  for (const f of found) {
    if (blocked.some((b) => f.index < b.end && f.end > b.index)) continue;
    if (out.length && f.index < out[out.length - 1].end) continue;
    const before = lookback(text, f.index, prevEnd, 40);
    const excluded = NON_FLIGHT_TIME_LABEL.test(before);
    const role = DEP_LABEL.test(before) ? 'dep' : ARR_LABEL.test(before) ? 'arr' : undefined;
    out.push({ ...f, excluded, role });
    prevEnd = f.end;
  }
  return out;
}

/** Legacy helper: first date in text as ISO, or null. */
export function firstDateIn(text: string, refIso: string): string | null {
  const d = findDateMentions(text, refIso, false).find((x) => !x.excluded);
  return d ? d.iso : null;
}
