// Dependency-free HTML helpers that behave identically in the browser and in Node tests.
// A small quote-aware tokenizer is used instead of regex tag stripping because airline emails put
// payloads with literal ">" inside attributes (e.g. boarding-pass barcodes in content="...").

const NAMED_ENTITIES: Record<string, string> = {
  nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'",
  rarr: '→', larr: '←', harr: '↔', rArr: '⇒', raquo: '»', laquo: '«', rsaquo: '›', lsaquo: '‹',
  ndash: '–', mdash: '—', minus: '−', hyphen: '-', bull: '•', middot: '·', hellip: '…',
  rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', sbquo: '‚', bdquo: '„', prime: '′',
  zwnj: '', zwj: '', shy: '', lrm: '', rlm: '', ensp: ' ', emsp: ' ', thinsp: ' ',
  copy: '©', reg: '®', trade: '™', deg: '°', times: '×', divide: '÷', euro: '€', pound: '£',
  yen: '¥', cent: '¢', rupee: '₹', sect: '§', para: '¶', frasl: '/', sol: '/', colon: ':',
  comma: ',', period: '.', lpar: '(', rpar: ')', num: '#', excl: '!', quest: '?', semi: ';',
  eacute: 'é', egrave: 'è', ecirc: 'ê', aacute: 'á', agrave: 'à', acirc: 'â', auml: 'ä',
  ouml: 'ö', uuml: 'ü', oacute: 'ó', iacute: 'í', uacute: 'ú', ntilde: 'ñ', ccedil: 'ç', szlig: 'ß'
};

export function decodeHtmlEntities(input: string): string {
  if (!input || input.indexOf('&') === -1) return input || '';
  return input.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);?/gi, (whole, body: string) => {
    if (body[0] === '#') {
      const cp = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      if (!Number.isFinite(cp) || cp <= 0 || cp > 0x10ffff) return whole;
      try {
        return String.fromCodePoint(cp);
      } catch {
        return whole;
      }
    }
    const named = NAMED_ENTITIES[body] ?? NAMED_ENTITIES[body.toLowerCase()];
    return named === undefined ? whole : named;
  });
}

export type HtmlToken =
  | { kind: 'open'; name: string; attrs: Record<string, string>; selfClosing: boolean }
  | { kind: 'close'; name: string }
  | { kind: 'text'; text: string };

const VOID_ELEMENTS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source',
  'track', 'wbr'
]);
const RAW_TEXT_ELEMENTS = new Set(['script', 'style', 'textarea', 'title', 'noscript', 'template']);

function parseAttributes(src: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src)) !== null) {
    const name = m[1].toLowerCase();
    if (name in attrs) continue;
    const raw = m[2] ?? m[3] ?? m[4];
    attrs[name] = raw === undefined ? '' : decodeHtmlEntities(raw);
  }
  return attrs;
}

/** Tokenizes HTML, respecting quoted attribute values and raw-text elements (script/style). */
export function tokenizeHtml(html: string): HtmlToken[] {
  const tokens: HtmlToken[] = [];
  const len = html.length;
  let i = 0;
  let textStart = 0;

  const flushText = (end: number) => {
    if (end > textStart) tokens.push({ kind: 'text', text: html.slice(textStart, end) });
  };

  while (i < len) {
    const lt = html.indexOf('<', i);
    if (lt === -1) break;
    const next = html[lt + 1];
    // Comments, doctype, CDATA
    if (html.startsWith('<!--', lt)) {
      flushText(lt);
      const end = html.indexOf('-->', lt + 4);
      i = textStart = end === -1 ? len : end + 3;
      continue;
    }
    if (next === '!' || next === '?') {
      flushText(lt);
      const end = html.indexOf('>', lt + 2);
      i = textStart = end === -1 ? len : end + 1;
      continue;
    }
    const isClose = next === '/';
    const nameStart = isClose ? lt + 2 : lt + 1;
    if (!/[a-zA-Z]/.test(html[nameStart] || '')) {
      i = lt + 1; // literal "<" in text (e.g. "Price < 5000")
      continue;
    }
    // Find the end of the tag, skipping over quoted attribute values
    let j = nameStart;
    let quote = '';
    while (j < len) {
      const ch = html[j];
      if (quote) {
        if (ch === quote) quote = '';
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '>') {
        break;
      }
      j++;
    }
    if (j >= len) break;
    flushText(lt);
    const inner = html.slice(nameStart, j);
    const nameMatch = inner.match(/^[a-zA-Z][a-zA-Z0-9:-]*/);
    const name = (nameMatch ? nameMatch[0] : '').toLowerCase();
    i = textStart = j + 1;
    if (isClose) {
      tokens.push({ kind: 'close', name });
      continue;
    }
    const selfClosing = /\/\s*$/.test(inner) || VOID_ELEMENTS.has(name);
    tokens.push({
      kind: 'open',
      name,
      attrs: parseAttributes(inner.slice(name.length).replace(/\/\s*$/, '')),
      selfClosing
    });
    if (RAW_TEXT_ELEMENTS.has(name) && !selfClosing) {
      const closeRe = new RegExp(`</${name}\\s*>`, 'ig');
      closeRe.lastIndex = i;
      const cm = closeRe.exec(html);
      const end = cm ? cm.index : len;
      if (end > i) tokens.push({ kind: 'text', text: html.slice(i, end) });
      tokens.push({ kind: 'close', name });
      i = textStart = cm ? cm.index + cm[0].length : len;
    }
  }
  flushText(len);
  return tokens;
}

