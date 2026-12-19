# Phase 1: AeroLog works fully without Gmail access — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Anyone can get their flights into AeroLog without granting Gmail access, by importing `.eml` files and Google Takeout `.mbox` exports with the same parser quality as the Gmail scan; and Gmail scans stop failing under Google's per-user quota.

**Architecture:** A pure MIME reader turns one raw email into the same `EmailMessageInput` the Gmail scan already feeds to `extractFlightLegs`. A streaming mbox splitter feeds messages one at a time from `File.stream()`, so multi-GB exports never sit in memory. A small orchestrator (`fileImport.ts`, I/O injected like `gmailScanCore.ts`) routes each chosen file by type and returns finalized candidates. `main.ts` only wires the file input, the progress bar and the "import instead" fallbacks. Separately, an adaptive rate limiter paces Gmail requests once Google first signals a rate limit.

**Tech Stack:** TypeScript (strict), Vite, Node `node:test` + `tsx` for tests, Web Streams (`File.stream()`, `ReadableStream`), `TextDecoder`, pdf.js (existing `extractTextFromPdfBytes`).

**Spec:** `docs/zero-cost-public-launch.md`, section 4 "Phase 1" (items 1–5) and sections 2.2 and 2.7.

## Global Constraints

- Everything runs in the browser; no file content leaves the device (no new network hosts, Content Security Policy in `index.html` unchanged).
- New test files must be added to the explicit file list in `package.json` → `scripts.test`, or CI (`npm test` in `.github/workflows/deploy.yml`) will not run them.
- `npm test`, `npm run lint` (`tsc --noEmit`) and `npm run build` must pass before every commit to `main`.
- Work and push on `main` only (the user's standing rule); pushing to `main` deploys the site.
- Gmail quota values (Google's Gmail API quota page): 6,000 quota units per minute per user per project; `messages.list` 5 units; `messages.get` 60 units with `format=full`; `messages.attachments.get` 20 units; `getProfile` 1 unit.
- Takeout facts for user-facing copy (Google's Takeout help): exports arrive by email link, usually the same day, can take up to a few days, expire after about 7 days, and Google recommends a computer. Don't claim more than that.
- Copy style: plain words, no jargon ("Gmail export", not "MBOX archive"; the file extension may appear in parentheses).

## Review Focus

1. **A multi-GB "All mail" export** (someone exports everything): the import must stream with visible progress, keep the page responsive, skip single messages over 40 MB, and never load the whole file. Pinned in Task 2 (chunked stream, oversized message) and Task 3 (progress, yields).
2. **Picking the downloaded `.zip` (or `.tgz`) instead of the `.mbox` inside it**: say plainly "open the .zip and choose the .mbox file inside", don't silently find 0 flights. Pinned in Task 3.
3. **Non-UTF-8 and 8-bit emails** (ISO-8859-1, windows-1252, RFC 2047 encoded subjects): decode with the declared charset; never throw. Pinned in Task 1.
4. **Chunk boundaries and CRLF**: a `From ` separator or a `\r\n` split across two stream chunks must not merge or split messages; `>From ` escaped body lines are unescaped. Pinned in Task 2.
5. **Malformed MIME** (missing closing boundary, unknown transfer encoding, broken base64, no headers at all): return whatever parts are readable; a bad message counts as `failed`, never aborts the import. Pinned in Task 1 and Task 3.

---

## File Structure

| File | Responsibility |
| --- | --- |
| Create `src/parsers/mimeMessage.ts` | Pure: raw email (binary string) → headers + decoded text/HTML parts + PDF attachment bytes |
| Create `src/parsers/mimeMessage.test.ts` | Tests for the above |
| Create `src/parsers/mboxReader.ts` | Pure: `ReadableStream<Uint8Array>` → async sequence of raw messages |
| Create `src/parsers/mboxReader.test.ts` | Tests for the above |
| Create `src/services/fileImport.ts` | Orchestrates chosen files → `ScannedCandidate[]` + stats (I/O injected) |
| Create `src/services/fileImport.test.ts` | Tests for the above, using the Air Astana fixture |
| Create `src/services/gmailRateLimit.ts` | Pure: Gmail quota cost per URL + adaptive token-bucket limiter |
| Create `src/services/gmailRateLimit.test.ts` | Tests for the above, with a fake clock |
| Modify `src/utils/flightMath.ts` | Add `matchesFlightSearchLocally` (local twin of `buildGmailFlightQuery`) |
| Modify `src/utils/flightMath.test.ts` | Tests for it |
| Modify `src/services/gmailSync.ts` | Wire the limiter; longer back-off on rate limits |
| Modify `src/services/gmailScanCore.ts` | Fix the outdated quota comment next to `CONCURRENCY` |
| Modify `src/main.ts` | File-input handler uses `importEmailFiles`; "import instead" fallbacks |
| Modify `index.html` | Import card copy + Takeout steps; link in the Gmail permission step; `accept` list |
| Modify `privacy.html` | Mention `.mbox` Gmail exports among uploaded files; bump "Last updated" |
| Modify `package.json` | Add the four new test files to `scripts.test` |

---

### Task 1: MIME message reader

**Files:**
- Create: `src/parsers/mimeMessage.ts`
- Create: `src/parsers/mimeMessage.test.ts`
- Modify: `package.json` (add `src/parsers/mimeMessage.test.ts` to `scripts.test`)

**Interfaces:**
- Consumes: `decodeBytes(bytes, charset)` and `base64UrlToBytes(str)` from `src/services/gmailMessage.ts` (`base64UrlToBytes` already accepts standard base64 because it maps `+`/`/` and strips whitespace).
- Produces:
  ```ts
  export interface MimeAttachment { filename: string; mimeType: string; bytes: Uint8Array }
  export interface ParsedMimeMessage {
    subject: string; from: string; date: string;
    htmlParts: string[]; textParts: string[];
    pdfAttachments: MimeAttachment[];
    attachmentNames: string[];          // every attachment's filename, for the local search filter
  }
  export function bytesToBinaryString(bytes: Uint8Array): string;   // one char per byte (code 0–255)
  export function binaryStringToBytes(s: string): Uint8Array;
  export function decodeEncodedWords(value: string): string;        // RFC 2047, B and Q
  export function parseMimeMessage(raw: string): ParsedMimeMessage; // raw = binary string
  ```

**Rules the implementation must follow:**
- Input is a *binary string* (each char = one byte), so 8-bit bodies can be decoded with their declared charset. Never use `TextDecoder('latin1')` for this: WHATWG maps it to windows-1252, which is not byte-preserving. Convert with `String.fromCharCode` over subarrays of at most 32,768 bytes.
- Line endings: accept `\r\n` and `\n`. Header block ends at the first empty line. Unfold header continuation lines (lines starting with space/tab). Ignore a leading mbox/envelope line that starts with `From ` (some `.eml` exports have one).
- If the first non-empty line isn't a `Name: value` header, treat the whole input as one body: HTML if `looksLikeHtml` (from `src/parsers/htmlText.ts`), else text. Subject comes from a `Subject:` line anywhere, as `parseEmailText` does today.
- Content-Transfer-Encoding: `base64` → `base64UrlToBytes`; `quoted-printable` → soft line breaks (`=\r?\n`) removed, `=XX` to bytes; `7bit`/`8bit`/`binary`/unknown → bytes as-is. Text is then `decodeBytes(bytes, charset)` with the `charset` parameter of Content-Type (default `utf-8`).
- `multipart/*`: split on the `boundary` parameter. Tolerate a missing closing `--boundary--` and a preamble or epilogue. Recurse into every part. `message/rfc822` parts (forwarded emails): parse recursively and add their parts to the parent's lists. Keep the outer subject/from/date.
- Part routing mirrors `collectGmailMessageParts`: PDF (`application/pdf` or filename `.pdf`) → `pdfAttachments`; `text/html` or `.htm(l)` → `htmlParts`; `text/plain`, `text/calendar`, `application/ics` or filenames `.txt/.ics/.vcs/.eml` → `textParts`; everything else ignored. Skip empty decoded text.
- Filenames: `Content-Disposition` `filename`, RFC 2231 `filename*=charset''percent-encoded`, else Content-Type `name`; run through `decodeEncodedWords`.
- `decodeEncodedWords`: `=?charset?B|Q?text?=`. In Q, `_` means space. Whitespace between two adjacent encoded words is dropped. An unknown charset falls back to utf-8 (as `decodeBytes` does).
- Never throws. A broken part is skipped and the rest still returned.

- [ ] **Step 1: Write the failing tests** in `src/parsers/mimeMessage.test.ts` (`node:test`, `assert/strict`). Build raw messages with template strings joined by `\r\n` unless a test says otherwise.
  - `decodeEncodedWords` decodes `=?UTF-8?B?WW91ciBib2FyZGluZyBwYXNzIOKciA==?=` → `'Your boarding pass ✈'`, `=?ISO-8859-1?Q?Caf=E9_ticket?=` → `'Café ticket'`, and two adjacent words `=?UTF-8?Q?Air?= =?UTF-8?Q?_Astana?=` → `'Air Astana'`.
  - A folded, encoded `Subject:` header across two lines → one decoded subject; `from` and `date` are read.
  - A `multipart/alternative` with a quoted-printable `text/plain` (`Booking reference: =\r\nQX4TRB` and `caf=C3=A9`) and a base64 `text/html` → `textParts[0]` contains `'Booking reference: QX4TRB'` and `'café'`; `htmlParts[0]` equals the original HTML.
  - An 8-bit `text/plain; charset=iso-8859-1` body built from bytes `[0x43,0x61,0x66,0xE9]` (via `bytesToBinaryString`) → `textParts[0] === 'Café'`.
  - A `multipart/mixed` with a base64 PDF part named via `filename*=UTF-8''ticket%20%E2%9C%88.pdf` → `pdfAttachments[0].filename === 'ticket ✈.pdf'` and `bytes` equal the original bytes; `attachmentNames` includes it.
  - A `message/rfc822` attachment holding an HTML email → its HTML appears in the outer `htmlParts`; the outer `subject` is kept.
  - A multipart with no closing boundary and an unknown `Content-Transfer-Encoding: x-weird` part → readable parts returned, no throw.
  - Input with `\n` line endings and a leading `From 123@xxx Wed Dec 31 06:22:53 2025` line → headers parsed normally.
  - Input with no headers (`'<html><body>KC 858</body></html>'`) → `htmlParts.length === 1`, `subject === ''`.
  - Broken base64 in a text part (`'@@@'`) → no throw, the other parts still returned.
  - `binaryStringToBytes(bytesToBinaryString(b))` round-trips a 100,000-byte array of all byte values.

- [ ] **Step 2: Add the test file to `package.json` `scripts.test` and run it to verify it fails**

  Run: `npx --yes tsx --test src/parsers/mimeMessage.test.ts`
  Expected: FAIL (module `./mimeMessage` not found).

- [ ] **Step 3: Implement `src/parsers/mimeMessage.ts`** with the interface and rules above.

- [ ] **Step 4: Run the tests and the type check**

  Run: `npx --yes tsx --test src/parsers/mimeMessage.test.ts && npm run lint`
  Expected: all tests pass; `tsc` reports no errors.

- [ ] **Step 5: Commit**

  ```bash
  git add src/parsers/mimeMessage.ts src/parsers/mimeMessage.test.ts package.json
  git commit -m "feat(import): read raw .eml emails (MIME, encodings, charsets, attachments)"
  ```

---

### Task 2: Streaming mbox reader

**Files:**
- Create: `src/parsers/mboxReader.ts`
- Create: `src/parsers/mboxReader.test.ts`
- Modify: `package.json` (add `src/parsers/mboxReader.test.ts`)

**Interfaces:**
- Consumes: `bytesToBinaryString` from Task 1.
- Produces:
  ```ts
  export interface MboxMessage { raw: string; bytesRead: number }  // raw = binary string without the "From " separator line; bytesRead = bytes consumed from the stream so far (for progress)
  export interface MboxReadStats { oversized: number }
  export const MBOX_MAX_MESSAGE_BYTES = 40 * 1024 * 1024;
  export function readMboxMessages(
    stream: ReadableStream<Uint8Array>,
    opts?: { maxMessageBytes?: number; stats?: MboxReadStats }
  ): AsyncGenerator<MboxMessage>;
  ```

**Rules:**
- A message starts at a line beginning with `From ` (at file start or right after a newline). Everything before the first such line is ignored.
- Lines matching `/^>+From /` lose one leading `>` (mboxrd unescaping).
- Keep only the trailing partial line between chunks, so separators and `\r\n` split across chunks are handled. Strip the `\r` of a `\r\n` only when testing for the separator; message text keeps its original line endings.
- A message over `maxMessageBytes` is dropped (counted in `stats.oversized`) and its lines are not kept in memory while skipping.
- Release the reader lock on completion or early `return()` from the consumer.

- [ ] **Step 1: Write the failing tests** in `src/parsers/mboxReader.test.ts`. Helper `streamOf(text: string, chunkSize: number)` builds a `ReadableStream<Uint8Array>` from `Buffer.from(text, 'latin1')`, enqueuing chunks of `chunkSize` bytes.
  - Three messages separated by `From …` lines → three `raw` strings, each starting with its own `Subject:` header, for every `chunkSize` in `[1, 2, 3, 7, 64, 100000]`.
  - The same with `\r\n` line endings → three messages; `raw` keeps `\r\n`.
  - A body line `>From the gate` becomes `From the gate`, and `>>From x` becomes `>From x`; a body line `Fromage` does not start a new message.
  - Text before the first `From ` line is ignored.
  - With `maxMessageBytes: 50`, a 200-byte message is skipped, `stats.oversized === 1`, and the neighbours are still returned.
  - `bytesRead` of the last message equals the total byte length.
  - Breaking out of `for await` after the first message resolves without error (lock released: `stream.locked === false` afterwards).

- [ ] **Step 2: Add to `package.json` and run to verify it fails**

  Run: `npx --yes tsx --test src/parsers/mboxReader.test.ts`
  Expected: FAIL (module not found).

- [ ] **Step 3: Implement `readMboxMessages` in `src/parsers/mboxReader.ts`.**

- [ ] **Step 4: Run the tests and the type check**

  Run: `npx --yes tsx --test src/parsers/mboxReader.test.ts && npm run lint`
  Expected: PASS, no type errors.

- [ ] **Step 5: Commit**

  ```bash
  git add src/parsers/mboxReader.ts src/parsers/mboxReader.test.ts package.json
  git commit -m "feat(import): stream Gmail export (.mbox) files message by message"
  ```

---

### Task 3: File import orchestrator and local search filter

**Files:**
- Modify: `src/utils/flightMath.ts`, `src/utils/flightMath.test.ts`
- Create: `src/services/fileImport.ts`
- Create: `src/services/fileImport.test.ts`
- Modify: `package.json` (add `src/services/fileImport.test.ts`)

**Interfaces:**
- Consumes: `parseMimeMessage` (Task 1); `readMboxMessages`, `MboxReadStats` (Task 2); `extractFlightLegs`, `mergeExtractedLegs`, `finalizeCandidates`, `type ExtractedLeg` from `src/parsers/emailParser.ts`; `looksLikeHtml` from `src/parsers/htmlText.ts`; `CORE_FLIGHT_SEARCH_TERMS` in `src/utils/flightMath.ts`.
- Produces:
  ```ts
  // src/utils/flightMath.ts
  /** Local twin of buildGmailFlightQuery: same three groups, case-insensitive substring match. */
  export function matchesFlightSearchLocally(text: string, keywords: ScanKeywords): boolean;

  // src/services/fileImport.ts
  export interface FileImportDeps { extractPdfText(bytes: Uint8Array): Promise<string> }
  export interface FileImportOptions {
    keywords: ScanKeywords;
    scanPdfs: boolean;
    existingFlights: FlightRecord[];
    airports: Record<string, Airport>;
    airlines: Record<string, Airline>;
    todayIso: string;
    passengerFilter?: PassengerFilterConfig;
    onProgress: (text: string, pct: number) => void;
    /** Lets the page repaint; default yields to the event loop with setTimeout(0). */
    yieldToUi?: () => Promise<void>;
  }
  export interface FileImportStats {
    files: number; messages: number; skippedNotFlight: number;
    oversized: number; failed: number; archives: string[]; // names of .zip/.tgz/.tar/.gz files refused
  }
  export async function importEmailFiles(
    files: File[], deps: FileImportDeps, opts: FileImportOptions
  ): Promise<{ candidates: ScannedCandidate[]; stats: FileImportStats }>;
  ```

**Rules:**
- `matchesFlightSearchLocally` returns true if the lower-cased text contains any of `CORE_FLIGHT_SEARCH_TERMS` + `keywords.tickets`; or (`flight`/`flights` and any of `booking, confirmation, confirmed, reservation, ticket, itinerary, check-in`); or (any of `keywords.airlines` and any of `flight, booking, ticket, itinerary, reservation, pnr`). These are the same groups as `buildGmailFlightQuery`.
- Routing by file name (case-insensitive):
  - `.pdf` → `extractPdfText(bytes)` → legs from `{ pdfTexts: [text] }`.
  - `.eml` → `parseMimeMessage(bytesToBinaryString(bytes))` → legs, **no** search filter (the user chose this email).
  - `.mbox` → `readMboxMessages(file.stream())`; each message → `parseMimeMessage`. Then apply the search filter to `subject + from + text and HTML parts + attachmentNames`. A non-match counts `skippedNotFlight`; its PDFs are not parsed.
  - `.zip`, `.tgz`, `.tar`, `.gz` → record in `stats.archives`, nothing read.
  - Anything else (`.txt`, `.html`, `.msg`) → today's behaviour: `subject` from a `Subject:` line, whole text as one HTML part if `looksLikeHtml` else one text part.
- A parsed message becomes `extractFlightLegs({ subject, from, htmlParts, textParts, pdfTexts, sentAt: date || undefined }, { airports, airlines, todayIso, sourceLabel: file.name })`. PDFs are only parsed when `scanPdfs`. A PDF that throws is skipped and the body still counts, as in `extractLegsFromGmailMessage`.
- Per file: `finalizeCandidates(mergeExtractedLegs(legs), { sourceLabel: file.name, existingFlights, airports, airlines, todayIso, passengerFilter })`. Candidates of all files are concatenated (today's handler also reports per file).
- A message that throws counts `failed` and the import continues.
- Progress: call `onProgress` at most every 250 ms and once at the end. Text: `Reading <file name>: <n> emails · <k> flights found` with counts formatted by `toLocaleString('en-IN')` as the Gmail scan does. pct = bytes read ÷ file size, spread over the files in order (0–100).
- Call `yieldToUi()` whenever 50 ms have passed since the last yield.

- [ ] **Step 1: Write the failing tests for `matchesFlightSearchLocally`** in `src/utils/flightMath.test.ts`:
  - `'Your Boarding Pass Confirmation'` → true; `'Monthly newsletter: 20% off shoes'` → false; `'Your flight booking is confirmed'` → true; `'Vistara trip PNR ABC123'` with `airlines: ['Vistara']` → true; `'Vistara lounge offers'` with `airlines: ['Vistara']` → false; a user ticket term `'ticket number'` matches `'Your TICKET NUMBER is 123'`.

- [ ] **Step 2: Run to verify it fails, implement it in `src/utils/flightMath.ts`, run to verify it passes**

  Run: `npx --yes tsx --test src/utils/flightMath.test.ts`
  Expected: FAIL (not exported) before; PASS after.

- [ ] **Step 3: Write the failing tests for `importEmailFiles`** in `src/services/fileImport.test.ts`. Use `new File([bytes], name)` (global in Node 20+), the fixtures `AIR_ASTANA_HTML`, `AIR_ASTANA_SUBJECT`, `AIR_ASTANA_PDF_TEXT`, `AIR_ASTANA_PNR`, `CURATED_AIRPORTS`, `CURATED_AIRLINES`, `todayIso: '2026-11-30'`, keywords `{ tickets: [], airlines: [] }`, `scanPdfs: true`, `yieldToUi: async () => {}`, and `summary = c => \`${c.flightNo} ${c.from}-${c.to} ${c.date}\``.
  - `.eml`: multipart/alternative with the Air Astana HTML as base64 `text/html`, `Subject: AIR_ASTANA_SUBJECT`, `From: noreply@info.airastana.com`, `Date: Wed, 31 Dec 2025 06:22:53 +0000` → `candidates.map(summary)` deep-equals `['KC 858 SCO-ALA 2026-01-01']`, `stats.messages === 1`.
  - `.eml` with body `Booking Reference: <AIR_ASTANA_PNR>` and a base64 PDF attachment; the fake `extractPdfText` returns `AIR_ASTANA_PDF_TEXT` and records the bytes it got → same single summary, and the recorded bytes equal the attachment bytes.
  - `.mbox` of 3 messages (a newsletter, the Air Astana email, a second copy of the Air Astana email) → one candidate (merged), `stats.messages === 3`, `stats.skippedNotFlight === 1`.
  - `.mbox` with `scanPdfs: false` → `extractPdfText` never called.
  - `Takeout.zip` → `candidates.length === 0`, `stats.archives` deep-equals `['Takeout.zip']`.
  - `.txt` containing `Air Astana Booking Reference: QX4TRB\nFROM: AKTAU/SCO TO: ALMATY INTL/ALA\n01 Jan 2026 KC858` → `['KC 858 SCO-ALA 2026-01-01']` (unchanged behaviour).
  - An `.mbox` whose second message makes `extractPdfText` throw → still finds the flight in the other message, no rejection.
  - `onProgress` is called, and its last call has pct `100`.

- [ ] **Step 4: Add to `package.json` and run to verify it fails**

  Run: `npx --yes tsx --test src/services/fileImport.test.ts`
  Expected: FAIL (module not found).

- [ ] **Step 5: Implement `src/services/fileImport.ts`.**

- [ ] **Step 6: Run the whole suite and the type check**

  Run: `npm test && npm run lint`
  Expected: all tests pass; no type errors.

- [ ] **Step 7: Commit**

  ```bash
  git add src/utils/flightMath.ts src/utils/flightMath.test.ts src/services/fileImport.ts src/services/fileImport.test.ts package.json
  git commit -m "feat(import): find flights in .eml and Gmail export files like the Gmail scan does"
  ```

---

### Task 4: Wire the import into the app, Takeout guide, "import instead" fallbacks

**Files:**
- Modify: `src/main.ts` (the `emlFileInput` change handler around line 2895; `startGmailAllow`, `afterGmailGranted`, `scanGmail` error paths; listeners setup near line 2771)
- Modify: `index.html` (the import card, about lines 505–535; the Gmail permission step `#authStepGmail`, about lines 815–838)
- Modify: `privacy.html` (line 82 and the "Last updated" date on line 27)

**Interfaces:**
- Consumes: `importEmailFiles`, `FileImportStats` (Task 3); `extractTextFromPdfBytes` (`src/parsers/pdfParser.ts`); existing `setScanProgress`, `prepareScanCandidates`, `renderScanResults`, `showToast`, `goToTab`, `waitForCatalogs`, `skipGmail`, `state`.
- Produces (in `src/main.ts`, module-private):
  ```ts
  function openFileImport(note?: string): void; // goes to the scanner tab, shows #manualFallbackBody, scrolls the import card into view, toasts `note` if given
  ```

**Behaviour:**
- File input handler: guard with the existing `scanInProgress` flag (a running Gmail scan or import blocks a second one with a toast). `await waitForCatalogs()`, then call `importEmailFiles(files, { extractPdfText: extractTextFromPdfBytes }, { keywords: state.scanKeywords, scanPdfs: <#scanPdfToggle checked, default true>, existingFlights: state.flights, airports: AIRPORTS, airlines: AIRLINES, todayIso: state.todayIso, passengerFilter: state.passengerFilter, onProgress: (t, p) => setScanProgress(true, t, p) })`. Then `state.scannedCandidates = prepareScanCandidates(candidates)`, `renderScanResults()`, hide progress, and toast:
  - `stats.archives.length` → `"<name> is a compressed download. Open it and choose the .mbox file inside."`
  - otherwise → `"Read <messages> emails from <files> file(s): <n> flight(s) found"`, adding `" · <failed> could not be read"` when `failed > 0`.
  - Reset `input.value`.
- `index.html` import card:
  - Title `Import emails without connecting Gmail`; subtitle `Gmail exports (.mbox), saved emails (.eml) and PDF tickets, read on this device`.
  - Add `.mbox` first in the drop-zone text.
  - Add a collapsible `<details>` titled `How to export your flight emails from Gmail` with 4 steps:
    1. On a computer, open Gmail and search with **Copy Gmail Query** (the existing button).
    2. Select all results ("Select all conversations that match this search"), then **Label as** → create a label such as `AeroLog flights`.
    3. Go to takeout.google.com, choose only **Mail**, pick just that label in Mail's options, then create the export.
    4. Google emails you a download link, usually the same day. Download it, open the `.zip`, and choose the `.mbox` file inside here.
  - Plus one line: `Google keeps the download for about 7 days. Your emails are read on this device and never uploaded.`
  - Keep existing classes and styling patterns; `accept` becomes `.mbox,.eml,.pdf,.txt,.html,.msg`.
- Gmail permission step (`#authStepGmail`): under **Not now**, add a text button `id="importInsteadBtn"` with the label `Import a Gmail export instead`. On click: `skipGmail()` then `openFileImport()`.
- Error paths: in `startGmailAllow`'s catch (non-`popup_closed`), in `afterGmailGranted` when the scope wasn't granted, and in `scanGmail`'s catch (non-`popup_closed`), keep today's message and add the hint `You can also import a Gmail export instead.`. In the gate note, use a button that calls `openFileImport()`; elsewhere `openFileImport(<message>)` replaces the plain toast.
- `privacy.html` line 82 becomes `Email (<code>.eml</code>), Gmail export (<code>.mbox</code>) and PDF files you choose to upload for scanning. They are read on your device and are not stored; the flights found in them are.` Update "Last updated" to the commit date.

- [ ] **Step 1: Implement the handler, `openFileImport`, the markup and the copy as above.**

- [ ] **Step 2: Type check, test and build**

  Run: `npm run lint && npm test && npm run build`
  Expected: no type errors, all tests pass, build writes `dist/`.

- [ ] **Step 3: Check it in a real browser** (Playwright with the preinstalled Chromium against `npx vite preview --port 4173` after the build):
  - Click **Use without an account**, open Scan, expand the import card, and choose a generated `.mbox` (three messages, Air Astana among them; reuse the Task 3 fixture builder written to the scratchpad). Expect one detected flight `KC 858` from SCO to ALA, and the toast `Read 3 emails from 1 file: 1 flight found`.
  - Choose a file named `Takeout.zip`. Expect the "Open it and choose the .mbox file inside" toast.
  - Take a 1× screenshot of the import card with the steps open and look at it.

- [ ] **Step 4: Commit**

  ```bash
  git add src/main.ts index.html privacy.html
  git commit -m "feat(import): import Gmail exports from the Scan tab, with steps and an import-instead option"
  ```

---

### Task 5: Pace Gmail scans to the per-user quota

**Files:**
- Create: `src/services/gmailRateLimit.ts`
- Create: `src/services/gmailRateLimit.test.ts`
- Modify: `src/services/gmailSync.ts` (`fetchWithBackoff`, `executeLiveGmailScan`)
- Modify: `src/services/gmailScanCore.ts` (comment on `CONCURRENCY`, line 14)
- Modify: `package.json` (add `src/services/gmailRateLimit.test.ts`)

**Interfaces:**
- Produces:
  ```ts
  export const GMAIL_PACED_UNITS_PER_MINUTE = 5400; // 90% of Google's 6,000 per user per minute
  export const GMAIL_BURST_UNITS = 540;
  export function gmailQuotaCost(url: string): number;
  // '/profile' 1; '/messages?' (list) 5; '/attachments/' 20; '/messages/{id}' 60 (format=full); anything else 5
  export interface GmailRateLimiter { take(units: number): Promise<void>; slowDown(): void; readonly paced: boolean }
  export function createGmailRateLimiter(opts?: {
    unitsPerMinute?: number; burstUnits?: number;
    now?: () => number; sleep?: (ms: number) => Promise<void>;
  }): GmailRateLimiter;
  ```
- Changes: `fetchWithBackoff(url, options, maxRetries = 4, onRateLimited?: () => void)`. On a 429 or a 403 rate-limit reason it calls `onRateLimited()`. When there is no `Retry-After`, it waits `2000 * 2 ** attempt` ms for rate limits and keeps `600 * 2 ** attempt` for 5xx and network errors.

**Rules:**
- The limiter starts *unpaced*: `take` resolves at once. Projects with older, higher quotas stay fast.
- `slowDown()` switches to paced mode for the rest of the scan, starting with an empty bucket at that moment.
- In paced mode, use a token bucket with capacity `burstUnits` that refills at `unitsPerMinute / 60000` units per ms. `take(u)` subtracts `u` immediately, even into negative debt, and sleeps `max(0, -tokens / rate)`, so concurrent callers queue in call order.
- `executeLiveGmailScan` creates one limiter per scan. Its `fetchJson` does `await limiter.take(gmailQuotaCost(url))` and then `fetchWithBackoff(url, { headers }, 4, () => limiter.slowDown())`.

- [ ] **Step 1: Write the failing tests** in `src/services/gmailRateLimit.test.ts`, with a fake clock (`let t = 0; now = () => t; sleep = async ms => { slept.push(ms); t += ms; }`):
  - `gmailQuotaCost`: `…/users/me/profile` → 1; `…/messages?maxResults=500&q=x` → 5; `…/messages/abc?format=full` → 60; `…/messages/abc/attachments/def` → 20.
  - Unpaced: 100 × `take(60)` → `slept` is empty and `paced === false`.
  - After `slowDown()` with `unitsPerMinute: 6000, burstUnits: 600`: 10 sequential `take(60)` → the sum of `slept` is 6000 (±1) and `paced === true`.
  - Concurrent: after `slowDown()`, with a frozen clock (sleep records but doesn't advance), `Promise.all` of 3 × `take(60)` → `slept` deep-equals `[600, 1200, 1800]`.
  - In paced mode, never more than `unitsPerMinute + burstUnits` units are granted in any 60,000 ms window: simulate 300 sequential `take(60)` calls and check the sliding windows.

- [ ] **Step 2: Add to `package.json` and run to verify it fails**

  Run: `npx --yes tsx --test src/services/gmailRateLimit.test.ts`
  Expected: FAIL (module not found).

- [ ] **Step 3: Implement `src/services/gmailRateLimit.ts`.** Wire it into `src/services/gmailSync.ts` as above. Replace the `CONCURRENCY` comment in `gmailScanCore.ts` with: `Parallel message downloads. Google allows 6,000 quota units per user per minute (a full message read costs 60), so gmailSync paces requests once Gmail reports a rate limit.`

- [ ] **Step 4: Run the whole suite, the type check and the build**

  Run: `npm test && npm run lint && npm run build`
  Expected: all pass. The existing `gmailScanCore.test.ts` scans are untouched: they inject their own `fetchJson`.

- [ ] **Step 5: Commit**

  ```bash
  git add src/services/gmailRateLimit.ts src/services/gmailRateLimit.test.ts src/services/gmailSync.ts src/services/gmailScanCore.ts package.json
  git commit -m "fix(scan): pace Gmail requests to Google's per-user quota after the first rate limit"
  ```

---

### Task 6: Docs, push and check the live site

**Files:**
- Modify: `readme.md` (section "4. Automatic Gmail, PDF & Cloud Drive Sync": one paragraph on importing Gmail exports without Gmail access)
- Modify: `docs/zero-cost-public-launch.md` (Phase 1: mark items 1–5 done, with the commit date)

- [ ] **Step 1: Update both docs.**
- [ ] **Step 2: Final check:** `npm test && npm run lint && npm run build`. Expected: all pass.
- [ ] **Step 3: Commit and push**

  ```bash
  git add readme.md docs/zero-cost-public-launch.md
  git commit -m "docs: Phase 1 done: import without Gmail access, paced scans"
  git push origin main
  ```

- [ ] **Step 4: Confirm the deploy:**

  Run: `gh api "repos/rounakzeon/aerolog/actions/runs?head_sha=$(git rev-parse HEAD)&per_page=5" --jq '.workflow_runs[] | [.name,.status,.conclusion] | @tsv'`
  Expected: `Deploy AeroLog to GitHub Pages  completed  success`.

  Then fetch `https://rounakzeon.github.io/aerolog/` and check that the served page contains `Import emails without connecting Gmail`.
