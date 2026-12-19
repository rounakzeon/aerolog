// Gmail scan orchestration with injected I/O so it can be unit-tested without a browser.

import type { Airline, Airport, FlightRecord, PassengerFilterConfig, ScannedCandidate } from '../types';
import {
  EMAIL_PARSER_VERSION,
  extractFlightLegs,
  finalizeCandidates,
  mergeExtractedLegs,
  type ExtractedLeg
} from '../parsers/emailParser';
import { base64UrlToBytes, collectGmailMessageParts, decodeBytes, type GmailMessagePart } from './gmailMessage';

export const GMAIL_API = 'https://gmail.googleapis.com/gmail/v1/users/me';
/**
 * Parallel message downloads. Google allows 6,000 quota units per user per minute (a full message
 * read costs 60), so gmailSync paces requests once Gmail reports a rate limit.
 */
const CONCURRENCY = 10;

export interface CachedScan {
  ts: number;
  legs: ExtractedLeg[];
}

export interface ScanCache {
  /** Every cached entry whose key starts with `prefix`, read in one pass (fast for lakhs of emails). */
  loadAll(prefix: string): Promise<Map<string, CachedScan>>;
  set(key: string, value: CachedScan): Promise<void>;
}

export interface GmailScanDeps {
  /** GET a Gmail API URL and return parsed JSON; throws on failure after retries. */
  fetchJson: <T>(url: string) => Promise<T>;
  cache: ScanCache;
  extractPdfText: (bytes: Uint8Array) => Promise<string>;
}

/** The Google access token expired or was revoked (tokens last about one hour). */
export class GmailAuthError extends Error {
  constructor(message = 'Gmail access expired') {
    super(message);
    this.name = 'GmailAuthError';
  }
}

/**
 * Gmail answered 403 for a reason other than its rate limits (those are retried before this). With a
 * person's own key this usually means the Gmail API is not turned on for its project.
 */
export class GmailForbiddenError extends Error {
  constructor(message = 'Gmail refused access') {
    super(message);
    this.name = 'GmailForbiddenError';
  }
}

/** Turns a failed Gmail API answer into the error the scan reports. */
export function checkGmailResponse(res: { status: number; ok: boolean }): void {
  if (res.status === 401) throw new GmailAuthError();
  if (res.status === 403) throw new GmailForbiddenError();
  if (!res.ok) throw new Error(`Gmail request failed (${res.status})`);
}

export interface GmailScanOptions {
  email: string;
  query: string;
  scanPdfs: boolean;
  incremental: boolean;
  passengerFilter?: PassengerFilterConfig;
  existingFlights: FlightRecord[];
  airports: Record<string, Airport>;
  airlines: Record<string, Airline>;
  todayIso: string;
  onProgress: (visible: boolean, text: string, pct: number) => void;
}

export interface GmailScanStats {
  /** Emails matching the search (all of them are scanned; there is no cap). */
  matched: number;
  /** Emails processed in this run (downloaded or replayed from cache). */
  scanned: number;
  fromCache: number;
  failed: number;
  /** The scan stopped because Gmail access expired; progress is saved and a re-scan resumes. */
  authExpired: boolean;
}

interface GmailFullMessage {
  id?: string;
  internalDate?: string;
  snippet?: string;
  payload?: GmailMessagePart;
}

export function scanCachePrefix(email: string, scanPdfs: boolean): string {
  return `v${EMAIL_PARSER_VERSION}:${scanPdfs ? 'pdf' : 'nopdf'}:${email.toLowerCase()}:`;
}

export function scanCacheKey(email: string, msgId: string, scanPdfs: boolean): string {
  return scanCachePrefix(email, scanPdfs) + msgId;
}

/** Fetches one message with everything the parser can use and extracts its flight legs. */
export async function extractLegsFromGmailMessage(
  deps: GmailScanDeps,
  msgId: string,
  opts: Pick<GmailScanOptions, 'email' | 'scanPdfs' | 'airports' | 'airlines' | 'todayIso'>
): Promise<ExtractedLeg[]> {
  const msg = await deps.fetchJson<GmailFullMessage>(`${GMAIL_API}/messages/${encodeURIComponent(msgId)}?format=full`);
  const parts = collectGmailMessageParts(msg.payload);
  const attachmentUrl = (id: string) =>
    `${GMAIL_API}/messages/${encodeURIComponent(msgId)}/attachments/${encodeURIComponent(id)}`;

  // Oversized bodies and .html/.txt/.ics attachments are delivered separately
  for (const att of parts.textAttachments) {
    const res = await deps.fetchJson<{ data?: string }>(attachmentUrl(att.attachmentId));
    if (!res?.data) continue;
    const text = decodeBytes(base64UrlToBytes(res.data), att.charset);
    if (text.trim()) (att.kind === 'html' ? parts.htmlParts : parts.textParts).push(text);
  }

  const pdfTexts: string[] = [];
  if (opts.scanPdfs) {
    for (const pdf of parts.pdfAttachments) {
      const res = await deps.fetchJson<{ data?: string }>(attachmentUrl(pdf.attachmentId));
      if (!res?.data) continue;
      try {
        const text = await deps.extractPdfText(base64UrlToBytes(res.data));
        if (text) pdfTexts.push(text);
      } catch {
        // unreadable or password-protected PDF: the email body still counts
      }
    }
  }

  if (!parts.htmlParts.length && !parts.textParts.length && !pdfTexts.length && msg.snippet) {
    parts.textParts.push(msg.snippet);
  }

  return extractFlightLegs(
    {
      subject: parts.subject,
      from: parts.from,
      htmlParts: parts.htmlParts,
      textParts: parts.textParts,
      pdfTexts,
      sentAt: msg.internalDate ? Number(msg.internalDate) : parts.date || undefined
    },
    { airports: opts.airports, airlines: opts.airlines, todayIso: opts.todayIso, sourceLabel: opts.email }
  );
}

