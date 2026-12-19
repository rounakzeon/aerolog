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

export async function* readMboxMessages(
  stream: ReadableStream<Uint8Array>,
  opts: { maxMessageBytes?: number; stats?: MboxReadStats } = {}
): AsyncGenerator<MboxMessage> {
  const max = opts.maxMessageBytes ?? MBOX_MAX_MESSAGE_BYTES;
  const reader = stream.getReader();
  let carry = '';
  let lines: string[] = [];
  let size = 0;
  let inMessage = false;
  let skipping = false;
  let bytesRead = 0;
  let finished = false;
  // The first separator sets the rule: when it carries a date, a body line that starts with "From "
  // but was not escaped as ">From " stays in its message instead of splitting it.
  let datedSeparators: boolean | null = null;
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

  const handleLine = (line: string) => {
    if (isSeparator(line)) {
      closeMessage();
      inMessage = true;
      return;
    }
    if (!inMessage || skipping) return;
    const text = /^>+From /.test(line) ? line.slice(1) : line;
    size += text.length;
    if (size > max) {
      skipping = true;
      lines = [];
      return;
    }
    lines.push(text);
  };

  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (value && value.length) {
        bytesRead += value.length;
        carry += bytesToBinaryString(value);
      }
      let start = 0;
      let nl: number;
      while ((nl = carry.indexOf('\n', start)) >= 0) {
        handleLine(carry.slice(start, nl + 1));
        start = nl + 1;
      }
      carry = carry.slice(start);
      if (done) {
        if (carry) handleLine(carry);
        carry = '';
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
