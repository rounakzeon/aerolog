# Phase 2: Ready for Google's Gmail verification — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Everything Phase 2 of the zero-cost launch strategy asks of the code and docs: a real home page for `rounakzeon.github.io/`, a script policy without `'unsafe-inline'`, flights, scan results and sign-in tokens encrypted on the device, free security scans with their findings handled, and the verification submission text ready to paste.

**Architecture:** The root home page is one static HTML file kept in `docs/root-site/` and copied once into the owner's `rounakzeon.github.io` repository; its screenshots are served by this app under `/aerolog/home/`, so they update with every deploy. A small device vault (`src/storage/vault.ts`) holds one non-extractable AES-GCM key in AeroLog's own IndexedDB `kv` store and seals values; the storage layer, the Gmail scan cache and the tab's token store use it, migrating older plaintext data on first load. Where the browser cannot keep a key (no IndexedDB or no Web Crypto), AeroLog keeps working as before, unencrypted.

**Tech Stack:** TypeScript, Vite 8, Web Crypto (`crypto.subtle`, AES-GCM 256), IndexedDB, `node:test` via `npx tsx --test`, Playwright (preinstalled Chromium) for screenshots and browser checks, OWASP ZAP, njsscan and `npm audit` for the scans.

**Spec:** `docs/zero-cost-public-launch.md`, section 4, "Phase 2" (items 1–3), with sections 2.4 and 2.5 for the rules behind them.

## Global Constraints

