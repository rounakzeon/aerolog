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
/** Safety ceiling only; incremental scans make re-runs cheap. */
export const MAX_SCAN_MESSAGES = 5000;
const CONCURRENCY = 4;

export interface ScanCache {
  get(key: string): Promise<CachedScan | undefined>;
  set(key: string, value: CachedScan): Promise<void>;
}

export interface CachedScan {
  ts: number;
  legs: ExtractedLeg[];
}

export interface GmailScanDeps {
  /** GET a Gmail API URL and return parsed JSON; throws on failure after retries. */
  fetchJson: <T>(url: string) => Promise<T>;
  cache: ScanCache;
  extractPdfText: (bytes: Uint8Array) => Promise<string>;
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
  matched: number;
  fromCache: number;
  failed: number;
  truncated: boolean;
}

interface GmailFullMessage {
  id?: string;
  internalDate?: string;
  snippet?: string;
  payload?: GmailMessagePart;
}

export function scanCacheKey(email: string, msgId: string, scanPdfs: boolean): string {
  return `v${EMAIL_PARSER_VERSION}:${scanPdfs ? 'pdf' : 'nopdf'}:${email.toLowerCase()}:${msgId}`;
}

export async function listMatchingMessageIds(
  deps: GmailScanDeps,
  query: string,
  onPage?: (count: number) => void
): Promise<{ ids: string[]; truncated: boolean }> {
  const ids: string[] = [];
  const seen = new Set<string>();
  let pageToken = '';
  for (;;) {
    const url = `${GMAIL_API}/messages?maxResults=500&q=${encodeURIComponent(query)}${
      pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''
    }`;
    const page = await deps.fetchJson<{ messages?: Array<{ id: string }>; nextPageToken?: string }>(url);
    for (const m of page.messages || []) {
      if (m?.id && !seen.has(m.id)) {
        seen.add(m.id);
        ids.push(m.id);
      }
    }
    onPage?.(ids.length);
    if (!page.nextPageToken) return { ids, truncated: false };
    if (ids.length >= MAX_SCAN_MESSAGES) return { ids: ids.slice(0, MAX_SCAN_MESSAGES), truncated: true };
    pageToken = page.nextPageToken;
  }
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

export async function runGmailScan(
  deps: GmailScanDeps,
  opts: GmailScanOptions
): Promise<{ candidates: ScannedCandidate[]; stats: GmailScanStats }> {
  const { email, onProgress } = opts;
  onProgress(true, `Searching ${email} for flight emails...`, 15);
  const { ids, truncated } = await listMatchingMessageIds(deps, opts.query, (n) =>
    onProgress(true, `Searching ${email}: ${n} matching emails so far...`, 18)
  );
  const stats: GmailScanStats = { matched: ids.length, fromCache: 0, failed: 0, truncated };
  if (ids.length === 0) return { candidates: [], stats };

  const allLegs: ExtractedLeg[] = [];
  let done = 0;
  let cursor = 0;

  const worker = async () => {
    while (cursor < ids.length) {
      const msgId = ids[cursor++];
      const key = scanCacheKey(email, msgId, opts.scanPdfs);
      try {
        const cached = opts.incremental ? await deps.cache.get(key) : undefined;
        if (cached && Array.isArray(cached.legs)) {
          allLegs.push(...cached.legs);
          stats.fromCache++;
        } else {
          const legs = await extractLegsFromGmailMessage(deps, msgId, opts);
          allLegs.push(...legs);
          // Only fully processed messages are cached; failures are retried on the next scan.
          await deps.cache.set(key, { ts: Date.now(), legs });
        }
      } catch {
        stats.failed++;
      }
      done++;
      onProgress(
        true,
        `Scanning ${email} (${done}/${ids.length} · ${stats.fromCache} cached${stats.failed ? ` · ${stats.failed} failed` : ''})...`,
        20 + Math.round((done / ids.length) * 78)
      );
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, ids.length) }, worker));

  const candidates = finalizeCandidates(mergeExtractedLegs(allLegs), {
    sourceLabel: email,
    existingFlights: opts.existingFlights,
    airports: opts.airports,
    airlines: opts.airlines,
    todayIso: opts.todayIso,
    passengerFilter: opts.passengerFilter
  });
  onProgress(true, `Finished scanning ${email}!`, 100);
  return { candidates, stats };
}
