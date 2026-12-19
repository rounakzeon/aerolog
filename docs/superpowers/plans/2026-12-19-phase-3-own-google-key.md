# Phase 3: Gmail scanning with the user's own Google key — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Anyone signed in to AeroLog can scan Gmail with their own free Google key (a Personal mode OAuth client), and the owner can turn off the shared Gmail access with one repository variable, so Gmail scanning never needs Google's paid security assessment.

**Architecture:** A small pure module (`src/auth/gmailAccess.ts`) decides which OAuth client a Gmail request uses (the account's own key, else the shared client if shared Gmail is on, else none) and checks a pasted Client ID. The sign-in code takes the client ID per request, records it in the pending request and on the token, and checks Google's tokeninfo reply against that client. The key is a per-account value, sealed like flights. A build-time variable `VITE_SHARED_GMAIL=off` (from the `SHARED_GMAIL` repository variable) removes the shared Gmail permission from the app; sign-in and Drive backup keep using the shared client, whose scopes are then all non-sensitive.

**Tech Stack:** TypeScript, Vite 8, `node:test` via `npx tsx --test`, Playwright (preinstalled Chromium) with Google's endpoints mocked for the browser check.

**Spec:** `docs/zero-cost-public-launch.md`, section 4, "Phase 3" (items 1–3), with section 2.6 (Personal mode) behind it.

## Global Constraints

- Work and push on `main` only (the owner's standing rule). A push to `main` deploys the site.
- Zero cost: no paid service, no new dependency.
- The app does not move: `/aerolog/` URLs, the shared OAuth client, its JavaScript origin and redirect URI stay as they are.
- Default behaviour is unchanged: the shared Gmail access stays on until the owner sets `SHARED_GMAIL` to `off`. Phase 3 is triggered by Google's answer, which has not arrived.
- Never ask for, accept or store a client secret. The Client ID is public; it is stored sealed, per account, on the device.
- Every link and Google screen named in the in-app guide comes from Google's own pages, read on 19 December 2026: Personal mode onboarding `https://console.cloud.google.com/auth/overview/personal` (support.google.com/cloud/answer/15544987), Gmail API enable link `https://console.cloud.google.com/apis/enableflow;apiid=gmail.googleapis.com` (Gmail JavaScript quickstart), Clients page `https://console.developers.google.com/auth/clients` (OAuth 2.0 for client-side web apps). The error `client_user_mismatch` is from the Personal mode page.
- Nothing personal in the repository. Tests: `npm test` (each new test file added to the explicit list in `package.json`), types: `npm run lint`, build: `npm run build`.

## Review Focus

1. **Installed app (full-page redirect) with an own key:** the reply comes back after a reload, so the client that asked must be read from the pending request; checking against the shared ID would reject every own-key token. Test: Task 2.
2. **A pasted key with spaces, quotes or a newline, or the client secret pasted by mistake:** the first is cleaned and saved, the second is refused with a plain message and never stored. Test: Task 1.
3. **Shared Gmail off for an account that allowed shared Gmail earlier:** the app must not offer the shared one-tap button; it offers the own-key setup and the export import. Test: Task 1 (`pickGmailClient`), browser check in Task 5.
4. **Two accounts on one device:** one account's key is never used for the other. Test: Task 4.
5. **Removing the key while one of its tokens is cached in the tab:** the next scan must not reuse that token. Test: Task 2 (`forgetTokensFor`), browser check in Task 5.

---

### Task 1: Which client a Gmail request uses, and checking a pasted key

**Files:**
- Create: `src/auth/gmailAccess.ts`, `src/auth/gmailAccess.test.ts` (add to `package.json` test list)
- Modify: `src/auth/oauthCore.ts` (`describeAuthError` learns `client_user_mismatch` and `deleted_client`)

**Interfaces:**
- Produces:
  - `parseSharedGmailSetting(raw: string | undefined): boolean` — `false` only for `off`, `false`, `0`, `no` (trimmed, any case).
  - `type OwnKeyCheck = { ok: true; clientId: string } | { ok: false; error: 'empty' | 'secret' | 'format' }`; `checkOwnClientId(input: string): OwnKeyCheck`; `ownKeyErrorText(error): string`.
  - `pickGmailClient(o: { ownKey: string | null; sharedClientId: string; sharedOn: boolean; otherAccount: boolean }): { clientId: string; own: boolean } | null`.
  - `ownKeySetupValues(baseUri: string): { origin: string; redirectUri: string }`.
  - `describeOwnKeyProblem(code: string): string | null`.
  - Link constants `PERSONAL_MODE_URL`, `ENABLE_GMAIL_API_URL`, `CLIENTS_PAGE_URL`.

- [ ] **Step 1: Write the failing tests** in `src/auth/gmailAccess.test.ts`:
  - `shared Gmail stays on unless the setting says off`: `undefined`, `''`, `'on'` → true; `'off'`, `' OFF '`, `'false'`, `'0'`, `'no'` → false.
  - `a pasted Client ID is cleaned and accepted`: `'  123-abc.apps.googleusercontent.com\n'` and `'"123-abc.apps.googleusercontent.com"'` → ok with `123-abc.apps.googleusercontent.com`.
  - `a client secret is refused`: `'GOCSPX-abc123'` → `{ ok: false, error: 'secret' }`; empty → `'empty'`; `'hello'` → `'format'`.
  - `the account's own key wins for its own Gmail`: ownKey set, sharedOn true → own key, `own: true`.
  - `without an own key the shared client is used only while shared Gmail is on`: sharedOn true → shared; sharedOn false → null; shared ID invalid → null.
  - `another account never uses this account's key`: `otherAccount: true` with an own key → shared when on, null when off.
  - `setup values come from where the app is served`: base `https://example.github.io/aerolog/` → origin `https://example.github.io`, redirect `https://example.github.io/aerolog/oauth-callback.html`.
  - `own-key problems name the step to fix`: `client_user_mismatch` mentions the account; `redirect_uri_mismatch` and `origin_mismatch` mention step 2; `gmail_forbidden` mentions the Gmail API; `access_denied` → null.
  - In `oauthCore.test.ts`: `client_user_mismatch` has its own message (not the default).
- [ ] **Step 2: Run** `npx --yes tsx --test src/auth/gmailAccess.test.ts src/auth/oauthCore.test.ts`. Expected: FAIL (module missing; default message).
- [ ] **Step 3: Implement** `src/auth/gmailAccess.ts` (imports `isValidClientId` from `./oauthCore`; strips surrounding quotes and all whitespace before checking) and the two `describeAuthError` cases.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(gmail): choose the Gmail client per request and check a pasted key`.

### Task 2: Tokens are checked against the client that asked for them

**Files:**
- Modify: `src/auth/oauthCore.ts` (`PendingRequest.clientId?: string`; `expectedAudience`), `src/auth/googleAuth.ts`, `src/vite-env.d.ts`, `.github/workflows/deploy.yml`
- Test: `src/auth/oauthCore.test.ts`, `src/auth/tabSecrets.test.ts` is unchanged

**Interfaces:**
- Consumes: `parseSharedGmailSetting` (Task 1).
- Produces:
  - `expectedAudience(pending: Pick<PendingRequest, 'clientId'> | null, fallback: string): string` (oauthCore) — the pending client ID when it is a valid client ID, else `fallback`.
  - `AccessRequest.clientId?: string`; `GrantedToken.clientId?: string`; `isSharedGmailEnabled(): boolean`; `forgetTokensFor(clientId: string): GrantedToken[]` (removes and returns them); `revokeTokens(list: GrantedToken[]): Promise<void>`.

- [ ] **Step 1: Write the failing tests** in `oauthCore.test.ts`:
  - `a redirect reply is checked against the client that asked`: `expectedAudience({ clientId: OWN }, SHARED) === OWN`; `expectedAudience({}, SHARED) === SHARED`; `expectedAudience(null, SHARED) === SHARED`; `expectedAudience({ clientId: 'evil' }, SHARED) === SHARED`.
  - `the pending request keeps its client ID`: `savePending` then `takePending` returns `clientId: OWN`.
  - `forgetTokensFor` cannot be unit tested here (module reads `import.meta.env` and the DOM); it is covered by the browser check in Task 5.
- [ ] **Step 2: Run** `npx --yes tsx --test src/auth/oauthCore.test.ts`. Expected: FAIL (`expectedAudience` missing).
- [ ] **Step 3: Implement.** `requestGoogleAccess` uses `req.clientId || GOOGLE_CLIENT_ID` for the URL, for Google's library and for `verifyToken`, and saves it in the pending request; `finishResponse` checks against `expectedAudience(pending, GOOGLE_CLIENT_ID)`; tokens carry `clientId`. `revokeAllTokens` reuses `revokeTokens`. `SHARED_GMAIL = parseSharedGmailSetting(import.meta.env.VITE_SHARED_GMAIL)`. The deploy workflow passes `vars.SHARED_GMAIL` as `VITE_SHARED_GMAIL`.
- [ ] **Step 4: Run** `npx --yes tsx --test src/auth/oauthCore.test.ts && npm run lint`. Expected: PASS, 0 errors.
- [ ] **Step 5: Commit** `feat(auth): check each token against the client that asked for it`.

### Task 3: A plain message when Gmail refuses access

**Files:**
- Modify: `src/services/gmailScanCore.ts` (`GmailForbiddenError`, `checkGmailResponse`), `src/services/gmailSync.ts`
- Test: `src/services/gmailScanCore.test.ts`

**Interfaces:**
- Produces: `class GmailForbiddenError extends Error`; `checkGmailResponse(res: { status: number; ok: boolean }): void` — throws `GmailAuthError` on 401, `GmailForbiddenError` on 403, `Error('Gmail request failed (<status>)')` on other failures.

- [ ] **Step 1: Write the failing tests:** `Gmail's answer: 401 means expired, 403 means refused`: 401 → `GmailAuthError`; 403 → `GmailForbiddenError`; 500 → plain `Error` with `(500)`; 200 → no throw.
- [ ] **Step 2: Run** `npx --yes tsx --test src/services/gmailScanCore.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement**; `executeLiveGmailScan` calls `checkGmailResponse`, and the profile step rethrows `GmailForbiddenError` instead of wrapping it (rate-limit 403s are already retried before this point).
- [ ] **Step 4: Run** the test file. Expected: PASS.
- [ ] **Step 5: Commit** `feat(gmail): say plainly when Gmail refuses access`.

### Task 4: The key is stored per account, sealed

**Files:**
- Modify: `src/storage/db.ts` (`USER_KEYS.GMAIL_KEY = 'aerolog_gmail_own_client_id_v1'`, `STORAGE_KEYS.GMAIL_KEY`)
- Test: `src/storage/accountStorage.test.ts`

**Interfaces:**
- Produces: `STORAGE_KEYS.GMAIL_KEY` (per account; sealed; in `PER_ACCOUNT_KEYS`). Not the legacy key `aerolog_s24_google_client_id`, which start-up deletes.

- [ ] **Step 1: Write the failing tests:**
  - `each account keeps its own Google key`: account A saves a key under `STORAGE_KEYS.GMAIL_KEY`; switch to account B; `loadUserValue(STORAGE_KEYS.GMAIL_KEY)` is null; back to A, the key loads; it is stored only under `#sealed`.
  - `erasing an account removes its Google key`: after `eraseAccountData(A)`, A's key is gone.
- [ ] **Step 2: Run** `npx --yes tsx --test src/storage/accountStorage.test.ts`. Expected: FAIL (`GMAIL_KEY` undefined).
- [ ] **Step 3: Implement** the key name.
- [ ] **Step 4: Run** the test file, then `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(storage): keep each account's own Google key on the device`.

### Task 5: The own-key screens and the shared-Gmail switch in the app

**Files:**
- Modify: `index.html` (new `ownKeyModal`), `src/main.ts`
- Browser check: a Playwright script in the scratchpad that mocks `accounts.google.com` and `googleapis.com`

**Interfaces:**
- Consumes: Tasks 1–4.

- [ ] **Step 1: Markup.** `ownKeyModal`: what it is and why (free, about 10 minutes, works only for the Google account that makes it); five steps with the three links; the origin and redirect URI in `<code>` with copy buttons (filled from `ownKeySetupValues(document.baseURI)`); a form with the Client ID field and **Save and find my flights**; a saved state (the key, shortened, with **Remove key**); a troubleshooting list (`redirect_uri_mismatch`, `origin_mismatch`, `client_user_mismatch`, Gmail refused access). The form prevents submission (the policy has `form-action 'none'`).
- [ ] **Step 2: Wiring.** The key loads with the account's other values. Gmail requests go through `pickGmailClient`; the Scan tab and Settings show the own-key setup when no client is available; **Scan another Gmail account** shows only when another account has a client; the welcome screen's Gmail step shows only when a client exists. Save validates, stores, closes and starts a scan inside the tap. Remove forgets and revokes that key's tokens, then deletes the key. Own-key errors (Task 1 `describeOwnKeyProblem`, Task 3 `GmailForbiddenError`) reopen the modal with the message.
- [ ] **Step 3: Run** `npm run lint && npm test && npm run build`. Expected: 0 errors, all pass, build ok.
- [ ] **Step 4: Browser check** against `vite preview`, with Google's library blocked (so the app's own popup flow runs) and Google's auth, tokeninfo, userinfo and Gmail endpoints answered by the script. Expected:
  - signed in, shared on: Settings shows **Use my own Google key**; saving a secret shows the refusal; saving a valid ID then scanning sends that ID as `client_id` and the token is accepted (tokeninfo `aud` = own ID);
  - Gmail profile answering 403 reopens the modal with the Gmail API message;
  - **Remove key**: the next scan sends the shared ID;
  - a build with `VITE_SHARED_GMAIL=off`: no **Allow & find my flights**, the Scan tab offers **Set up my Google key** and the export import; no console errors and no policy violations.
- [ ] **Step 5: Commit** `feat(gmail): scan with your own Google key; owner switch for shared Gmail`.

### Task 6: Policy, docs, push and live check

**Files:**
- Modify: `privacy.html` (Gmail section: own key), `docs/publishing.md` (owner steps to switch), `docs/zero-cost-public-launch.md` (Phase 3 status), `readme.md`
- Test: `src/legal/sitePages.test.ts`

- [ ] **Step 1: Write the failing test** `privacy policy explains the own Google key`: the `#gmail` section mentions `your own Google key`, `Client ID` and `client secret`.
- [ ] **Step 2: Run** `npx --yes tsx --test src/legal/sitePages.test.ts`. Expected: FAIL.
- [ ] **Step 3: Write** the policy paragraph and the docs: the owner's switch-over order (set `SHARED_GMAIL=off` and redeploy, then remove `gmail.readonly` from Data access and withdraw the Gmail part of the verification), and what stays unverified (the user-side Google screens were not tried with a real account).
- [ ] **Step 4: Run** `npm test && npm run lint && npm run build`. Expected: all pass.
- [ ] **Step 5: Commit, push to `main`, wait for the deploy, and check the live app**: the own-key modal opens from Settings, its origin reads `https://rounakzeon.github.io` and redirect URI `https://rounakzeon.github.io/aerolog/oauth-callback.html`, no policy violations.
