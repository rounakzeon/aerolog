/**
 * The four travel classes StubAtlas tracks, and the colour each one has on the map and in the log.
 *
 * Colours are fixed per class (never by rank or count), so a route keeps its colour whatever the
 * map filter shows. The set was checked for colour-blind safety on the map's dark land and sea:
 * every pair stays apart under protanopia and deuteranopia (OKLab ΔE ≥ 10.7) and under normal
 * vision (ΔE ≥ 18.1), and each colour has at least 3:1 contrast against the map.
 */
export const CABIN_CLASSES = ['Economy', 'Premium Economy', 'Business', 'First'] as const;

export type CabinClass = (typeof CABIN_CLASSES)[number];

export const DEFAULT_CABIN: CabinClass = 'Economy';

export const CABIN_COLORS: Record<CabinClass, string> = {
  Economy: '#0ea5e9',
  'Premium Economy': '#10b981',
  Business: '#8b5cf6',
  First: '#d97706'
};

/** Short labels for tight spots (map legend on phones). */
export const CABIN_SHORT_LABELS: Record<CabinClass, string> = {
  Economy: 'Economy',
  'Premium Economy': 'Prem. Eco',
  Business: 'Business',
  First: 'First'
};

/** Single-letter fare-class / cabin codes used on boarding passes and in airline systems. */
const CABIN_LETTER: Record<string, CabinClass> = {
  F: 'First',
  A: 'First',
  P: 'First',
  J: 'Business',
  C: 'Business',
  D: 'Business',
  I: 'Business',
  Z: 'Business',
  R: 'Business',
  W: 'Premium Economy',
  Y: 'Economy',
  M: 'Economy'
};

/**
 * Maps any cabin text (stored data, imports, email wording, old app values such as "Basic Economy"
 * or "Private / Charter") onto one of the four classes. Anything unrecognised is Economy.
 */
export function normalizeCabin(raw: unknown): CabinClass {
  const s = String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s_\-/]+/g, ' ');
  if (!s) return DEFAULT_CABIN;
  const exact = CABIN_CLASSES.find((c) => c.toLowerCase() === s);
  if (exact) return exact;
  if (/^[a-z]$/.test(s)) return CABIN_LETTER[s.toUpperCase()] || DEFAULT_CABIN;

  // Premium economy first: its names contain "economy" and sometimes "premium"/"plus"
  if (
    /\bprem(?:ium)?\.? ?eco/.test(s) ||
    /\bpremium (?:select|plus|comfort|cabin)\b/.test(s) ||
    /\b(?:world )?traveller plus\b/.test(s) ||
    /^premium$/.test(s)
  ) {
    return 'Premium Economy';
  }
  if (/\bfirst\b|\bsuites?\b|\bla premi[eè]re\b/.test(s)) return 'First';
  if (
    /\bbusiness\b|\bbiz\b|\bclub (?:world|europe|class)\b|\bupper class\b|\bpolaris\b|\bdelta one\b|\bmint\b|\bqsuite\b|^club$|^upper$|^j class$/.test(
      s
    )
  ) {
    return 'Business';
  }
  return DEFAULT_CABIN;
}

/** Drawing order: higher classes on top so the rarer routes are not hidden under economy arcs. */
export function cabinRank(c: CabinClass): number {
  return CABIN_CLASSES.indexOf(c);
}
