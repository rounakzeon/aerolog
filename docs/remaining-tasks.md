# What's left to finish StubAtlas

Reviewed on 19 December 2026 against the code on `main`, the docs in this folder, the last deploy run's warnings and the open findings from the Phase 1–3 reviews. Updated the same day after the code work in parts B, C and D was finished: 249 unit tests and 9 browser checks (Chromium) pass on every push, and the build succeeds. There are no open GitHub issues.

**Where things stand.** The app works for anyone today: sign-in, the flight log and map, file import (including Google Takeout `.zip`/`.tgz` archives) and Drive backup. Phases 1–3 of [`zero-cost-public-launch.md`](zero-cost-public-launch.md) are done, and **every code task in parts B, C and D is done**. What's left is **Google's verification and a few settings, which only the owner can do** (part A, in order). D3 is needed only if Google refuses the `github.io` home page.

StubAtlas was called AeroLog until 19 December 2026, when its repository was renamed and the app moved from `https://rounakzeon.github.io/aerolog/` to `https://rounakzeon.github.io/stubatlas/`. The old address forwards to the new one, and everything saved on people's devices carries over (`publishing.md` section 7).

---

## A. Owner tasks in Google and GitHub (needed to finish going public)

In this order. Most of the steps are in [`publishing.md`](publishing.md).

| # | Task | Where | Notes |
| --- | --- | --- | --- |
| A1 | ✅ **Add the new redirect URI to the Google client** (done on 19 December 2026) | Cloud Console → Google Auth platform → Clients → your Web client | Add `https://rounakzeon.github.io/stubatlas/oauth-callback.html` to Authorized redirect URIs. Until then, sign-in from the installed home-screen app fails; sign-in in a browser tab still works (`publishing.md` section 2, "The new address"). |
| A2 | ✅ **Rename the app in Google's Branding page** (filled in on 20 December 2026) to `StubAtlas`, with the privacy and terms links under `/stubatlas/` | Cloud Console → Google Auth platform → Branding | Keep the home page at `https://rounakzeon.github.io/` (A5). Do this before submitting verification. If a verification is already in progress, cancel it first; Google doesn't allow branding changes during one. Then **Verify Branding** and **Publish branding** within 7 days (`publishing.md` section 2, "Renaming the app"). Until then Google's sign-in screens still say AeroLog. **Done:** the new name and links are entered; **Verify Branding** and **Publish branding** wait for A5 and Google's 24 hours. |
| A3 | ✅ **Check the zero-cost settings** (checked on 20 December 2026) | Cloud Console | No billing account linked and no Scaled Tier; note the Gmail per-user quota; check the OAuth user cap; Publishing status **In production** (`zero-cost-public-launch.md`, Phase 0). **Done.** |
| A4 | ✅ **Switch GitHub Pages to "GitHub Actions"** (done by 19 December 2026) | Repository → Settings → Pages → Source | **Done:** the source is GitHub Actions; the deploys since then run only the StubAtlas workflow, with no separate branch build. Keep it on GitHub Actions. |
| A5 | ✅ **Verify `https://rounakzeon.github.io/` in Search Console** (verified on 20 December 2026) | Search Console, `rounakzeon.github.io` repository | This fixes Google's *"The website of your home page URL "https://rounakzeon.github.io/stubatlas/" is not registered to you"*. URL-prefix property `https://rounakzeon.github.io/` (the root), **HTML file** method, file uploaded to the root of the `rounakzeon.github.io` repository, then **Verify**. Set the Branding home page to `https://rounakzeon.github.io/`, wait 24 hours as Google asks, then run the check again (`publishing.md` section 3, parts B–C). **Progress (20 December 2026):** the file `google7a59c73f0d97ac57.html` is in the root repository and live at `https://rounakzeon.github.io/google7a59c73f0d97ac57.html`; keep it there for good. **Done:** the property is verified. Next, after Google's 24 hours (from 21 December 2026): **Verify Branding**, then **Publish branding** within 7 days (A2). |
| A6 | ✅ **Fill in Branding** (filled in on 20 December 2026) | Cloud Console → Branding | Home page `https://rounakzeon.github.io/`, privacy and terms links, authorized domain `rounakzeon.github.io` (`publishing.md` section 2). |
| A7 | **Record the demo video** | YouTube, unlisted | The script is in `publishing.md` section 4. |
| A8 | **Submit brand verification, then Gmail (restricted scope) verification** | Cloud Console → Verification centre | Paste-ready text in `publishing.md` section 4, including the request for a written answer on the security assessment. |
| A9 | **Act on Google's answer** | — | Approved with no paid assessment: nothing more to do. Assessment required or rejected: `publishing.md` section 5 (set `SHARED_GMAIL=off`, redeploy, remove `gmail.readonly`, tell the reviewer). |
| A10 | **Try "Use my own Google key" once with your own account** | The live app | It was checked only with Google's replies simulated. If Google's screens differ from the guide, the wording in `index.html` (`ownKeyModal`) needs correcting. |
| A11 | ✅ **Decide on a contact for privacy questions** (decided on 19 December 2026) | `privacy.html`, `terms.html` | Decision: keep GitHub Issues as the contact; no email address is published. Revisit if a privacy request can't be handled there (`publishing.md` section 6). |
| A12 | *(Optional)* **Run OWASP ZAP** against the live site | Your computer | The free one-line command is in [`security-scan-2026-12-19.md`](security-scan-2026-12-19.md). |

