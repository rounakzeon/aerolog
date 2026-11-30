import type { Airline, Airport, FlightRecord, ScanKeywords, ScannedCandidate } from '../types';
import { AeroDB } from '../storage/db';
import { buildGmailFlightQuery, getTodayIso, validateFlightRecord } from '../utils/flightMath';
import { parseEmailText } from '../parsers/emailParser';
import { extractTextFromPdfBytes } from '../parsers/pdfParser';

interface GmailMessagePart {
  mimeType?: string;
  filename?: string;
  headers?: Array<{ name?: string; value?: string }>;
  body?: { data?: string; attachmentId?: string };
  parts?: GmailMessagePart[];
}

export function decodeBase64UrlText(str: string): string {
  try {
    const norm = str.replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(norm);
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  } catch {
    return '';
  }
}

export function decodeBase64UrlToBytes(str: string): Uint8Array {
  try {
    const norm = str.replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(norm);
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  } catch {
    return new Uint8Array(0);
  }
}

export async function fetchWithBackoff(
  url: string,
  options: RequestInit,
  maxRetries = 3
): Promise<Response> {
  let lastRes: Response | null = null;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const res = await fetch(url, options);
    lastRes = res;
    if (res.status !== 429 && res.status < 500) return res;
    if (attempt === maxRetries) return res;
    await new Promise((r) => setTimeout(r, 500 * Math.pow(2, attempt)));
  }
  return lastRes!;
}

export function extractGmailPayloadText(payload?: GmailMessagePart): string {
  if (!payload) return '';
  let subject = '';
  if (Array.isArray(payload.headers)) {
    const subj = payload.headers.find((h) => h.name?.toLowerCase() === 'subject');
    if (subj?.value) subject = subj.value + '\n';
  }

  const plainChunks: string[] = [];
  const htmlChunks: string[] = [];

  const walk = (part: GmailMessagePart) => {
    const mime = String(part.mimeType || '').toLowerCase();
    if (part.body?.data) {
      const decoded = decodeBase64UrlText(part.body.data);
      if (mime === 'text/html') htmlChunks.push(decoded);
      else plainChunks.push(decoded);
    }
    if (Array.isArray(part.parts)) {
      part.parts.forEach(walk);
    }
  };
  walk(payload);

  // Prefer JSON-LD from HTML if present, otherwise clean text/plain over noisy HTML
  const jsonLdHtml = htmlChunks.find((h) => h.includes('ld+json'));
  if (jsonLdHtml) return subject + jsonLdHtml;
  if (plainChunks.length > 0) return subject + plainChunks.join('\n');
  return subject + htmlChunks.join('\n');
}

export function collectPdfAttachments(
  payload?: GmailMessagePart,
  acc: Array<{ attachmentId: string; filename: string }> = []
): Array<{ attachmentId: string; filename: string }> {
  if (!payload) return acc;
  const mime = String(payload.mimeType || '').toLowerCase();
  const fname = String(payload.filename || '').toLowerCase();
  if ((mime === 'application/pdf' || fname.endsWith('.pdf')) && payload.body?.attachmentId) {
    acc.push({
      attachmentId: payload.body.attachmentId,
      filename: payload.filename || 'ticket.pdf'
    });
  }
  if (Array.isArray(payload.parts)) {
    payload.parts.forEach((p) => collectPdfAttachments(p, acc));
  }
  return acc;
}

export interface GmailScanParams {
  accessToken: string;
  scanRange: 'all' | '3y' | '1y';
  scanPdfs: boolean;
  incremental: boolean;
  keywords: ScanKeywords;
  existingFlights: FlightRecord[];
  airports: Record<string, Airport>;
  airlines: Record<string, Airline>;
  onProgress: (visible: boolean, text: string, pct: number) => void;
}