export function looksLikeHtml(raw: string): boolean {
  // [^<>]* rather than [^>]*: a scan from one "<" stops at the next one, so many unclosed
  // tags cost linear time instead of quadratic.
  return /<\s*(?:html|body|div|table|p|br|span|td|tr|a|meta|script|font|center|b|strong|h[1-6])\b[^<>]*>/i.test(raw);
}

/** The Subject header of saved email text, trimmed; undefined when there is none. */
export function subjectLine(text: string): string | undefined {
  // [ \t]* rather than \s*: \s also matches line breaks, which made long blank runs quadratic.
  const m = text.match(/^[ \t]*Subject:[ \t]*(.+)$/im);
  return m ? m[1].trim() : undefined;
}

/** Drops spaces and tabs before each line break, in linear time on long runs of them. */
export function trimLineEnds(text: string): string {
  // A loop, not /[ \t]+\n/g: that regex rescans a run from each of its characters (quadratic),
  // and a lookbehind fix would not parse in Safari before 16.4.
  const lines = text.split('\n');
  for (let i = 0; i < lines.length - 1; i++) {
    const line = lines[i];
    let end = line.length;
    while (end > 0 && (line[end - 1] === ' ' || line[end - 1] === '\t')) end--;
    lines[i] = line.slice(0, end);
  }
  return lines.join('\n');
}

const BLOCK_ELEMENTS = new Set([
  'p', 'div', 'tr', 'li', 'ul', 'ol', 'table', 'tbody', 'thead', 'tfoot', 'section', 'article',
  'header', 'footer', 'blockquote', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'br', 'hr', 'center',
  'left', 'dl', 'dt', 'dd', 'pre', 'address', 'form', 'fieldset', 'caption', 'main', 'nav', 'aside'
]);
const CELL_ELEMENTS = new Set(['td', 'th']);
const SKIP_CONTENT = new Set(['script', 'style', 'noscript', 'template', 'head', 'title']);

/** Converts HTML to readable text: block elements become line breaks, table cells become spaces. */
export function htmlToText(html: string): string {
  const out: string[] = [];
  let skipDepth = 0;
  for (const tok of tokenizeHtml(html)) {
    if (tok.kind === 'open') {
      if (SKIP_CONTENT.has(tok.name) && !tok.selfClosing) skipDepth++;
      else if (BLOCK_ELEMENTS.has(tok.name)) out.push('\n');
      else if (CELL_ELEMENTS.has(tok.name)) out.push(' ');
    } else if (tok.kind === 'close') {
      if (SKIP_CONTENT.has(tok.name)) skipDepth = Math.max(0, skipDepth - 1);
      else if (BLOCK_ELEMENTS.has(tok.name)) out.push('\n');
      else if (CELL_ELEMENTS.has(tok.name)) out.push(' ');
    } else if (skipDepth === 0) {
      out.push(decodeHtmlEntities(tok.text.replace(/[\r\n\t]+/g, ' ')));
    }
  }
  return out.join('');
}

/**
 * Normalizes text for extraction: removes invisible characters, unifies spaces, dashes, quotes and
 * arrows, collapses runs of whitespace and drops empty lines. Line structure is preserved.
 */
