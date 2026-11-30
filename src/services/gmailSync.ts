import type {
  Airline,
  Airport,
  FlightRecord,
  PassengerFilterConfig,
  ScanKeywords,
  ScannedCandidate
} from '../types';
import { AeroDB } from '../storage/db';
import { buildGmailFlightQuery, getTodayIso, validateFlightRecord } from '../utils/flightMath';
import { extractTextFromPdfBytes } from '../parsers/pdfParser';
import { GMAIL_API, GmailAuthError, runGmailScan, type CachedScan, type GmailScanStats } from './gmailScanCore';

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
export async function fetchWithBackoff(url: string, options: RequestInit, maxRetries = 4): Promise<Response> {
  let lastError: unknown = null;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const res = await fetch(url, options);
      const retryable = res.status >= 500 || (await isRateLimited(res));
      if (!retryable || attempt === maxRetries) return res;
      const retryAfter = Number(res.headers.get('retry-after'));
      await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 600 * Math.pow(2, attempt));
    } catch (err) {
      lastError = err;
      if (attempt === maxRetries) break;
      await sleep(600 * Math.pow(2, attempt));
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Network error while contacting Gmail');
}

export interface GmailScanParams {
  accessToken: string;
  scanRange: 'all' | '3y' | '1y';
  scanPdfs: boolean;
  incremental: boolean;
  keywords: ScanKeywords;
  passengerFilter?: PassengerFilterConfig;
  existingFlights: FlightRecord[];
  airports: Record<string, Airport>;
  airlines: Record<string, Airline>;
  onProgress: (visible: boolean, text: string, pct: number) => void;
}

export async function executeLiveGmailScan(
  params: GmailScanParams
): Promise<{ email: string; candidates: ScannedCandidate[]; stats: GmailScanStats }> {
  const { accessToken, scanRange, onProgress } = params;
  const headers = { Authorization: `Bearer ${accessToken}` };
  const fetchJson = async <T>(url: string): Promise<T> => {
    const res = await fetchWithBackoff(url, { headers });
    if (res.status === 401) throw new GmailAuthError();
    if (!res.ok) throw new Error(`Gmail request failed (${res.status})`);
    return (await res.json()) as T;
  };

  onProgress(true, 'Reading connected Gmail profile...', 10);
  const prof = await fetchJson<{ emailAddress?: string }>(`${GMAIL_API}/profile`).catch(() => {
    throw new Error('Could not fetch Gmail profile');
  });
  const email = prof.emailAddress || 'Connected Gmail';
  const dateFilter = scanRange === '1y' ? ' newer_than:1y' : scanRange === '3y' ? ' newer_than:3y' : '';
  const query = `(${buildGmailFlightQuery(params.keywords)})${dateFilter}`;

  const { candidates, stats } = await runGmailScan(
    {
      fetchJson,
      cache: {
        loadAll: (prefix) => AeroDB.getAllWithPrefix<CachedScan>('scannedMsgs', prefix),
        set: (key, value) => AeroDB.set('scannedMsgs', key, value)
      },
      extractPdfText: extractTextFromPdfBytes
    },
    {
      email,
      query,
      scanPdfs: params.scanPdfs,
      incremental: params.incremental,
      passengerFilter: params.passengerFilter,
      existingFlights: params.existingFlights,
      airports: params.airports,
      airlines: params.airlines,
      todayIso: getTodayIso(),
      onProgress
    }
  );
  return { email, candidates, stats };
}

export async function runDriveAppDataSync(
  mode: 'backup' | 'restore',
  accessToken: string,
  currentFlights: FlightRecord[],
  currentKeywords: ScanKeywords
): Promise<{
  restoredFlights?: FlightRecord[];
  restoredKeywords?: ScanKeywords;
  count: number;
}> {
  const headers = { Authorization: `Bearer ${accessToken}` };
  const listRes = await fetch(
    "https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&q=name%3D'aerolog_backup.json'&fields=files(id,modifiedTime)",
    { headers }
  );
  if (!listRes.ok) throw new Error('Enable Google Drive API in Google Cloud Console');
  const listData = (await listRes.json()) as { files?: Array<{ id: string }> };
  const existingId = listData.files?.[0]?.id || null;

  if (mode === 'restore') {
    if (!existingId) throw new Error('No AeroLog backup found in Google Drive yet');
    const dl = await fetch(`https://www.googleapis.com/drive/v3/files/${existingId}?alt=media`, {
      headers
    });
    if (!dl.ok) throw new Error('Failed to download Drive backup');
    const payload = (await dl.json()) as {
      flights?: unknown[];
      scanKeywords?: ScanKeywords;
    };
    const validFlights = Array.isArray(payload.flights)
      ? payload.flights.map(validateFlightRecord).filter((f): f is FlightRecord => f !== null)
      : [];
    return {
      restoredFlights: validFlights,
      restoredKeywords:
        payload.scanKeywords &&
        Array.isArray(payload.scanKeywords.tickets) &&
        Array.isArray(payload.scanKeywords.airlines)
          ? payload.scanKeywords
          : undefined,
      count: validFlights.length
    };
  }

  const body = JSON.stringify({
    version: 2,
    updatedAt: new Date().toISOString(),
    flights: currentFlights,
    scanKeywords: currentKeywords
  });

  if (existingId) {
    const up = await fetch(
      `https://www.googleapis.com/upload/drive/v3/files/${existingId}?uploadType=media`,
      {
        method: 'PATCH',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body
      }
    );
    if (!up.ok) throw new Error('Drive update failed');
  } else {
    const meta = { name: 'aerolog_backup.json', parents: ['appDataFolder'] };
    const boundary = 'aerolog_sync_boundary_v2';
    const multipart = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(
      meta
    )}\r\n--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${body}\r\n--${boundary}--`;
    const cr = await fetch(
      'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart',
      {
        method: 'POST',
        headers: { ...headers, 'Content-Type': `multipart/related; boundary=${boundary}` },
        body: multipart
      }
    );
    if (!cr.ok) throw new Error('Drive create failed');
  }

  return { count: currentFlights.length };
}
