// Pure helpers for Gmail API "format=full" message payloads (no network, no browser-only imports).

export interface GmailMessagePart {
  mimeType?: string;
  filename?: string;
  headers?: Array<{ name?: string; value?: string }>;
  body?: { data?: string; attachmentId?: string; size?: number };
  parts?: GmailMessagePart[];
}

export interface PendingAttachment {
  attachmentId: string;
  filename: string;
  mimeType: string;
}

export interface CollectedMessageParts {
  subject: string;
  from: string;
  date: string;
  htmlParts: string[];
  textParts: string[];
  pdfAttachments: PendingAttachment[];
  /** Text-like parts whose body must be fetched separately (attachments and oversized bodies). */
  textAttachments: Array<PendingAttachment & { kind: 'html' | 'text'; charset: string }>;
}

export function base64UrlToBytes(str: string): Uint8Array {
  try {
    let norm = String(str || '').replace(/-/g, '+').replace(/_/g, '/').replace(/\s+/g, '');
    while (norm.length % 4) norm += '=';
    const bin = atob(norm);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  } catch {
    return new Uint8Array(0);
  }
}

export function decodeBytes(bytes: Uint8Array, charset = 'utf-8'): string {
  const cs = String(charset || 'utf-8').trim().toLowerCase().replace(/^"|"$/g, '') || 'utf-8';
  try {
    return new TextDecoder(cs, { fatal: false }).decode(bytes);
  } catch {
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  }
}

export function decodeBase64UrlText(str: string, charset = 'utf-8'): string {
  return decodeBytes(base64UrlToBytes(str), charset);
}

function header(part: GmailMessagePart, name: string): string {
  const h = (part.headers || []).find((x) => String(x.name || '').toLowerCase() === name);
  return h?.value ? String(h.value) : '';
}

function charsetOf(part: GmailMessagePart): string {
  const m = header(part, 'content-type').match(/charset\s*=\s*"?([^";\s]+)"?/i);
  return m ? m[1] : 'utf-8';
}

const TEXT_ATTACHMENT_RE = /\.(?:html?|txt|ics|vcs|eml)$/i;

export function collectGmailMessageParts(payload?: GmailMessagePart): CollectedMessageParts {
  const out: CollectedMessageParts = {
    subject: '',
    from: '',
    date: '',
    htmlParts: [],
    textParts: [],
    pdfAttachments: [],
    textAttachments: []
  };
  if (!payload) return out;
  out.subject = header(payload, 'subject');
  out.from = header(payload, 'from');
  out.date = header(payload, 'date');

  const walk = (part: GmailMessagePart) => {
    const mime = String(part.mimeType || '').toLowerCase();
    const filename = String(part.filename || '');
    const isPdf = mime === 'application/pdf' || /\.pdf$/i.test(filename);
    const isHtml = mime === 'text/html' || /\.html?$/i.test(filename);
    const isTextLike =
      isHtml || mime === 'text/plain' || mime === 'text/calendar' || mime === 'application/ics' || TEXT_ATTACHMENT_RE.test(filename);

    if (isPdf && part.body?.attachmentId) {
      out.pdfAttachments.push({ attachmentId: part.body.attachmentId, filename: filename || 'ticket.pdf', mimeType: mime });
    } else if (isTextLike && part.body?.data) {
      const decoded = decodeBase64UrlText(part.body.data, charsetOf(part));
      if (decoded.trim()) (isHtml ? out.htmlParts : out.textParts).push(decoded);
    } else if (isTextLike && part.body?.attachmentId) {
      out.textAttachments.push({
        attachmentId: part.body.attachmentId,
        filename,
        mimeType: mime,
        kind: isHtml ? 'html' : 'text',
        charset: charsetOf(part)
      });
    }
    (part.parts || []).forEach(walk);
  };
  walk(payload);
  return out;
}
