import test from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { fileImportSummary, importEmailFiles, type FileImportOptions } from './fileImport';
import { makeTar, makeZip } from '../parsers/__fixtures__/node/archives';
import { CURATED_AIRPORTS } from '../data/airports';
import { CURATED_AIRLINES } from '../data/airlines';
import {
  AIR_ASTANA_HTML,
  AIR_ASTANA_PDF_TEXT,
  AIR_ASTANA_PNR,
  AIR_ASTANA_SUBJECT
} from '../parsers/__fixtures__/airAstanaBoardingPass';

const summary = (c: { flightNo: string; from: string; to: string; date: string }) => `${c.flightNo} ${c.from}-${c.to} ${c.date}`;
const b64Lines = (data: string | Uint8Array) =>
  (Buffer.from(data as string).toString('base64').match(/.{1,76}/g) || []).join('\r\n');

const AIR_ASTANA_EML = [
  'From: Air Astana <noreply@info.airastana.com>',
  `Subject: ${AIR_ASTANA_SUBJECT}`,
  'Date: Wed, 31 Dec 2025 06:22:53 +0000',
  'MIME-Version: 1.0',
  'Content-Type: multipart/alternative; boundary="aa"',
  '',
  '--aa',
  'Content-Type: text/html; charset=UTF-8',
  'Content-Transfer-Encoding: base64',
  '',
  b64Lines(AIR_ASTANA_HTML),
  '--aa--',
  ''
].join('\r\n');

const PDF_BYTES = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0xff, 0x00]);
const PDF_EML = [
  'From: Air Astana <noreply@info.airastana.com>',
  'Subject: Your e-ticket',
  'Date: Wed, 31 Dec 2025 06:22:53 +0000',
  'Content-Type: multipart/mixed; boundary="pp"',
  '',
  '--pp',
  'Content-Type: text/plain',
  '',
  `Booking Reference: ${AIR_ASTANA_PNR}`,
  '--pp',
  'Content-Type: application/pdf; name="boarding-pass.pdf"',
  'Content-Transfer-Encoding: base64',
  '',
  b64Lines(PDF_BYTES),
  '--pp--',
  ''
].join('\r\n');

const NEWSLETTER_EML = ['From: shop@example.com', 'Subject: Big sale', 'Content-Type: text/plain', '', 'Shoes 20% off', ''].join('\r\n');

/** Takeout-style mailbox: "From " separator lines, ">From " escaping. */
function mbox(messages: string[]): string {
  return messages
    .map((m, i) => `From 17${i}@xxx Wed Dec 31 06:22:53 +0000 2025\n${m.replace(/^From /gm, '>From ')}\n`)
    .join('');
}

const file = (text: string | Uint8Array, name: string) =>
  new File([typeof text === 'string' ? Buffer.from(text, 'utf8') : text], name);

function options(overrides: Partial<FileImportOptions> = {}): FileImportOptions & { progress: Array<[string, number]> } {
  const progress: Array<[string, number]> = [];
  return {
    keywords: { tickets: [], airlines: [] },
    scanPdfs: true,
    existingFlights: [],
    airports: CURATED_AIRPORTS,
    airlines: CURATED_AIRLINES,
    todayIso: '2026-11-30',
    onProgress: (text, pct) => {
      progress.push([text, pct]);
    },
    yieldToUi: async () => undefined,
    progress,
    ...overrides
  };
}

const noPdf = { extractPdfText: async () => '' };

test('.eml: base64 HTML boarding pass is found like the Gmail scan finds it', async () => {
  const { candidates, stats } = await importEmailFiles([file(AIR_ASTANA_EML, 'boarding.eml')], noPdf, options());
  assert.deepEqual(candidates.map(summary), ['KC 858 SCO-ALA 2026-01-01']);
  assert.equal(stats.messages, 1);
  assert.equal(stats.files, 1);
});

test('.eml: PDF ticket bytes reach the PDF reader and its text is used', async () => {
  const seen: number[][] = [];
  const deps = {
    extractPdfText: async (bytes: Uint8Array) => {
      seen.push(Array.from(bytes));
      return AIR_ASTANA_PDF_TEXT;
    }
  };
  const { candidates } = await importEmailFiles([file(PDF_EML, 'ticket.eml')], deps, options());
  assert.deepEqual(candidates.map(summary), ['KC 858 SCO-ALA 2026-01-01']);
  assert.deepEqual(seen, [Array.from(PDF_BYTES)]);
});