export async function executeLiveGmailScan(
  params: GmailScanParams
): Promise<{ email: string; candidates: ScannedCandidate[] }> {
  const {
    accessToken,
    scanRange,
    scanPdfs,
    incremental,
    keywords,
    existingFlights,
    airports,
    airlines,
    onProgress
  } = params;

  onProgress(true, 'Reading connected Gmail profile...', 10);
  const headers = { Authorization: `Bearer ${accessToken}` };
  const profRes = await fetchWithBackoff('https://gmail.googleapis.com/gmail/v1/users/me/profile', {
    headers
  });
  if (!profRes.ok) throw new Error('Could not fetch Gmail profile');
  const prof = (await profRes.json()) as { emailAddress?: string };
  const email = prof.emailAddress || 'Connected Gmail';

  const dateFilter =
    scanRange === '1y' ? ' newer_than:1y' : scanRange === '3y' ? ' newer_than:3y' : '';
  const q = encodeURIComponent(buildGmailFlightQuery(keywords) + dateFilter);

  onProgress(true, `Searching ${email} for flight e-tickets...`, 18);
  const msgs: Array<{ id: string }> = [];
  let pageToken = '';
  while (msgs.length < 160) {
    const url = `https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=60&q=${q}${
      pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''
    }`;
    const listRes = await fetchWithBackoff(url, { headers });
    if (!listRes.ok) throw new Error('Gmail search failed');
    const listData = (await listRes.json()) as {
      messages?: Array<{ id: string }>;
      nextPageToken?: string;
    };
    if (Array.isArray(listData.messages)) msgs.push(...listData.messages);
    if (!listData.nextPageToken) break;
    pageToken = listData.nextPageToken;
  }

  if (msgs.length === 0) {
    onProgress(false, '', 0);
    return { email, candidates: [] };
  }

  const allCandidates: ScannedCandidate[] = [];
  const seenKey = new Set<string>();
  let skippedCached = 0;
  const todayIso = getTodayIso();

  for (let i = 0; i < msgs.length; i++) {
    const msgId = msgs[i].id;
    const cacheKey = `${email.toLowerCase()}:${msgId}`;
    const pct = 20 + Math.round(((i + 1) / msgs.length) * 78);

    if (incremental) {
      const alreadyScanned = await AeroDB.get('scannedMsgs', cacheKey);
      if (alreadyScanned) {
        skippedCached++;
        continue;
      }
    }

    onProgress(
      true,
      `Scanning ${email} (${i + 1}/${msgs.length} · ${skippedCached} cached)...`,
      pct
    );
    const mRes = await fetchWithBackoff(
      `https://gmail.googleapis.com/gmail/v1/users/me/messages/${msgId}?format=full`,
      { headers }
    );
    if (!mRes.ok) continue;
    const mData = (await mRes.json()) as {
      payload?: GmailMessagePart;
      snippet?: string;
    };
    let combinedText = extractGmailPayloadText(mData.payload) || mData.snippet || '';

    if (scanPdfs) {
      const pdfs = collectPdfAttachments(mData.payload);
      for (const pdfPart of pdfs) {
        try {
          const attRes = await fetchWithBackoff(
            `https://gmail.googleapis.com/gmail/v1/users/me/messages/${msgId}/attachments/${pdfPart.attachmentId}`,
            { headers }
          );
          if (!attRes.ok) continue;
          const attJson = (await attRes.json()) as { data?: string };
          if (attJson?.data) {
            const pdfText = await extractTextFromPdfBytes(decodeBase64UrlToBytes(attJson.data));
            if (pdfText) combinedText += '\n' + pdfText;
          }
        } catch {
          // skip unreadable or password-protected PDF
        }
      }
    }

    const extracted = parseEmailText(
      combinedText,
      email,
      existingFlights,
      airports,
      airlines,
      todayIso
    );
    extracted.forEach((c) => {
      const k = `${c.flightNo.replace(/\s+/g, '')}|${c.date}|${c.from}|${c.to}`;
      if (!seenKey.has(k)) {
        seenKey.add(k);
        allCandidates.push(c);
      }
    });
    await AeroDB.set('scannedMsgs', cacheKey, { ts: Date.now(), found: extracted.length });
  }

  onProgress(true, `Finished scanning ${email}!`, 100);
  return { email, candidates: allCandidates };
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
