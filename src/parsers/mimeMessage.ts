// Reads one raw email (an .eml file, or one message of a Gmail export) into the same pieces the
// Gmail scan gets from Google's API: subject, sender, date, HTML and text bodies, PDF attachments.
// Pure (no DOM, no network), so it runs in Node tests and in the browser alike. Never throws.
//
// Input is a *binary string*: one character per byte (codes 0-255). That keeps 8-bit bodies intact
// until their declared charset is known. Use bytesToBinaryString() to make one from file bytes.

import { base64UrlToBytes, decodeBytes } from '../services/gmailMessage';
import { looksLikeHtml, subjectLine } from './htmlText';

export interface MimeAttachment {
  filename: string;
  mimeType: string;
  bytes: Uint8Array;
}

export interface ParsedMimeMessage {
  subject: string;
  from: string;
  date: string;
  htmlParts: string[];
  textParts: string[];
  pdfAttachments: MimeAttachment[];
  /** Every attachment's filename (used by the local flight-email filter). */
  attachmentNames: string[];
}

const CHUNK = 0x8000;
const MAX_DEPTH = 20;
const TEXT_ATTACHMENT_RE = /\.(?:html?|txt|ics|vcs|eml)$/i;
const KNOWN_HEADER_RE =
  /^(?:from|to|cc|subject|date|sender|reply-to|content-type|content-transfer-encoding|mime-version|received|message-id|return-path|delivered-to|x-[\w-]+):/im;

/** Bytes → binary string (one char per byte). Not TextDecoder('latin1'): that is windows-1252. */
export function bytesToBinaryString(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    out += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + CHUNK)));
  }
  return out;
}

export function binaryStringToBytes(s: string): Uint8Array {
  const bytes = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i) & 0xff;
  return bytes;
}

function hexByte(s: string, i: number): number {
  const h = s.slice(i, i + 2);
  return /^[0-9a-fA-F]{2}$/.test(h) ? parseInt(h, 16) : -1;
}

function quotedPrintableToBytes(s: string, underscoreIsSpace = false): Uint8Array {
  const src = s.replace(/=\r?\n/g, '');
  const out: number[] = [];
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === '=') {
      const b = hexByte(src, i + 1);
      if (b >= 0) {
        out.push(b);
        i += 2;
        continue;
      }
    }
    out.push(underscoreIsSpace && c === '_' ? 0x20 : src.charCodeAt(i) & 0xff);
  }
  return new Uint8Array(out);
}