test('.mbox: every message is read, non-flight mail is skipped, repeats are merged', async () => {
  const text = mbox([NEWSLETTER_EML, AIR_ASTANA_EML, AIR_ASTANA_EML]);
  const { candidates, stats } = await importEmailFiles([file(text, 'All mail.mbox')], noPdf, options());
  assert.deepEqual(candidates.map(summary), ['KC 858 SCO-ALA 2026-01-01']);
  assert.equal(stats.messages, 3);
  assert.equal(stats.skippedNotFlight, 1);
});

test('.mbox with PDF reading off never opens a PDF', async () => {
  let calls = 0;
  const deps = {
    extractPdfText: async () => {
      calls++;
      return AIR_ASTANA_PDF_TEXT;
    }
  };
  await importEmailFiles([file(mbox([PDF_EML]), 'x.mbox')], deps, options({ scanPdfs: false }));
  assert.equal(calls, 0);
});

/** A plain email whose only flight details are in its attached PDF. */
const GENERIC_PDF_EML = [
  'From: documents@example.com',
  'Subject: Your documents',
  'Date: Wed, 31 Dec 2025 06:22:53 +0000',
  'Content-Type: multipart/mixed; boundary="gg"',
  '',
  '--gg',
  'Content-Type: text/plain',
  '',
  'Please find your documents attached.',
  '--gg',
  'Content-Type: application/pdf; name="document.pdf"',
  'Content-Transfer-Encoding: base64',
  '',
  b64Lines(PDF_BYTES),
  '--gg--',
  ''
].join('\r\n');

test('.mbox: an email whose flight is only in its PDF is still found', async () => {
  // a complete ticket PDF: the boarding pass plus its labelled booking reference
  const deps = { extractPdfText: async () => `${AIR_ASTANA_PDF_TEXT}\nBooking Reference: ${AIR_ASTANA_PNR}` };
  const { candidates, stats } = await importEmailFiles([file(mbox([GENERIC_PDF_EML]), 'x.mbox')], deps, options());
  assert.deepEqual(candidates.map(summary), ['KC 858 SCO-ALA 2026-01-01']);
  assert.equal(stats.skippedNotFlight, 0);
});

test('.mbox: an email with an unrelated PDF is skipped after its PDF is read', async () => {
  let calls = 0;
  const deps = {
    extractPdfText: async () => {
      calls++;
      return 'Invoice 2041. Total due: 20.00 EUR. Thank you for shopping with us.';
    }
  };
  const { candidates, stats } = await importEmailFiles([file(mbox([GENERIC_PDF_EML]), 'x.mbox')], deps, options());
  assert.deepEqual(candidates, []);
  assert.equal(calls, 1);
  assert.equal(stats.skippedNotFlight, 1);
});

test('a Google Takeout .zip is read: its .mbox inside is scanned, other files are left alone', async () => {
  const zip = makeZip([
    { name: 'Takeout/archive_browser.html', data: Buffer.from(`<p>${AIR_ASTANA_HTML}</p>`) },
    { name: 'Takeout/Mail/All mail Including Spam and Trash.mbox', data: Buffer.from(mbox([NEWSLETTER_EML, AIR_ASTANA_EML])) }
  ]);
  const { candidates, stats } = await importEmailFiles([file(zip, 'takeout-001.zip')], noPdf, options());
  assert.deepEqual(candidates.map(summary), ['KC 858 SCO-ALA 2026-01-01']);
  assert.equal(stats.files, 1);
  assert.equal(stats.messages, 2);
  assert.equal(stats.skippedNotFlight, 1);
  assert.deepEqual(stats.archives, []);
  assert.deepEqual(stats.emptyArchives, []);
});

test('a .tgz export and saved emails inside a .zip are read too', async () => {
  const tgz = gzipSync(makeTar([{ name: 'Takeout/Mail/Trips.mbox', data: Buffer.from(mbox([AIR_ASTANA_EML])) }]));
  const zip = makeZip([{ name: 'saved/boarding.eml', data: Buffer.from(AIR_ASTANA_EML) }]);
  for (const f of [file(tgz, 'takeout-001.tgz'), file(zip, 'emails.zip')]) {
    const { candidates, stats } = await importEmailFiles([f], noPdf, options());
    assert.deepEqual(candidates.map(summary), ['KC 858 SCO-ALA 2026-01-01'], f.name);
    assert.equal(stats.messages, 1, f.name);
  }
});

