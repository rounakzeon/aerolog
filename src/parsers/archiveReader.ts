// Reads the files inside a compressed download, such as a Google Takeout export (.zip or .tgz),
// without unpacking it to disk and without holding it in memory: zip entries are read straight from
// their place in the file, and tar entries stream past once. Decompression uses the browser's own
// DecompressionStream ("deflate-raw" for zip, "gzip" for .tgz/.gz). Pure: works on any Blob.

export type ArchiveKind = 'zip' | 'tar' | 'tgz' | 'gz';

export interface ArchiveEntry {
  /** Path inside the archive, e.g. "Takeout/Mail/All mail Including Spam and Trash.mbox". */
  name: string;
  /** Uncompressed size in bytes (0 when unknown, as for a .gz file). */
  size: number;
  /** The entry's bytes. Open it at most once, before the next entry is asked for. */
  stream(): ReadableStream<Uint8Array>;
}

export interface ArchiveReadStats {
  /** Files that can't be read: encrypted, or packed with an unsupported method. */
  unreadable: number;
}

export interface ArchiveReadOptions {
  stats?: ArchiveReadStats;
  /** Bytes of the archive file read so far, as reading goes on. */
  onProgress?: (bytesRead: number) => void;
}

export class ArchiveError extends Error {}

export function archiveKind(name: string): ArchiveKind | null {
  const n = name.toLowerCase();
  if (n.endsWith('.zip')) return 'zip';
  if (n.endsWith('.tgz') || n.endsWith('.tar.gz')) return 'tgz';
  if (n.endsWith('.tar')) return 'tar';
  if (n.endsWith('.gz')) return 'gz';
  return null;
}

export async function* readArchiveEntries(file: Blob, name: string, opts: ArchiveReadOptions = {}): AsyncGenerator<ArchiveEntry> {
  const kind = archiveKind(name);
  if (kind === 'zip') {
    yield* readZip(file, opts);
  } else if (kind === 'tar' || kind === 'tgz') {
    yield* readTar(counted(file.stream(), opts.onProgress), kind === 'tgz', opts);
  } else if (kind === 'gz') {
    const base = (name.split('/').pop() || name).replace(/\.gz$/i, '');
    let used = false;
    yield {
      name: base,
      size: 0,
      stream: () => {
        if (used) throw new ArchiveError('An archive entry can only be read once.');
        used = true;
        return decompress(counted(file.stream(), opts.onProgress), 'gzip');
      }
    };
  } else {
    throw new ArchiveError(`${name} is not an archive StubAtlas can open.`);
  }
}

function decompress(stream: ReadableStream<Uint8Array>, format: 'gzip' | 'deflate-raw'): ReadableStream<Uint8Array> {
  let ds: DecompressionStream;
  try {
    ds = new DecompressionStream(format);
  } catch {
    throw new ArchiveError('This browser cannot open compressed files. Open the archive on your device and choose the .mbox file inside.');
  }
  return stream.pipeThrough(ds as unknown as ReadableWritablePair<Uint8Array, Uint8Array>);
}

/** Passes bytes through unchanged and reports the running total (plus a starting offset). */
function counted(stream: ReadableStream<Uint8Array>, onProgress?: (n: number) => void, start = 0): ReadableStream<Uint8Array> {
  if (!onProgress) return stream;
  let total = start;
  return stream.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        total += chunk.length;
        onProgress(total);
        controller.enqueue(chunk);
      }
    })
  );
}

// ---- zip ---------------------------------------------------------------------------------------

const ZIP_EOCD = 0x06054b50;
const ZIP64_LOCATOR = 0x07064b50;
const ZIP64_EOCD = 0x06064b50;
const ZIP_CENTRAL = 0x02014b50;
const ZIP_LOCAL = 0x04034b50;
const MAX16 = 0xffff;
const MAX32 = 0xffffffff;

async function bytesAt(file: Blob, start: number, end: number): Promise<DataView> {
  const buf = await file.slice(start, end).arrayBuffer();
  return new DataView(buf);
}

const u64 = (v: DataView, at: number) => Number(v.getBigUint64(at, true));
const notZip = () => new ArchiveError('This file is not a zip archive, or it is damaged.');