function formatCount(n: number): string {
  return n.toLocaleString('en-IN');
}

/**
 * Scans every email matching `query` — no cap, whether hundreds or lakhs. Listing and processing
 * run concurrently, cached messages are replayed instead of re-downloaded, and if Gmail access
 * expires mid-way the scan stops cleanly so the next scan resumes from where it stopped.
 */
export async function runGmailScan(
  deps: GmailScanDeps,
  opts: GmailScanOptions
): Promise<{ candidates: ScannedCandidate[]; stats: GmailScanStats }> {
  const { email, onProgress } = opts;
  const stats: GmailScanStats = { matched: 0, scanned: 0, fromCache: 0, failed: 0, authExpired: false };
  const prefix = scanCachePrefix(email, opts.scanPdfs);

  onProgress(true, `Preparing scan of ${email}...`, 12);
  const cached = opts.incremental ? await deps.cache.loadAll(prefix).catch(() => new Map<string, CachedScan>()) : new Map();

  const ids: string[] = [];
  const seen = new Set<string>();
  let listingDone = false;
  let estimate = 0;
  let stop = false;
  let listError: unknown = null;
  let wake: Array<() => void> = [];
  const notify = () => {
    const w = wake;
    wake = [];
    w.forEach((fn) => fn());
  };

  const allLegs: ExtractedLeg[] = [];
  let flightsFound = 0;
  let lastReport = 0;
  const report = (force = false) => {
    const now = Date.now();
    if (!force && now - lastReport < 250) return;
    lastReport = now;
    const total = Math.max(ids.length, listingDone ? 0 : estimate);
    const totalText = listingDone ? formatCount(ids.length) : `${formatCount(total)}+`;
    const pct = total ? 15 + Math.round((stats.scanned / total) * 83) : 15;
    onProgress(
      true,
      `Scanning ${email}: ${formatCount(stats.scanned)} of ${totalText} emails · ${flightsFound} flight${
        flightsFound === 1 ? '' : 's'
      } found · ${formatCount(stats.fromCache)} cached${stats.failed ? ` · ${stats.failed} failed` : ''}`,
      Math.min(98, pct)
    );
  };

  const lister = async () => {
    let pageToken = '';
    try {
      while (!stop) {
        const url = `${GMAIL_API}/messages?maxResults=500&q=${encodeURIComponent(opts.query)}${
          pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''
        }`;
        const page = await deps.fetchJson<{
          messages?: Array<{ id: string }>;
          nextPageToken?: string;
          resultSizeEstimate?: number;
        }>(url);
        if (!estimate && page.resultSizeEstimate) estimate = page.resultSizeEstimate;
        for (const m of page.messages || []) {
          if (m?.id && !seen.has(m.id)) {
            seen.add(m.id);
            ids.push(m.id);
          }
        }
        notify();
        report();
        if (!page.nextPageToken) break;
        pageToken = page.nextPageToken;
      }
    } catch (err) {
      listError = err;
      if (err instanceof GmailAuthError) stats.authExpired = true;
      stop = true;
    } finally {
      listingDone = true;
      notify();
    }
  };

  let cursor = 0;
  const worker = async () => {
    for (;;) {
      if (stop) return;
      if (cursor >= ids.length) {
        if (listingDone) return;
        await new Promise<void>((resolve) => wake.push(resolve));
        continue;
      }
      const msgId = ids[cursor++];
      const key = prefix + msgId;
      try {
        const hit = cached.get(key);
        let legs: ExtractedLeg[];
        if (hit && Array.isArray(hit.legs)) {
          legs = hit.legs;
          stats.fromCache++;
        } else {
          legs = await extractLegsFromGmailMessage(deps, msgId, opts);
          // Only fully processed messages are cached; failures are retried on the next scan.
          await deps.cache.set(key, { ts: Date.now(), legs });
        }
        allLegs.push(...legs);
        flightsFound += legs.length;
        stats.scanned++;
      } catch (err) {
        if (err instanceof GmailAuthError) {
          stats.authExpired = true;
          stop = true;
          notify();
          return;
        }
        stats.failed++;
      }
      report();
    }
  };

  await Promise.all([lister(), ...Array.from({ length: CONCURRENCY }, worker)]);
  stats.matched = ids.length;
  if (listError && !stats.authExpired && ids.length === 0) throw listError;

  const candidates = finalizeCandidates(mergeExtractedLegs(allLegs), {
    sourceLabel: email,
    existingFlights: opts.existingFlights,
    airports: opts.airports,
    airlines: opts.airlines,
    todayIso: opts.todayIso,
    passengerFilter: opts.passengerFilter
  });
  report(true);
  onProgress(
    true,
    stats.authExpired
      ? `Paused ${email} after ${formatCount(stats.scanned)} emails (Gmail access expired) — re-scan to continue`
      : `Finished scanning ${formatCount(stats.scanned)} emails in ${email}!`,
    100
  );
  return { candidates, stats };
}