function concatBytes(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((n, c) => n + c.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

const ENCODED_WORD_RE = /=\?([^?\s]+)\?([BbQq])\?([^?]*)\?=/g;

/** RFC 2047 encoded words (=?charset?B|Q?text?=). Adjacent words of one charset decode together. */
export function decodeEncodedWords(value: string): string {
  const input = String(value || '');
  if (!input.includes('=?')) return input;
  let out = '';
  let last = 0;
  let pending: { charset: string; bytes: Uint8Array[] } | null = null;
  const flush = () => {
    if (pending) out += decodeBytes(concatBytes(pending.bytes), pending.charset);
    pending = null;
  };
  for (const m of input.matchAll(ENCODED_WORD_RE)) {
    const between = input.slice(last, m.index);
    const charset = m[1].split('*')[0].toLowerCase();
    const bytes = m[2].toUpperCase() === 'B' ? base64UrlToBytes(m[3]) : quotedPrintableToBytes(m[3], true);
    if (pending && /^\s*$/.test(between) && pending.charset === charset) {
      pending.bytes.push(bytes);
    } else {
      flush();
      // whitespace between two encoded words is not part of the text
      if (!(last > 0 && /^\s*$/.test(between))) out += between;
      pending = { charset, bytes: [bytes] };
    }
    last = (m.index || 0) + m[0].length;
  }
  flush();
  return out + input.slice(last);
}

/** A raw header value: raw UTF-8 bytes decoded, then encoded words. */
function headerText(binary: string): string {
  const text = /[\x80-\xff]/.test(binary) ? decodeBytes(binaryStringToBytes(binary), 'utf-8') : binary;
  return decodeEncodedWords(text).trim();
}

function splitHeadBody(s: string): { head: string; body: string } {
  const m = /\r?\n\r?\n/.exec(s);
  if (!m) return { head: s, body: '' };
  return { head: s.slice(0, m.index), body: s.slice(m.index + m[0].length) };
}

function parseHeaders(head: string): Map<string, string> {
  const headers = new Map<string, string>();
  for (const line of head.replace(/\r?\n(?=[ \t])/g, '').split(/\r?\n/)) {
    const i = line.indexOf(':');
    if (i <= 0) continue;
    const name = line.slice(0, i).trim().toLowerCase();
    if (!headers.has(name)) headers.set(name, line.slice(i + 1).trim());
  }
  return headers;
}

interface HeaderParams {
  value: string;
  params: Map<string, string>;
}

/** "type/sub; a=1; b="x; y"; name*=utf-8''%E2%9C%88" → value + decoded parameters (RFC 2231 too). */
function parseParams(raw: string): HeaderParams {
  const pieces: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (c === '"') quoted = !quoted;
    if (c === '\\' && quoted && i + 1 < raw.length) {
      cur += raw[++i];
      continue;
    }
    if (c === ';' && !quoted) {
      pieces.push(cur);
      cur = '';
    } else cur += c;
  }
  pieces.push(cur);

  const value = (pieces.shift() || '').trim().toLowerCase();
  const plain = new Map<string, string>();
  const extended = new Map<string, Array<{ n: number; enc: boolean; v: string }>>();
  for (const p of pieces) {
    const eq = p.indexOf('=');
    if (eq <= 0) continue;
    const key = p.slice(0, eq).trim().toLowerCase();
    const v = p.slice(eq + 1).trim().replace(/^"([\s\S]*)"$/, '$1');
    const m = /^([^*]+)\*(?:(\d+)\*?|)$/.exec(key);
    if (m) {
      const enc = key.endsWith('*');
      const list = extended.get(m[1]) || [];
      list.push({ n: m[2] === undefined ? 0 : Number(m[2]), enc, v });
      extended.set(m[1], list);
    } else if (!plain.has(key)) plain.set(key, v);
  }

  const params = new Map(plain);
  for (const [name, segs] of extended) {
    segs.sort((a, b) => a.n - b.n);
    let charset = 'utf-8';
    const bytes: Uint8Array[] = [];
    segs.forEach((s, idx) => {
      let v = s.v;
      if (s.enc && idx === 0) {
        const m = /^([^']*)'[^']*'([\s\S]*)$/.exec(v);
        if (m) {
          charset = m[1] || charset;
          v = m[2];
        }
      }
      bytes.push(s.enc ? binaryStringToBytes(decodeURIComponentToBinary(v)) : binaryStringToBytes(v));
    });
    params.set(name, decodeBytes(concatBytes(bytes), charset));
  }
  return { value, params };
}

function decodeURIComponentToBinary(s: string): string {
  return s.replace(/%([0-9a-fA-F]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)));
}

function transferDecode(body: string, cte: string): Uint8Array {
  if (cte === 'base64') return base64UrlToBytes(body);
  if (cte === 'quoted-printable') return quotedPrintableToBytes(body);
  return binaryStringToBytes(body);
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Bodies of a multipart entity; tolerates a missing closing delimiter, preamble and epilogue. */
function splitMultipart(body: string, boundary: string): string[] {
  const re = new RegExp(`(?:^|\\r?\\n)--${escapeRegExp(boundary)}(--)?[ \\t]*(?:\\r?\\n|$)`, 'g');
  const parts: string[] = [];
  let start = -1;
  for (const m of body.matchAll(re)) {
    if (start >= 0) parts.push(body.slice(start, m.index));
    if (m[1]) return parts;
    start = (m.index || 0) + m[0].length;
  }
  if (start >= 0 && start < body.length) parts.push(body.slice(start));
  return parts;
}

/** For a multipart entity whose Content-Type has no boundary: the first line that looks like a delimiter. */
function guessBoundary(body: string): string {
  const m = body.match(/(?:^|\n)--([0-9A-Za-z'()+_,./:=?-]{1,70})[ \t]*\r?(?:\n|$)/);
  return m ? m[1] : '';
}

function emptyMessage(): ParsedMimeMessage {
  return { subject: '', from: '', date: '', htmlParts: [], textParts: [], pdfAttachments: [], attachmentNames: [] };
}

function parseEntity(s: string, out: ParsedMimeMessage, depth: number): void {
  if (depth > MAX_DEPTH) return;
  const { head, body } = splitHeadBody(s);
  const headers = parseHeaders(head);
  if (depth === 0) {
    out.subject = headerText(headers.get('subject') || '');
    out.from = headerText(headers.get('from') || '');
    out.date = headerText(headers.get('date') || '');
  }
  const ctype = parseParams(headers.get('content-type') || 'text/plain');
  const cte = (headers.get('content-transfer-encoding') || '').trim().toLowerCase();

  if (ctype.value.startsWith('multipart/')) {
    const boundary = ctype.params.get('boundary') || guessBoundary(body);
    if (!boundary) return;
    for (const part of splitMultipart(body, boundary)) {
      try {
        parseEntity(part, out, depth + 1);
      } catch {
        // one unreadable part never hides the others
      }
    }
    return;
  }

  if (ctype.value === 'message/rfc822') {
    parseEntity(bytesToBinaryString(transferDecode(body, cte)), out, depth + 1);
    return;
  }

  const disposition = parseParams(headers.get('content-disposition') || '');
  const filename = headerText(disposition.params.get('filename') || ctype.params.get('name') || '');
  if (filename) out.attachmentNames.push(filename);

  const mime = ctype.value;
  const isPdf = mime === 'application/pdf' || /\.pdf$/i.test(filename);
  const isHtml = mime === 'text/html' || /\.html?$/i.test(filename);
  const isTextLike =
    isHtml || mime === 'text/plain' || mime === 'text/calendar' || mime === 'application/ics' || TEXT_ATTACHMENT_RE.test(filename);
  if (!isPdf && !isTextLike) return;

  const bytes = transferDecode(body, cte);
  if (isPdf) {
    if (bytes.length) out.pdfAttachments.push({ filename: filename || 'ticket.pdf', mimeType: mime, bytes });
    return;
  }
  const text = decodeBytes(bytes, ctype.params.get('charset') || 'utf-8');
  if (text.trim()) (isHtml ? out.htmlParts : out.textParts).push(text);
}

function hasHeaderBlock(s: string): boolean {
  const { head } = splitHeadBody(s);
  const first = head.split(/\r?\n/).find((l) => l.trim()) || '';
  return /^[!-9;-~]+:/.test(first) && KNOWN_HEADER_RE.test(head);
}

export function parseMimeMessage(raw: string): ParsedMimeMessage {
  const out = emptyMessage();
  try {
    let s = String(raw || '').replace(/^\xEF\xBB\xBF/, '');
    if (s.startsWith('From ')) {
      const nl = s.indexOf('\n');
      s = nl >= 0 ? s.slice(nl + 1) : '';
    }
    if (hasHeaderBlock(s)) {
      parseEntity(s, out, 0);
      return out;
    }
    // Not an email with headers (a saved page or plain text): one body, as the old upload did.
    const text = decodeBytes(binaryStringToBytes(s), 'utf-8');
    out.subject = subjectLine(text) ?? '';
    if (text.trim()) (looksLikeHtml(text) ? out.htmlParts : out.textParts).push(text);
  } catch {
    // keep whatever was collected before the failure
  }
  return out;
}
