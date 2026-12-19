// Keeps a Gmail scan inside Google's per-user quota: 6,000 quota units per user per minute
// (developers.google.com/workspace/gmail/api/guides/quotas). Scans run at full speed until Gmail
// reports a rate limit, then pace themselves for the rest of the scan.

/** 90% of Google's 6,000 units per user per minute, leaving room for the user's other Gmail apps. */
export const GMAIL_PACED_UNITS_PER_MINUTE = 5400;
/** Units that may be spent at once after a pause: about ten seconds' worth. */
export const GMAIL_BURST_UNITS = 540;

/**
 * Quota units a Gmail API request costs, from Google's table: getProfile 1, messages.list 5,
 * messages.attachments.get 20, messages.get 60 for full (the default), raw or html and 20 otherwise.
 */
export function gmailQuotaCost(url: string): number {
  const [path, query = ''] = url.split('?');
  if (/\/profile$/.test(path)) return 1;
  if (/\/attachments\/[^/]+$/.test(path)) return 20;
  if (/\/messages\/[^/]+$/.test(path)) {
    const format = new URLSearchParams(query).get('format');
    return format === 'metadata' || format === 'minimal' ? 20 : 60;
  }
  return 5;
}

export interface GmailRateLimiter {
  /** Resolves when `units` may be spent; at once until slowDown() has been called. */
  take(units: number): Promise<void>;
  /** Gmail reported a rate limit: pace every later request, starting from an empty bucket. */
  slowDown(): void;
  readonly paced: boolean;
}

export function createGmailRateLimiter(
  opts: {
    unitsPerMinute?: number;
    burstUnits?: number;
    now?: () => number;
    sleep?: (ms: number) => Promise<void>;
  } = {}
): GmailRateLimiter {
  const unitsPerMinute = opts.unitsPerMinute ?? GMAIL_PACED_UNITS_PER_MINUTE;
  const burstUnits = opts.burstUnits ?? GMAIL_BURST_UNITS;
  const now = opts.now ?? (() => Date.now());
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  let paced = false;
  let tokens = 0;
  let last = 0;

  const refill = () => {
    const t = now();
    tokens = Math.min(burstUnits, tokens + ((t - last) * unitsPerMinute) / 60_000);
    last = t;
  };

  return {
    get paced() {
      return paced;
    },
    slowDown() {
      if (!paced) {
        paced = true;
        tokens = 0;
        last = now();
        return;
      }
      // already paced: drop saved-up units, but keep the debt that orders queued callers
      refill();
      tokens = Math.min(tokens, 0);
    },
    async take(units: number) {
      if (!paced) return;
      refill();
      // spending into debt makes concurrent callers wait in the order they asked
      tokens -= units;
      if (tokens < 0) await sleep(Math.ceil((-tokens * 60_000) / unitsPerMinute));
    }
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function isRateLimited(res: Response): Promise<boolean> {
  if (res.status === 429) return true;
  if (res.status !== 403) return false;
  try {
    const body = (await res.clone().json()) as { error?: { errors?: Array<{ reason?: string }> } };
    return (body.error?.errors || []).some((e) => /rateLimit|quota|backendError/i.test(String(e.reason || '')));
  } catch {
    return false;
  }
}

/** fetch() with retries on network errors, 429/403 rate limits and 5xx, honouring Retry-After. */
export async function fetchWithBackoff(
  url: string,
  options: RequestInit,
  maxRetries = 4,
  onRateLimited?: () => void
): Promise<Response> {
  let lastError: unknown = null;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const res = await fetch(url, options);
      const rateLimited = res.status < 500 && (await isRateLimited(res));
      if (rateLimited) onRateLimited?.();
      if (!(rateLimited || res.status >= 500) || attempt === maxRetries) return res;
      const retryAfter = Number(res.headers.get('retry-after'));
      // a per-user quota refills over a minute: wait longer for it than for a server hiccup
      const backoff = (rateLimited ? 2000 : 600) * Math.pow(2, attempt);
      await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : backoff);
    } catch (err) {
      lastError = err;
      if (attempt === maxRetries) break;
      await sleep(600 * Math.pow(2, attempt));
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Network error while contacting Gmail');
}
