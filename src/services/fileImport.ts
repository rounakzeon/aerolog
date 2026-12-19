// Finds flights in files the user picks: saved emails (.eml), Gmail exports from Google Takeout
// (.mbox, streamed message by message), PDF tickets and plain text or HTML. Everything is read on
// the device; I/O is injected (PDF text) so the whole pipeline runs in Node tests.

import type { Airline, Airport, FlightRecord, PassengerFilterConfig, ScanKeywords, ScannedCandidate } from '../types';
import { extractFlightLegs, finalizeCandidates, mergeExtractedLegs, type ExtractedLeg } from '../parsers/emailParser';
import { looksLikeHtml, subjectLine } from '../parsers/htmlText';
import { bytesToBinaryString, parseMimeMessage, type ParsedMimeMessage } from '../parsers/mimeMessage';
import { readMboxMessages, type MboxReadStats } from '../parsers/mboxReader';
import { archiveKind, readArchiveEntries, type ArchiveReadStats } from '../parsers/archiveReader';
import { matchesFlightSearchLocally } from '../utils/flightMath';

export interface FileImportDeps {
  extractPdfText(bytes: Uint8Array): Promise<string>;
}

export interface FileImportOptions {
  keywords: ScanKeywords;
  /** Read PDF tickets attached to emails (PDF files picked on their own are always read). */
  scanPdfs: boolean;
  existingFlights: FlightRecord[];
  airports: Record<string, Airport>;
  airlines: Record<string, Airline>;
  todayIso: string;
  passengerFilter?: PassengerFilterConfig;
  onProgress: (text: string, pct: number) => void;
  /** Lets the page repaint during long imports; defaults to a setTimeout(0) pause. */
  yieldToUi?: () => Promise<void>;
}

export interface FileImportStats {
  files: number;
  /** Emails (and stand-alone documents) read. */
  messages: number;
  /** Emails in a Gmail export that don't look like flight emails (not parsed further). */
  skippedNotFlight: number;
  /** Emails too large to read. */
  oversized: number;
  failed: number;
  /** Compressed downloads (.zip, .tgz…) that couldn't be opened: damaged, or a kind not supported. */
  archives: string[];
  /** Compressed downloads that opened but held no .mbox, .eml or PDF files. */
  emptyArchives: string[];
}

type FileKind = 'pdf' | 'eml' | 'mbox' | 'archive' | 'text';

function fileKind(name: string, type = ''): FileKind {
  type = type.toLowerCase();
  if (/\.pdf$/i.test(name) || type === 'application/pdf') return 'pdf';
  if (/\.eml$/i.test(name) || type === 'message/rfc822') return 'eml';
  if (/\.mbox$/i.test(name) || type === 'application/mbox') return 'mbox';
  if (archiveKind(name) || /\.(?:zip|tgz|tar|gz|bz2|xz|7z|rar)$/i.test(name)) return 'archive';
  return 'text';
}

/** One file to read: a file the person picked, or a file inside a picked archive. */
interface Source {
  name: string;
  kind: FileKind;
  stream(): ReadableStream<Uint8Array>;
  bytes(): Promise<Uint8Array>;
  text(): Promise<string>;
  /** How far into the picked file reading has got, in bytes of that file. */
  position(readOfThis: number): number;
}

const baseName = (path: string) => path.split('/').pop() || path;

/** The line shown when an import finishes. */
export function fileImportSummary(stats: FileImportStats, found: number): string {
  const count = (n: number, word: string) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;
  const head =
    stats.messages === stats.files
      ? `Scanned ${count(stats.files, 'file')}`
      : `Read ${count(stats.messages, 'email')} from ${count(stats.files, 'file')}`;
  const extras = [
    stats.failed > 0 ? `${stats.failed.toLocaleString()} could not be read` : '',
    stats.oversized > 0 ? `${stats.oversized.toLocaleString()} too large to read` : '',
    ...stats.archives.map((name) => `${name} couldn’t be opened: open it on your device and choose the .mbox file inside`),
    ...stats.emptyArchives.map((name) => `${name} has no .mbox, .eml or PDF files inside`)
  ].filter(Boolean);
  return `${head}: ${count(found, 'flight')} found${extras.map((x) => ` · ${x}`).join('')}`;
}

const plural = (n: number, word: string) => `${n.toLocaleString('en-IN')} ${word}${n === 1 ? '' : 's'}`;

