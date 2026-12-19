// Splits a mailbox file (.mbox, as Google Takeout exports Gmail) into raw messages while it streams,
// so a multi-gigabyte export is never held in memory at once. Pure: works on any ReadableStream.

import { bytesToBinaryString } from './mimeMessage';

export interface MboxMessage {
  /** The message as a binary string (one char per byte), without its "From " separator line. */
  raw: string;
  /** Bytes consumed from the stream when this message was complete (for progress). */
  bytesRead: number;
}

export interface MboxReadStats {
  oversized: number;
}

/** Messages larger than this are skipped (Gmail's own limit is 25 MB before encoding). */
export const MBOX_MAX_MESSAGE_BYTES = 40 * 1024 * 1024;

/** A separator with an mbox date, e.g. Takeout's "From 1789…@xxx Wed Dec 31 06:22:53 +0000 2025". */
const DATED_SEPARATOR_RE =
  /^From \S+ +(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun),? +(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) +\d{1,2} +\d{1,2}:\d{2}/i;

/** A header field line, e.g. "Subject: …" or Takeout's "X-GM-THRID: …". */
const HEADER_LINE_RE = /^[!-9;-~]+:/;

/** Stands for a line longer than the buffer's limit, whose text was dropped as it arrived. */
export const OVERLONG_LINE: unique symbol = Symbol('overlong line');

/**
 * Cuts text into lines (each keeps its "\n"). A line that grows past `maxLine` before its end arrives
 * is dropped as it streams and reported once as OVERLONG_LINE, so memory never holds more than
 * `maxLine` characters of an unfinished line.
 */
export class LineBuffer {
  private carry = '';
  private dropping = false;

  constructor(private readonly maxLine: number) {}

  get held(): number {
    return this.carry.length;
  }

  push(text: string): (string | typeof OVERLONG_LINE)[] {
    const out: (string | typeof OVERLONG_LINE)[] = [];
    let start = 0;
    let nl: number;
    while ((nl = text.indexOf('\n', start)) >= 0) {
      if (this.dropping) this.dropping = false;
      else out.push(this.carry + text.slice(start, nl + 1));
      this.carry = '';
      start = nl + 1;
    }
    if (!this.dropping) {
      this.carry += text.slice(start);
      if (this.carry.length > this.maxLine) {
        this.carry = '';
        this.dropping = true;
        out.push(OVERLONG_LINE);
      }
    }
    return out;
  }

  end(): (string | typeof OVERLONG_LINE)[] {
    const rest = this.carry;
    this.carry = '';
    this.dropping = false;
    return rest ? [rest] : [];
  }
}

export async function* readMboxMessages(
  stream: ReadableStream<Uint8Array>,
  opts: { maxMessageBytes?: number; stats?: MboxReadStats } = {}
): AsyncGenerator<MboxMessage> {
  const max = opts.maxMessageBytes ?? MBOX_MAX_MESSAGE_BYTES;
  const reader = stream.getReader();
  const buffer = new LineBuffer(max);
  let lines: string[] = [];
  let size = 0;
  let inMessage = false;
  let skipping = false;
  let bytesRead = 0;
  let finished = false;
  // The first separator sets the rule: when it carries a date, a body line that starts with "From "
  // but was not escaped as ">From " stays in its message instead of splitting it.
  let datedSeparators: boolean | null = null;
  // A "From " line only starts a message when a header line follows it; until the next line
  // arrives, it waits here. Otherwise it was an unescaped body line and stays in its message.
  let pendingSeparator: string | null = null;
  const completed: string[] = [];

  const closeMessage = () => {
    if (!inMessage) return;
    if (skipping) {
      if (opts.stats) opts.stats.oversized++;
    } else {
      completed.push(lines.join(''));
    }
    lines = [];
    size = 0;
    skipping = false;
  };

  const isSeparator = (line: string) => {
    if (!line.startsWith('From ')) return false;
    if (datedSeparators === null) datedSeparators = DATED_SEPARATOR_RE.test(line);
    return !datedSeparators || DATED_SEPARATOR_RE.test(line);
  };

  const bodyLine = (line: string | typeof OVERLONG_LINE) => {
    if (!inMessage || skipping) return;
    if (line === OVERLONG_LINE) {
      skipping = true;
      lines = [];
      return;
    }
    const text = /^>+From /.test(line) ? line.slice(1) : line;
    size += text.length;
    if (size > max) {
      skipping = true;
      lines = [];
      return;
    }
    lines.push(text);
  };

  const handleLine = (line: string | typeof OVERLONG_LINE) => {
    if (pendingSeparator !== null) {
      const candidate = pendingSeparator;
      pendingSeparator = null;
      if (line !== OVERLONG_LINE && HEADER_LINE_RE.test(line)) {
        closeMessage();
        inMessage = true;
      } else {
        bodyLine(candidate);
      }
    }
    if (line !== OVERLONG_LINE && isSeparator(line)) {
      pendingSeparator = line;
      return;
    }
    bodyLine(line);
  };

  const flush = () => {
    if (pendingSeparator !== null) bodyLine(pendingSeparator);
    pendingSeparator = null;
  };

  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (value && value.length) {
        bytesRead += value.length;
        for (const line of buffer.push(bytesToBinaryString(value))) handleLine(line);
      }
      if (done) {
        for (const line of buffer.end()) handleLine(line);
        flush();
        closeMessage();
        finished = true;
      }
      while (completed.length) yield { raw: completed.shift() as string, bytesRead };
      if (done) return;
    }
  } finally {
    if (!finished) await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