## B. Code and repository upkeep (not blocking)

| # | Task | Why |
| --- | --- | --- |
| B1 | ✅ Move CI off Node 20 | The deploy run warns: *"Node.js 20 is deprecated. The following actions target Node.js 20 but are being forced to run on Node.js 24"* (`actions/checkout@v4`, `actions/setup-node@v4`, `actions/upload-artifact@v4`, `actions/deploy-pages@v4`). The build itself also runs on `node-version: 20`, which reached end of life in April 2026. Update the actions to versions that run on Node 24 and build on a supported Node version. **Done:** CI uses `actions/checkout@v7`, `actions/setup-node@v7`, `actions/upload-pages-artifact@v5` and `actions/deploy-pages@v5`, which all run on Node 24, and builds on Node 24. |
| B2 | ✅ Fix the build warning *"ESM syntax in a file loaded as CommonJS (scripts/cspCheck.ts)"* | `vite.config.ts` imports a `.ts` file that Node loads as CommonJS. Rename it to `.mts` or set `"type": "module"`. **Done:** `package.json` now says `"type": "module"`; the local server is `server.cjs`. |
| B3 | ✅ Make the first visit lighter | The main bundle is 933 kB (306 kB gzipped), the detailed map 757 kB and the PDF reader 1.27 MB, and Vite warns about chunks over 500 kB. Loading the PDF reader and other heavy parts only when needed would speed up the first visit. **Done:** pdf.js loads the first time a PDF is read. The main bundle is now 498 kB (175 kB gzipped). The detailed map and the PDF reader were already separate and load only when needed; both are still cached for offline use. |
| B4 | ✅ Tidy the repository | `dev-dist/` holds generated files and is committed; `bun.lock` was last changed on 30 November and drifts from `package-lock.json`, which CI uses; everything is listed under `dependencies`, including `express`, which only `server.js` uses locally. **Done:** `dev-dist/` is ignored and removed, `bun.lock` is removed (npm is the one package manager), and build tools, including `express`, are `devDependencies`. |
| B5 | ✅ Split `src/main.ts` | It has 3,506 lines and holds most of the screens, which makes changes riskier. **Done:** split into `src/app/appState.ts` (shared state, catalogs, toast) and `src/app/account.ts` (welcome, sign-in and sign-out, Gmail scan, Drive backup, own key). `main.ts` is down to 2,473 lines. |
| B6 | ✅ Put the browser checks in CI | The sign-in, own-key and import flows were checked with one-off Playwright scripts that aren't in the repository. Only the unit tests run on every push. **Done:** `e2e/app.e2e.ts` (`npm run test:e2e`) runs in CI after the build: the page under its CSP, Takeout `.zip`/`.tgz` and PDF import, the rename notice, "Continue with Google" reaching Google, settings and every tab. Google's own screens can't be tested this way. |
| B7 | ✅ Watch `npm audit` | 4 moderate findings, all in the build-only chain (`vite-plugin-pwa` → `workbox-build` → `minimatch`). Nothing ships to users. The only fix offered is a breaking downgrade, so wait for an upstream release. **Done:** Re-checked on 19 December 2026: still the same 4 moderate findings, and `npm audit --omit=dev` (what ships) reports 0. |