export async function importEmailFiles(
  files: File[],
  deps: FileImportDeps,
  opts: FileImportOptions
): Promise<{ candidates: ScannedCandidate[]; stats: FileImportStats }> {
  const stats: FileImportStats = { files: files.length, messages: 0, skippedNotFlight: 0, oversized: 0, failed: 0, archives: [], emptyArchives: [] };
  const yieldToUi = opts.yieldToUi || (() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
  const totalBytes = files.reduce((n, f) => n + (f.size || 0), 0) || 1;
  const candidates: ScannedCandidate[] = [];
  let doneBytes = 0;
  let legsFound = 0;
  let lastReport = 0;
  let lastYield = Date.now();
  let current = '';

  const status = (verb: string) => `${verb} ${current}: ${plural(stats.messages, 'email')} · ${plural(legsFound, 'flight')} found`;
  const report = (fileBytes: number) => {
    const now = Date.now();
    if (now - lastReport < 250) return;
    lastReport = now;
    opts.onProgress(status('Reading'), Math.max(0, Math.min(99, Math.round(((doneBytes + fileBytes) / totalBytes) * 100))));
  };
  const breathe = async () => {
    if (Date.now() - lastYield >= 50) {
      await yieldToUi();
      lastYield = Date.now();
    }
  };

  const readPdfTexts = async (msg: ParsedMimeMessage): Promise<string[]> => {
    const texts: string[] = [];
    if (!opts.scanPdfs) return texts;
    for (const pdf of msg.pdfAttachments) {
      try {
        const text = await deps.extractPdfText(pdf.bytes);
        if (text) texts.push(text);
      } catch {
        // unreadable or password-protected PDF: the email body still counts
      }
    }
    return texts;
  };

  const legsOf = async (msg: ParsedMimeMessage, label: string, readTexts?: string[]): Promise<ExtractedLeg[]> => {
    const pdfTexts = readTexts ?? (await readPdfTexts(msg));
    return extractFlightLegs(
      { subject: msg.subject, from: msg.from, htmlParts: msg.htmlParts, textParts: msg.textParts, pdfTexts, sentAt: msg.date || undefined },
      { airports: opts.airports, airlines: opts.airlines, todayIso: opts.todayIso, sourceLabel: label }
    );
  };

  const readSource = async (src: Source): Promise<void> => {
    current = baseName(src.name);
    const fileLegs: ExtractedLeg[] = [];
    const add = (legs: ExtractedLeg[]) => {
      fileLegs.push(...legs);
      legsFound += legs.length;
    };

    if (src.kind === 'mbox') {
      const mboxStats: MboxReadStats = { oversized: 0 };
      try {
        for await (const m of readMboxMessages(src.stream(), { stats: mboxStats })) {
          stats.messages++;
          try {
            const msg = parseMimeMessage(m.raw);
            const searchable = [msg.subject, msg.from, ...msg.textParts, ...msg.htmlParts, ...msg.attachmentNames].join('\n');
            let isFlight = matchesFlightSearchLocally(searchable, opts.keywords);
            let pdfTexts: string[] | undefined;
            if (!isFlight && opts.scanPdfs && msg.pdfAttachments.length) {
              // a ticket PDF can be the only sign that an email is about a flight
              pdfTexts = await readPdfTexts(msg);
              isFlight = matchesFlightSearchLocally(pdfTexts.join('\n'), opts.keywords);
            }
            if (!isFlight) stats.skippedNotFlight++;
            else add(await legsOf(msg, current, pdfTexts));
          } catch {
            stats.failed++;
          }
          report(src.position(m.bytesRead));
          await breathe();
        }
      } catch {
        stats.failed++;
      }
      stats.oversized += mboxStats.oversized;
    } else {
      stats.messages++;
      try {
        if (src.kind === 'pdf') {
          const text = await deps.extractPdfText(await src.bytes());
          if (text) add(extractFlightLegs({ pdfTexts: [text] }, { airports: opts.airports, airlines: opts.airlines, todayIso: opts.todayIso, sourceLabel: current }));
        } else if (src.kind === 'eml') {
          add(await legsOf(parseMimeMessage(bytesToBinaryString(await src.bytes())), current));
        } else {
          const text = await src.text();
          const subject = subjectLine(text);
          const html = looksLikeHtml(text);
          add(
            extractFlightLegs(
              { subject, htmlParts: html ? [text] : [], textParts: html ? [] : [text] },
              { airports: opts.airports, airlines: opts.airlines, todayIso: opts.todayIso, sourceLabel: current }
            )
          );
        }
      } catch {
        stats.failed++;
      }
    }

    candidates.push(
      ...finalizeCandidates(mergeExtractedLegs(fileLegs), {
        sourceLabel: current,
        existingFlights: opts.existingFlights,
        airports: opts.airports,
        airlines: opts.airlines,
        todayIso: opts.todayIso,
        passengerFilter: opts.passengerFilter
      })
    );
  };

  for (const file of files) {
    current = file.name || 'file';
    const kind = fileKind(current, file.type || '');

    if (kind === 'archive') {
      const archiveName = current;
      let rawRead = 0;
      let readable = 0;
      const archiveStats: ArchiveReadStats = { unreadable: 0 };
      try {
        for await (const entry of readArchiveEntries(file, archiveName, { stats: archiveStats, onProgress: (n) => (rawRead = n) })) {
          const entryKind = fileKind(entry.name);
          // Inside an archive only emails and tickets are read: Takeout also holds index pages and
          // other products' files, which never hold flights.
          if (entryKind !== 'mbox' && entryKind !== 'eml' && entryKind !== 'pdf') continue;
          readable++;
          const bytes = async () => new Uint8Array(await new Response(entry.stream()).arrayBuffer());
          await readSource({
            name: entry.name,
            kind: entryKind,
            stream: () => entry.stream(),
            bytes,
            text: async () => new TextDecoder().decode(await bytes()),
            position: () => rawRead
          });
          report(rawRead);
          await breathe();
        }
        if (!readable) stats.emptyArchives.push(archiveName);
      } catch {
        stats.archives.push(archiveName);
      }
      stats.failed += archiveStats.unreadable;
    } else {
      await readSource({
        name: current,
        kind,
        stream: () => file.stream(),
        bytes: async () => new Uint8Array(await file.arrayBuffer()),
        text: () => file.text(),
        position: (n) => n
      });
    }

    doneBytes += file.size || 0;
    report(0);
    await breathe();
  }

  legsFound = candidates.length;
  if (files.length !== 1) current = plural(files.length, 'file');
  opts.onProgress(status('Finished'), 100);
  return { candidates, stats };
}