test('a damaged .zip is named in the stats; nothing is read from it', async () => {
  const { candidates, stats } = await importEmailFiles([file('PK\u0003\u0004junk', 'Takeout.zip')], noPdf, options());
  assert.equal(candidates.length, 0);
  assert.deepEqual(stats.archives, ['Takeout.zip']);
  assert.equal(stats.messages, 0);
});

test('a .zip with no emails or PDFs inside is named as empty', async () => {
  const zip = makeZip([{ name: 'Takeout/Drive/notes.docx', data: Buffer.from('x') }]);
  const { stats } = await importEmailFiles([file(zip, 'drive.zip')], noPdf, options());
  assert.deepEqual(stats.emptyArchives, ['drive.zip']);
  assert.equal(stats.messages, 0);
});

test('summary: flights from an .mbox are reported even when a .zip next to it could not be read', async () => {
  const opts = options();
  const { candidates, stats } = await importEmailFiles(
    [file('PK\u0003\u0004junk', 'Takeout.zip'), file(mbox([AIR_ASTANA_EML]), 'All mail.mbox')],
    noPdf,
    opts
  );
  const text = fileImportSummary(stats, candidates.length);
  assert.match(text, /^Read 1 email from 2 files: 1 flight found/);
  assert.match(text, /Takeout\.zip couldn’t be opened/);
});

test('summary: an archive with nothing to read says so after the counts', () => {
  const text = fileImportSummary({ files: 1, messages: 0, skippedNotFlight: 0, oversized: 0, failed: 0, archives: [], emptyArchives: ['drive.zip'] }, 0);
  assert.equal(text, 'Read 0 emails from 1 file: 0 flights found · drive.zip has no .mbox, .eml or PDF files inside');
});

test('progress for an archive stays within 0–100% and ends at 100%', async () => {
  const zip = makeZip([{ name: 'Takeout/Mail/All mail.mbox', data: Buffer.from(mbox([NEWSLETTER_EML, AIR_ASTANA_EML, NEWSLETTER_EML])) }]);
  const opts = options();
  await importEmailFiles([file(zip, 'takeout.zip')], noPdf, opts);
  assert.ok(opts.progress.every(([, pct]) => pct >= 0 && pct <= 100));
  assert.equal(opts.progress[opts.progress.length - 1][1], 100);
});

test('.txt files are read as before (one text body)', async () => {
  const txt = `Air Astana Booking Reference: ${AIR_ASTANA_PNR}\nFROM: AKTAU/SCO TO: ALMATY INTL/ALA\n01 Jan 2026 KC858`;
  const { candidates } = await importEmailFiles([file(txt, 'notes.txt')], noPdf, options());
  assert.deepEqual(candidates.map(summary), ['KC 858 SCO-ALA 2026-01-01']);
});

test('a PDF that cannot be read does not stop the import', async () => {
  const deps = {
    extractPdfText: async () => {
      throw new Error('password protected');
    }
  };
  const { candidates, stats } = await importEmailFiles([file(mbox([PDF_EML, AIR_ASTANA_EML]), 'x.mbox')], deps, options());
  assert.deepEqual(candidates.map(summary), ['KC 858 SCO-ALA 2026-01-01']);
  assert.equal(stats.messages, 2);
});

test('progress is reported and ends at 100%', async () => {
  const opts = options();
  await importEmailFiles([file(mbox([NEWSLETTER_EML, AIR_ASTANA_EML]), 'Flights.mbox')], noPdf, opts);
  assert.ok(opts.progress.length >= 1);
  const [text, pct] = opts.progress[opts.progress.length - 1];
  assert.equal(pct, 100);
  assert.match(text, /Flights\.mbox: 2 emails · 1 flight found/);
});

test('a saved text file without a Subject line stays fast on long blank runs', async () => {
  const crafted = 'x' + '\n'.repeat(100000) + 'y';
  const t = performance.now();
  await importEmailFiles([file(crafted, 'saved.txt')], noPdf, options());
  assert.ok(performance.now() - t < 1500);
});