- Work and push on `main` only (the owner's standing rule). A push to `main` deploys the site.
- Zero cost: no paid service, no new runtime dependency. Scanners run with `npx`/`pip` in the scratchpad and are not added to `package.json`.
- The app does not move: `/aerolog/` URLs, the OAuth client, its JavaScript origin and redirect URI stay as they are.
- Nothing personal in the repository: no email address or real flight data in files, fixtures or screenshots (screenshots use made-up flights).
- Tests: `npm test` (each new test file is added to the explicit list in `package.json`), types: `npm run lint`, build: `npm run build`. CI runs Node 20.
- Plain, factual copy; no claim the code doesn't back. Say what the encryption does and doesn't protect against.
- Drive backups and JSON exports stay unencrypted (they are the user's own copies, made to be restored on another device).

## Review Focus

1. **Data saved by older versions** (localStorage only, IndexedDB only, or both) must load in full on the first start of the new version and then be stored sealed, with the plaintext copies removed only after the sealed copy reads back. Test: Task 4.
2. **Two tabs opening the app for the first time at once** must end up with one key; data sealed by either stays readable. Test: Task 3 (`add`-if-absent, then re-read).
3. **A browser without IndexedDB or Web Crypto** keeps working unencrypted, and a sealed value is never overwritten by a plaintext one. Test: Task 4.
4. **Saves in quick succession** (add a flight, then delete it) land in order: the last state wins. Test: Task 4.
5. **Sign-in by full-page redirect** (installed app) still completes: the callback page finishes writing the sealed reply before it navigates, and a reply left in the old plaintext form is still read. Test: Task 6.

---

### Task 1: Home page for the domain root

**Files:**
- Modify: `docs/root-site/index.html` (replace the redirect with a real home page)
- Create: `public/home/map.jpg`, `public/home/log.jpg`, `public/home/scan.jpg` (served at `/aerolog/home/…`; `.jpg` is outside the PWA precache patterns)
- Create: `scripts/capture-home-screenshots.mjs` (Playwright; made-up flights; phone viewport 390×844 at 2×, JPEG quality 82)
- Create: `src/legal/sitePages.test.ts`; add to `package.json` test list

**Interfaces:** none consumed or produced in code.

- [ ] **Step 1: Write the failing tests** in `src/legal/sitePages.test.ts`, reading `docs/root-site/index.html` as text:
  - `root home page is a real page, not a redirect`: no `http-equiv="refresh"`; has `<h1>` containing `AeroLog`; body text (tags stripped) is at least 150 words.
  - `root home page links to the app, privacy policy and terms`: hrefs include `/aerolog/`, `/aerolog/privacy.html`, `/aerolog/terms.html`.
  - `root home page explains each Google permission`: text mentions `Gmail`, `read-only`, `Google Drive`, and `never` within the Google data section (`id="google-data"`).
  - `root home page screenshots exist`: every `<img src="/aerolog/home/…">` names a file present in `public/home/`, and each `<img>` has non-empty `alt`.
- [ ] **Step 2: Run** `npx --yes tsx --test src/legal/sitePages.test.ts`. Expected: FAIL (refresh tag present, too few words, no images).
- [ ] **Step 3: Write `scripts/capture-home-screenshots.mjs`** and run it against `npx vite preview --port 4173` after `npm run build`; it seeds guest mode (`aerolog_guest_v1 = '1'`) and 8–12 made-up flights in `aerolog_s24_flights_v1`, then saves the Map tab, the Flights tab and the Scan tab.
- [ ] **Step 4: Write the home page:** header with name and **Open AeroLog**; what it does (map, flight log and stats, airline checklist); ways to add flights (Gmail scan, Gmail export, `.eml`/PDF, by hand); three screenshots; `id="google-data"` section on each Google permission and that Gmail data is read in the browser, never sent to a server; footer with publisher (GitHub user `rounakzeon`), contact (GitHub Issues), source code, Privacy Policy and Terms. Inline `<style>`, no scripts, a meta CSP (`default-src 'none'; img-src 'self'; style-src 'sha256-…'` — the hash test is in Task 2).
- [ ] **Step 5: Run** the test file. Expected: PASS. Run `npm test`. Expected: all pass.
- [ ] **Step 6: Commit** `feat(home): a real home page for the domain root, with screenshots`.

### Task 2: Policies without inline-script allowances

**Files:**
- Modify: `index.html` (script-src: replace `'unsafe-inline'` with the inline safety-net script's `'sha256-…'`)
- Modify: `oauth-callback.html` (style-src: replace `'unsafe-inline'` with its `<style>` block's hash)
- Modify: `docs/root-site/index.html` (style hash)
- Test: `src/legal/sitePages.test.ts`

**Interfaces:** none.

- [ ] **Step 1: Write the failing tests**: for each of `index.html`, `oauth-callback.html`, `docs/root-site/index.html`: parse the meta CSP; `script-src` never contains `'unsafe-inline'`; every inline `<script>` (no `src`) has its base64 SHA-256 listed in `script-src`; every inline `<style>` has its hash in `style-src` (for `oauth-callback.html` and the root page; `index.html` keeps `style-src 'unsafe-inline'` because D3 and the app set `style` attributes).
- [ ] **Step 2: Run** the test file. Expected: FAIL on `index.html` and `oauth-callback.html`.
- [ ] **Step 3: Put the computed hashes in the three policies.** Add a comment beside the index.html script saying the hash in the policy must change with it (the test catches a mismatch).
- [ ] **Step 4: Run** tests (PASS), `npm run build`, then check `dist/index.html` and `dist/oauth-callback.html` keep the inline blocks byte-for-byte (recompute the hashes from `dist`). Expected: same hashes. In Playwright against `vite preview`, load `/aerolog/` and `/aerolog/oauth-callback.html`. Expected: no CSP violation messages in the console.
- [ ] **Step 5: Commit** `fix(csp): allow the one inline script by hash, not 'unsafe-inline'`.

### Task 3: Device vault

**Files:**
- Create: `src/storage/vault.ts`, `src/storage/vault.test.ts`; add test to `package.json`

**Interfaces:**
- Produces:
  - `interface SealedBox { aerologSealed: 1; iv: Uint8Array; data: ArrayBuffer }`
  - `interface KeyStore { load(): Promise<unknown>; addIfAbsent(key: CryptoKey): Promise<void> }`
  - `interface Vault { seal(value: unknown): Promise<SealedBox>; open<T = unknown>(box: SealedBox): Promise<T>; sealText(value: unknown): Promise<string>; openText<T = unknown>(text: string): Promise<T> }`
  - `isSealedBox(v: unknown): v is SealedBox`, `isSealedText(v: unknown): boolean` (prefix `aerolog-sealed:1:`)
  - `createVault(keys: KeyStore, subtle?: SubtleCrypto | undefined): Promise<Vault | null>`: null when there is no `subtle`, or the key does not read back as a `CryptoKey` after `addIfAbsent`, or a seal/open self-test fails.

- [ ] **Step 1: Write the failing tests** (Map-backed `KeyStore`, Node's `globalThis.crypto.subtle`):
  - `values round-trip through seal and open` (object, array, string, unicode).
  - `each seal uses a fresh 12-byte IV` (two seals of one value differ).
  - `the key cannot be exported` (`subtle.exportKey('raw', key)` rejects; `key.extractable === false`).
  - `a tampered box does not open` (flip a byte → `open` rejects).
  - `two vaults created at once share the first key` (two `createVault` calls racing on one store; a box sealed by one opens with the other).
  - `no vault without Web Crypto or a key that persists` (`subtle` undefined → null; `addIfAbsent` that drops the key → null).
  - `sealed text round-trips and is recognised`.
- [ ] **Step 2: Run** `npx --yes tsx --test src/storage/vault.test.ts`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** `src/storage/vault.ts` (AES-GCM 256, `extractable: false`, usages `['encrypt','decrypt']`, JSON-encode values with `TextEncoder`; text form base64 `iv` and `data` joined by `:`).
- [ ] **Step 4: Run** the tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat(storage): device vault with a non-extractable AES-GCM key`.

### Task 4: Flights and settings stored sealed

**Files:**
- Modify: `src/storage/db.ts` (device key store in `kv` under `aerolog_device_key_v1`; `getDeviceVault()`; `loadUserValue`, `saveUserValue`; `adoptDeviceDataInto` and `eraseAccountData` use them; `onversionchange` closes the DB)
- Modify: `src/main.ts` (async `loadUserState()` replaces the `loadInitial…Sync` readers and `hydrateFromIndexedDB`; startup and `reloadUserState` await it; airport corrections held in `state`; saves go through `saveUserValue`)
- Test: `src/storage/accountStorage.test.ts`

**Interfaces:**
- Consumes: Task 3 `createVault`, `isSealedBox`, `Vault`.
- Produces (in `db.ts`):
  - `getDeviceVault(): Promise<Vault | null>` (memoised; `resetDeviceVaultForTests()` for tests)
  - `SEALED_KEYS`: the JSON per-account keys stored sealed: flights, accounts, keywords, passenger filter, dismissed duplicates, airport corrections (`SEEDED` and `GMAIL_CHOICE` stay plain strings).
  - `loadUserValue<T>(key: string): Promise<T | null>`: with a vault, a sealed IndexedDB value wins (a plaintext localStorage copy beside it is dropped); otherwise the older localStorage value, else the older IndexedDB value, is sealed into IndexedDB and the localStorage copy removed once the sealed copy reads back. Without a vault: localStorage, else plaintext IndexedDB (never a sealed one).
  - `saveUserValue(key: string, value: unknown): Promise<void>`: writes for one key are queued in call order. With a vault: sealed into IndexedDB. Without: localStorage only.

- [ ] **Step 1: Write the failing tests** in `accountStorage.test.ts`, patching `db.AeroDB.get/set/delete` with a Map (values kept by reference, as IndexedDB's structured clone keeps a `CryptoKey` usable):
  - `older plaintext data is sealed on first load and the plaintext copies go` (localStorage only; IndexedDB only; both, localStorage winning as before).
  - `a sealed value wins over a plaintext localStorage copy beside it`.
  - `quick saves land in order` (save A then B without awaiting; load → B).
  - `without a vault, saves stay in localStorage and never replace a sealed value`.
  - `signing up moves guest data into the account, sealed` (existing test extended), `erasing removes the account's sealed values`.
- [ ] **Step 2: Run** `npx --yes tsx --test src/storage/accountStorage.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the `db.ts` changes, then `main.ts`: `state` starts empty; `loadUserState()` loads all keys (flight validation and the old-cabin rewrite kept), sets `userStateLoaded`; save functions call `saveUserValue` and do nothing before the first load; `DOMContentLoaded` does the synchronous UI set-up, awaits `loadUserState()`, then renders, schedules the duplicate check and calls `initAccount()`; `reloadUserState()` is async and its callers await it.
- [ ] **Step 4: Run** the test file (PASS), `npm test`, `npm run lint`.
- [ ] **Step 5: Browser check** (Playwright, `vite preview`): seed data the way the previous version stored it (plaintext localStorage + IndexedDB) → load → the flights show; localStorage no longer holds them; IndexedDB holds sealed boxes; reload → still shown; add a flight, reload → kept.
- [ ] **Step 6: Commit** `feat(storage): keep flights and settings encrypted on the device`.

### Task 5: Gmail scan cache stored sealed

**Files:**
- Create: `src/services/sealedScanCache.ts`, `src/services/sealedScanCache.test.ts`; add test to `package.json`
- Modify: `src/services/gmailSync.ts` (wrap the cache)

**Interfaces:**
- Consumes: `ScanCache`, `CachedScan` from `gmailScanCore.ts`; Task 3 `Vault`, `isSealedBox`; Task 4 `getDeviceVault`.
- Produces: `sealScanCache(base: { loadAll(prefix: string): Promise<Map<string, unknown>>; set(key: string, value: unknown): Promise<void> }, vault: Vault | null): ScanCache`. Entries with found flights (`legs.length > 0`) are sealed; entries that only record "scanned, nothing found" stay plain (they hold no email content, and a large mailbox has lakhs of them). Older plaintext entries with flights are re-sealed during `loadAll`. An entry that won't open is left out, so that email is read again.

- [ ] **Step 1: Write the failing tests**: entries with legs are stored sealed and read back equal; empty-legs entries are stored plain; older plaintext entries with legs come back and are re-sealed; an unopenable entry is left out; with no vault everything is plain (today's behaviour).
- [ ] **Step 2: Run** the test file. Expected: FAIL.
- [ ] **Step 3: Implement**, and in `gmailSync.ts` pass `sealScanCache({ loadAll: … getAllWithPrefix, set: … AeroDB.set }, await getDeviceVault())`.
- [ ] **Step 4: Run** the test file and `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(scan): keep found flights in the Gmail scan cache encrypted`.

### Task 6: Tab tokens and the redirect reply stored sealed

**Files:**
- Create: `src/auth/tabSecrets.ts`, `src/auth/tabSecrets.test.ts`; add test to `package.json`
- Modify: `src/auth/googleAuth.ts` (tokens start empty; `restoreTabTokens()`; persistence through `tabSecrets`; `consumeRedirectResult` opens a sealed reply), `src/auth/callback.ts` (seal the reply, then navigate), `src/main.ts` (`initAccount` awaits `restoreTabTokens()` first)

**Interfaces:**
- Consumes: Task 3 `Vault`, `isSealedText`; Task 4 `getDeviceVault`.
- Produces:
  - `createSecretSlot(storage: Pick<Storage,'getItem'|'setItem'|'removeItem'>, key: string, getVault: () => Promise<Vault | null>): { read<T>(): Promise<T | null>; write(value: unknown | null): Promise<void> }`. Writes are queued in order; `null` removes. With a vault the stored text is sealed; without one, plain JSON (today's behaviour). `read` accepts sealed text or older plain JSON.
  - `restoreTabTokens(): Promise<void>` in `googleAuth.ts`.

- [ ] **Step 1: Write the failing tests**: a written value is stored sealed and reads back; older plain JSON reads back; writes land in order; `null` removes; no vault → plain JSON; unreadable text → `null`.
- [ ] **Step 2: Run** the test file. Expected: FAIL.
- [ ] **Step 3: Implement** `tabSecrets.ts`, then wire `googleAuth.ts`, `callback.ts` (await the write before `location.replace`), `main.ts`.
- [ ] **Step 4: Run** tests, `npm run lint`, `npm run build`. Browser check: the app loads with a seeded sealed token slot and with an old plain one; `sessionStorage` holds sealed text after `restoreTabTokens`.
- [ ] **Step 5: Commit** `feat(auth): keep the tab's Google tokens encrypted`.

### Task 7: Free security scans

**Files:**
- Create: `docs/security-scan-2026-12-19.md` (tools, versions, targets, findings, what was fixed, what can't be fixed on GitHub Pages and why)
- Modify: whatever a High finding needs (each fix with a failing test first)

- [ ] **Step 1: Dynamic scan (OWASP ZAP)** from the `ghcr.io/zaproxy/zaproxy:stable` image, extracted in the scratchpad and run with the local Java: a passive baseline scan of `https://rounakzeon.github.io/aerolog/` (spider only, no attacks on GitHub's servers) and an active scan of the same build served by `vite preview`.
- [ ] **Step 2: Static scans:** `njsscan` (semgrep rules bundled in the package) on `src/`; `eslint-plugin-no-unsanitized` on `src/` for DOM sinks (each finding checked for escaping); `npm audit` (production and all).
- [ ] **Step 3: Fix every High finding** (test first), and any Medium that is cheap and real; list the rest with reasons.
- [ ] **Step 4: Write the report.** Commit `docs(security): free scan results before Google verification` (plus `fix(...)` commits for fixes).

### Task 8: Docs, policy, push and live check

**Files:**
- Modify: `docs/publishing.md` (home page row and Branding value → `https://rounakzeon.github.io/`; section 3 copies the new home page; demo video step 1; section 4: the "from or through a third-party server" wording, a request for a written answer on the assessment, and the security measures with a link to the scan report)
- Modify: `privacy.html` (section 5 and 7: values encrypted on the device, what that does and doesn't protect against; date), `readme.md` (security notes), `docs/zero-cost-public-launch.md` (Phase 2 status)

- [ ] **Step 1: Edit the docs and policy.**
- [ ] **Step 2: Run** `npm test`, `npm run lint`, `npm run build`. Expected: all pass.
- [ ] **Step 3: Final review** of the whole range (self-review, see executing-plans), fix pass, then push to `main`.
- [ ] **Step 4: Live check:** the deploy run succeeds; the live `/aerolog/` loads with no CSP errors; `/aerolog/home/map.jpg` is served; the privacy page shows the new date.