## C. Small known problems from the Phase 1–3 reviews (not blocking)

These were found in reviews and judged minor. All are fixed, each with a test that failed first.

| # | Problem | Where |
| --- | --- | --- |
| C1 | ✅ `.mbox` files from mail programs other than Gmail that don't escape body lines starting `From ` are split into two messages at that line (Takeout escapes them). | `src/parsers/mboxReader.ts` **Done:** a `From ` line starts a message only when a header line follows it. |
| C2 | ✅ A multipart email with no `boundary` parameter yields no body text. | `src/parsers/mimeMessage.ts` **Done:** the boundary is taken from the first delimiter line. |
| C3 | ✅ A base64 part with stray characters or padding in the middle decodes to nothing (`atob` is strict). The Gmail path shares this decoder. | MIME decoding **Done:** stray characters are skipped and each padded chunk decodes on its own. |
| C4 | ✅ A single line over 40 MB with no line break is held in memory until its newline before the message is dropped. | `src/parsers/mboxReader.ts` **Done:** a line longer than the limit is dropped as it streams. |
| C5 | ✅ Choosing a `.zip` together with an `.mbox` shows only the "open the archive" message, although the `.mbox` flights still appear. | `src/services/fileImport.ts` **Done:** the finish message keeps the counts and adds a note for each archive that couldn't be opened or held nothing to read. |
| C6 | ✅ The import card's arrow doesn't turn when the card opens. | Scan tab **Done.** |
| C7 | ✅ A Google key saved in one tab reaches other open tabs only after they reload. | Own-key settings **Done:** the other tabs are told through a BroadcastChannel and read the key again. |
| C8 | ✅ After a full-page sign-in redirect, an error from rescanning another account through the shared client could be worded as an own-key problem. This only happens if the shared client is misconfigured. | `src/main.ts` **Done:** a redirect outcome carries the client that asked, and only the own key's errors get the own-key wording. |
| C9 | ✅ During the hours after an update while an old version stays open in another tab, that tab's changes can be dropped in favour of the encrypted copy. | `src/storage/db.ts` **Done:** flights only the plain copy has are added to the sealed log; nothing is removed this way, and settings keep the sealed copy. |
| C10 | ✅ `seal()` takes its random IV from the global `crypto`, not the one passed in. This is harmless in browsers and only matters in tests. | `src/storage/vault.ts` **Done:** `createVault` takes the random source with the crypto. |

## D. Optional features and decisions

| # | Item | Notes |
| --- | --- | --- |
| D1 | ✅ Read Google Takeout `.zip`/`.tgz` archives directly | Phase 1's optional item. Today the app asks people to open the archive and choose the `.mbox` inside. **Done:** the import reads the `.mbox`, `.eml` and PDF files inside `.zip` (including ZIP64), `.tgz`, `.tar` and `.gz` archives, streaming them with the browser's own decompression. |
| D2 | ✅ Tell returning users about the new name and address | A one-time "AeroLog is now StubAtlas" note in the app. The legal pages already say so. People who installed the app on their home screen from the old address should install it again from `https://rounakzeon.github.io/stubatlas/`; the old icon opens the new address but stays a separate install. **Done:** a banner shows once for anyone with data from before the rename; new visitors never see it. |
| D3 | Custom domain | Only if Google won't accept the `github.io` home page. It costs a yearly fee (`zero-cost-public-launch.md`, section 5). |

## Ongoing

- Before 1 April 2027, re-read Google's usage-tier pages; never link billing to the project.
- Watch the GitHub Pages bandwidth (roughly 40,000 new installs a month fit in the soft limit).
- If the app starts using new data or a new Google permission, update `privacy.html` first (`publishing.md` section 6).
- `zero-cost-public-launch.md` section 6 lists what is still unverified; check those items before relying on them.
