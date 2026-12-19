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

  const handleLine = (line: string) => {
    if (line.startsWith('From ')) {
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