async function* readZip(file: Blob, opts: ArchiveReadOptions): AsyncGenerator<ArchiveEntry> {
  // The end record sits in the last 22 bytes, or up to 64 KB earlier when the zip has a comment.
  const tailStart = Math.max(0, file.size - (22 + MAX16));
  const tail = await bytesAt(file, tailStart, file.size);
  let eocd = -1;
  for (let i = tail.byteLength - 22; i >= 0; i--) {
    if (tail.getUint32(i, true) === ZIP_EOCD) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw notZip();
  let count = tail.getUint16(eocd + 10, true);
  let cdSize = tail.getUint32(eocd + 12, true);
  let cdOffset = tail.getUint32(eocd + 16, true);
  if (count === MAX16 || cdSize === MAX32 || cdOffset === MAX32) {
    const locAt = tailStart + eocd - 20;
    if (locAt < 0) throw notZip();
    const loc = await bytesAt(file, locAt, locAt + 20);
    if (loc.getUint32(0, true) !== ZIP64_LOCATOR) throw notZip();
    const recAt = u64(loc, 8);
    const rec = await bytesAt(file, recAt, recAt + 56);
    if (rec.byteLength < 56 || rec.getUint32(0, true) !== ZIP64_EOCD) throw notZip();
    count = u64(rec, 32);
    cdSize = u64(rec, 40);
    cdOffset = u64(rec, 48);
  }
  if (cdOffset + cdSize > file.size) throw notZip();
  const cd = await bytesAt(file, cdOffset, cdOffset + cdSize);
  const names = new TextDecoder('utf-8');

  let p = 0;
  for (let i = 0; i < count; i++) {
    if (p + 46 > cd.byteLength || cd.getUint32(p, true) !== ZIP_CENTRAL) throw notZip();
    const flags = cd.getUint16(p + 8, true);
    const method = cd.getUint16(p + 10, true);
    let compSize = cd.getUint32(p + 20, true);
    let size = cd.getUint32(p + 24, true);
    const nameLen = cd.getUint16(p + 28, true);
    const extraLen = cd.getUint16(p + 30, true);
    const commentLen = cd.getUint16(p + 32, true);
    let localAt = cd.getUint32(p + 42, true);
    const name = names.decode(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nameLen));
    // ZIP64 extra field: only the values that were too big for 32 bits, in this order.
    let x = p + 46 + nameLen;
    const extraEnd = x + extraLen;
    while (x + 4 <= extraEnd) {
      const id = cd.getUint16(x, true);
      const len = cd.getUint16(x + 2, true);
      if (id === 0x0001) {
        let q = x + 4;
        if (size === MAX32) (size = u64(cd, q)), (q += 8);
        if (compSize === MAX32) (compSize = u64(cd, q)), (q += 8);
        if (localAt === MAX32) localAt = u64(cd, q);
      }
      x += 4 + len;
    }
    p = extraEnd + commentLen;

    if (name.endsWith('/')) continue;
    if (flags & 1 || (method !== 0 && method !== 8)) {
      if (opts.stats) opts.stats.unreadable++;
      continue;
    }
    const local = await bytesAt(file, localAt, localAt + 30);
    if (local.byteLength < 30 || local.getUint32(0, true) !== ZIP_LOCAL) throw notZip();
    const dataAt = localAt + 30 + local.getUint16(26, true) + local.getUint16(28, true);
    yield {
      name,
      size,
      stream: () => {
        const raw = counted(file.slice(dataAt, dataAt + compSize).stream(), opts.onProgress, dataAt);
        return method === 8 ? decompress(raw, 'deflate-raw') : raw;
      }
    };
  }
}

// ---- tar ---------------------------------------------------------------------------------------

/** Reads exact byte counts from a stream. */
class ByteReader {
  private chunks: Uint8Array[] = [];
  private buffered = 0;
  private done = false;

  constructor(private readonly reader: ReadableStreamDefaultReader<Uint8Array>) {}

  private async fill(n: number): Promise<void> {
    while (this.buffered < n && !this.done) {
      const { value, done } = await this.reader.read();
      if (done) this.done = true;
      else if (value && value.length) {
        this.chunks.push(value);
        this.buffered += value.length;
      }
    }
  }

  /** Up to `max` bytes (fewer only at the end of the stream; empty there). */
  async some(max: number): Promise<Uint8Array> {
    await this.fill(1);
    if (!this.chunks.length) return new Uint8Array(0);
    const first = this.chunks[0];
    if (first.length <= max) {
      this.chunks.shift();
      this.buffered -= first.length;
      return first;
    }
    this.chunks[0] = first.subarray(max);
    this.buffered -= max;
    return first.subarray(0, max);
  }

  async exactly(n: number): Promise<Uint8Array> {
    const out = new Uint8Array(n);
    let got = 0;
    while (got < n) {
      const part = await this.some(n - got);
      if (!part.length) throw new ArchiveError('The archive ends in the middle of a file; it may be incomplete.');
      out.set(part, got);
      got += part.length;
    }
    return out;
  }