export function normalizeText(raw: string): string {
  if (!raw) return '';
  return raw
    .replace(/\r\n?/g, '\n')
    .replace(/[​-‍⁠﻿­‎‏]/g, '')
    .replace(/[  -   　\t\f\v]/g, ' ')
    .replace(/[‐-―−﹘﹣－]/g, '-')
    .replace(/[‘’‚‛′´`]/g, "'")
    .replace(/[“”„‟″]/g, '"')
    .replace(/[→⇒➔➝➜➡⟶⟹⮕↦➙➞➟➤➢]/g, '->')
    .split('\n')
    .map((ln) => ln.replace(/ {2,}/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

/** Raw HTML or plain text → normalized text. */
export function toPlainText(raw: string): string {
  if (!raw) return '';
  return normalizeText(looksLikeHtml(raw) ? htmlToText(raw) : decodeHtmlEntities(raw));
}

export function extractJsonLdBlocks(html: string): string[] {
  if (!html || !/ld\+json/i.test(html)) return [];
  const blocks: string[] = [];
  let capture = false;
  for (const tok of tokenizeHtml(html)) {
    if (tok.kind === 'open' && tok.name === 'script') {
      capture = /ld\+json/i.test(tok.attrs.type || '');
    } else if (tok.kind === 'text' && capture) {
      blocks.push(tok.text);
    } else if (tok.kind === 'close' && tok.name === 'script') {
      capture = false;
    }
  }
  return blocks;
}

export type MicrodataValue = string | MicrodataObject;
export interface MicrodataObject {
  '@type': string;
  [prop: string]: MicrodataValue | MicrodataValue[];
}

interface MicroItem {
  type: string;
  props: Record<string, MicrodataValue[]>;
}

/** Extracts Schema.org microdata (itemscope/itemprop) items as JSON-LD-like objects. */
export function extractMicrodataItems(html: string): MicrodataObject[] {
  if (!html || !/itemscope/i.test(html)) return [];
  interface Frame {
    name: string;
    item?: MicroItem;
    capture?: { item: MicroItem; props: string[]; buf: string };
  }
  const stack: Frame[] = [];
  const topLevel: MicroItem[] = [];
  const objects = new Map<MicroItem, MicrodataObject>();

  const currentItem = (): MicroItem | undefined => {
    for (let k = stack.length - 1; k >= 0; k--) if (stack[k].item) return stack[k].item;
    return undefined;
  };
  const addProp = (item: MicroItem, props: string[], value: MicrodataValue) => {
    for (const p of props) (item.props[p] ||= []).push(value);
  };
  const closeFrame = (frame: Frame) => {
    if (frame.capture) {
      const text = normalizeText(decodeHtmlEntities(frame.capture.buf)).replace(/\n/g, ' ');
      if (text) addProp(frame.capture.item, frame.capture.props, text);
    }
  };

  for (const tok of tokenizeHtml(html)) {
    if (tok.kind === 'text') {
      for (const f of stack) if (f.capture) f.capture.buf += tok.text;
      continue;
    }
    if (tok.kind === 'close') {
      const idx = stack.map((f) => f.name).lastIndexOf(tok.name);
      if (idx === -1) continue;
      while (stack.length > idx) closeFrame(stack.pop()!);
      continue;
    }
    const props = (tok.attrs.itemprop || '').split(/\s+/).filter(Boolean);
    const parent = currentItem();
    const frame: Frame = { name: tok.name };
    if ('itemscope' in tok.attrs) {
      const item: MicroItem = { type: tok.attrs.itemtype || '', props: {} };
      if (props.length && parent) addProp(parent, props, item as unknown as MicrodataValue);
      else topLevel.push(item);
      frame.item = item;
    } else if (props.length && parent) {
      const direct =
        tok.attrs.content ?? tok.attrs.datetime ?? tok.attrs.value ?? tok.attrs.href ?? tok.attrs.src;
      if (direct !== undefined) addProp(parent, props, direct.trim());
      else if (!tok.selfClosing) frame.capture = { item: parent, props, buf: '' };
    }
    if (!tok.selfClosing) stack.push(frame);
  }
  while (stack.length) closeFrame(stack.pop()!);

  const convert = (item: MicroItem): MicrodataObject => {
    const cached = objects.get(item);
    if (cached) return cached;
    const obj: MicrodataObject = { '@type': item.type.split(/[/#]/).filter(Boolean).pop() || item.type };
    objects.set(item, obj);
    for (const [k, vals] of Object.entries(item.props)) {
      const conv = vals.map((v) => (typeof v === 'string' ? v : convert(v as unknown as MicroItem)));
      obj[k] = conv.length === 1 ? conv[0] : conv;
    }
    return obj;
  };
  return topLevel.map(convert);
}
