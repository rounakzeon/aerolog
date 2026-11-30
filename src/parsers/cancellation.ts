// Cancellation and promotion signals. Boilerplate ("If your flight is cancelled...", "cancellation
// charges apply") must never mark a confirmed booking as cancelled.

const CANCEL_PATTERNS = [
  /\b(?:has|have)\s+(?:now\s+)?been\s+(?:successfully\s+|fully\s+)?cancell?ed\b/i,
  /\b(?:is|are|was|were)\s+(?:now\s+)?(?:successfully\s+)?cancell?ed\b/i,
  /\bcancell?ation\s+(?:confirmation|confirmed|acknowledge?ment|request\s+(?:has\s+been\s+)?(?:received|processed|accepted|completed))\b/i,
  /\b(?:received|processed)\s+(?:your\s+)?(?:flight\s+)?(?:ticket\s+)?cancell?ation\b/i,
  /\b(?:booking|ticket|reservation|pnr|itinerary|trip)\s+cancell?ed\b/i,
  /\bcancell?ed\s+(?:booking|ticket|reservation|itinerary|trip|flight|segment|sector)s?\b/i
];
const CONDITIONAL_RE =
  /\b(?:if|in\s+case|when|whenever|should|may|might|could|would|will|unless|whether|otherwise|any|policy|charges?|fees?)\b/i;
const REBOOKING_RE =
  /\b(?:re-?booked|re-?scheduled|new\s+flight|alternate\s+flight|alternative\s+flight|revised\s+(?:itinerary|flight|schedule)|protected\s+on|schedule\s+change)\b/i;

function sentenceStart(text: string, index: number): number {
  return Math.max(text.lastIndexOf('.', index - 1), text.lastIndexOf('\n', index - 1), text.lastIndexOf('!', index - 1), text.lastIndexOf('?', index - 1)) + 1;
}

function sentenceEnd(text: string, index: number): number {
  const ends = ['.', '\n', '!', '?']
    .map((c) => text.indexOf(c, index))
    .filter((i) => i !== -1);
  return ends.length ? Math.min(...ends) : text.length;
}

/** True when `text` states (not hypothetically) that something was cancelled. */
export function statesCancellation(text: string): boolean {
  for (const re of CANCEL_PATTERNS) {
    const g = new RegExp(re.source, 'gi');
    let m: RegExpExecArray | null;
    while ((m = g.exec(text)) !== null) {
      const prefix = text.slice(sentenceStart(text, m.index), m.index);
      if (!CONDITIONAL_RE.test(prefix) && !/\bnot\s*$/i.test(prefix)) return true;
    }
  }
  return false;
}

/** Whether the sentence that contains position `index` says the flight was cancelled. */
export function sentenceAtIsCancellation(text: string, index: number): boolean {
  const start = sentenceStart(text, index);
  const end = sentenceEnd(text, index);
  return statesCancellation(text.slice(start, end));
}

function hasRebookingLanguage(text: string): boolean {
  return REBOOKING_RE.test(text);
}

/** Whole-message cancellation (cancellation notice), suppressed when the email rebooks the trip. */
export function detectMessageCancellation(subject: string, texts: string[]): boolean {
  const all = [subject, ...texts].join('\n');
  if (hasRebookingLanguage(all)) return false;
  if (subject && /\bcancel(?:l?ed|lation)\b/i.test(subject) && !/\bpolic(?:y|ies)\b/i.test(subject)) return true;
  return [subject, ...texts].some((t) => Boolean(t) && statesCancellation(t));
}

const PROMO_RE =
  /\b(?:price\s+(?:drop|alert|watch)|fares?\s+(?:from|starting)|starting\s+(?:at|from)|deals?|flash\s+sale|sale|offers?|\d+\s*%\s*off|discount|coupon|promo(?:tion|tional)?(?:\s*code)?|book\s+now|limited\s+time|hurry|lowest\s+fares?|unsubscribe)\b/i;
const BOOKING_RE =
  /\b(?:pnr|booking\s+ref(?:erence)?|record\s+locator|confirmation\s+(?:number|code|no\.?|#)|booking\s+(?:is\s+)?confirmed|confirmed\s+booking|booking\s+confirmation|e-?ticket|eticket|itinerary|boarding\s+pass|ticket\s+(?:no\.?|number)|your\s+(?:booking|trip|flight|reservation|journey)|thank\s+you\s+for\s+(?:booking|choosing|flying|travell?ing)|reservation\s+confirmed|passengers?\s*(?:name|details)?\s*:|travell?ers?\s*:|check-?in|checked-?in|seat\s*(?:no\.?|number)?\s*:|travel\s+documents|invoice|receipt)\b/i;

/** A marketing email that merely mentions flights (no booking/check-in/ticket language at all). */
export function isPromotionalOnly(text: string): boolean {
  return PROMO_RE.test(text) && !BOOKING_RE.test(text);
}