  async skip(n: number): Promise<void> {
    while (n > 0) {
      const part = await this.some(Math.min(n, 1 << 20));
      if (!part.length) throw new ArchiveError('The archive ends in the middle of a file; it may be incomplete.');
      n -= part.length;
    }
  }

  async cancel(): Promise<void> {
    await this.reader.cancel().catch(() => undefined);
  }
}

const ascii = (b: Uint8Array, start: number, len: number) => {
  let end = start;
  while (end < start + len && b[end] !== 0) end++;
  return new TextDecoder('utf-8').decode(b.subarray(start, end));
};

function tarNumber(b: Uint8Array, start: number, len: number): number {
  if (b[start] & 0x80) {
    // base-256, used by GNU tar for sizes of 8 GB and more
    let n = b[start] & 0x7f;
    for (let i = start + 1; i < start + len; i++) n = n * 256 + b[i];
    return n;
  }
  const s = ascii(b, start, len).trim();
  return s ? parseInt(s, 8) : 0;
}

function paxRecords(b: Uint8Array): Map<string, string> {
  const out = new Map<string, string>();
  const text = new TextDecoder('utf-8').decode(b);
  let p = 0;
  while (p < text.length) {
    const sp = text.indexOf(' ', p);
    if (sp < 0) break;
    const len = parseInt(text.slice(p, sp), 10);
    if (!(len > 0)) break;
    const rec = text.slice(sp + 1, p + len).replace(/\n$/, '');
    const eq = rec.indexOf('=');
    if (eq > 0) out.set(rec.slice(0, eq), rec.slice(eq + 1));
    p += len;
  }
  return out;
}

async function* readTar(source: ReadableStream<Uint8Array>, gzipped: boolean, opts: ArchiveReadOptions): AsyncGenerator<ArchiveEntry> {
  const input = new ByteReader((gzipped ? decompress(source, 'gzip') : source).getReader());
  let longName: string | null = null;
  let paxPath: string | null = null;
  let paxSize: number | null = null;
  let finished = false;
  try {
    for (;;) {
      const head = await input.some(512).then(async (first) => {
        if (first.length === 0 || first.length === 512) return first;
        const rest = await input.exactly(512 - first.length);
        const h = new Uint8Array(512);
        h.set(first);
        h.set(rest, first.length);
        return h;
      });
      if (head.length === 0 || head.every((x) => x === 0)) break;
      let name = ascii(head, 0, 100);
      if (ascii(head, 257, 5) === 'ustar') {
        const prefix = ascii(head, 345, 155);
        if (prefix) name = `${prefix}/${name}`;
      }
      let size = tarNumber(head, 124, 12);
      const type = String.fromCharCode(head[156] || 48);
      const padded = (n: number) => Math.ceil(n / 512) * 512;

      if (type === 'x' || type === 'g' || type === 'L') {
        const body = await input.exactly(size);
        await input.skip(padded(size) - size);
        if (type === 'L') longName = ascii(body, 0, body.length);
        if (type === 'x') {
          const recs = paxRecords(body);
          if (recs.has('path')) paxPath = recs.get('path') as string;
          if (recs.has('size')) paxSize = Number(recs.get('size'));
        }
        continue;
      }
      if (paxPath !== null) name = paxPath;
      else if (longName !== null) name = longName;
      if (paxSize !== null) size = paxSize;
      longName = paxPath = null;
      paxSize = null;

      if (type !== '0' && type !== '\0' && type !== '7') {
        await input.skip(padded(size));
        continue;
      }

      let remaining = size;
      let opened = false;
      let inflight: Promise<unknown> = Promise.resolve();
      yield {
        name,
        size,
        stream: () => {
          if (opened) throw new ArchiveError('An archive entry can only be read once.');
          opened = true;
          return new ReadableStream<Uint8Array>({
            async pull(controller) {
              if (remaining <= 0) {
                controller.close();
                return;
              }
              const read = input.some(Math.min(remaining, 1 << 20));
              inflight = read.catch(() => undefined);
              const part = await read;
              if (!part.length) {
                controller.error(new ArchiveError('The archive ends in the middle of a file; it may be incomplete.'));
                return;
              }
              remaining -= part.length;
              controller.enqueue(part.slice());
              if (remaining <= 0) controller.close();
            },
            cancel() {
              // the rest of this entry is skipped when the next one is asked for
            }
          });
        }
      };
      await inflight;
      await input.skip(remaining + (padded(size) - size));
      remaining = 0;
    }
    finished = true;
  } finally {
    if (!finished) await input.cancel();
  }
}
