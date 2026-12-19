# What's left to finish StubAtlas

Reviewed on 19 December 2026 against the code on `main`, the docs in this folder, the last deploy run's warnings and the open findings from the Phase 1–3 reviews. On that day the 208 unit tests pass and the build succeeds. There are no open GitHub issues.

**Where things stand.** The app works for anyone today: sign-in, the flight log and map, file import and Drive backup. Phases 1–3 of [`zero-cost-public-launch.md`](zero-cost-public-launch.md) are done in code. What stands between the app and a finished public launch is mostly **Google's verification, which only the owner can do** (part A). The code tasks in parts B and C don't block the launch.

StubAtlas was called AeroLog until 19 December 2026. The address (`https://rounakzeon.github.io/aerolog/`), the repository name and everything saved on people's devices are unchanged.

---

## A. Owner tasks in Google and GitHub (needed to finish going public)

In this order. Most of the steps are in [`publishing.md`](publishing.md).

| # | Task | Where | Notes |
| --- | --- | --- | --- |
| A1 | **Rename the app in Google's Branding page** to `StubAtlas` | Cloud Console → Google Auth platform → Branding | Do this before submitting verification. If a verification is already in progress, cancel it first; Google doesn't allow branding changes during one. Then **Verify Branding** and **Publish branding** within 7 days (`publishing.md` section 2, "Renaming the app"). Until then Google's sign-in screens still say AeroLog. |
| A2 | **Check the zero-cost settings** | Cloud Console | No billing account linked and no Scaled Tier; note the Gmail per-user quota; check the OAuth user cap; Publishing status **In production** (`zero-cost-public-launch.md`, Phase 0). Skip any you've already done. |
| A3 | **Switch GitHub Pages to "GitHub Actions"** | Repository → Settings → Pages → Source | The last deploy still warned: *"GitHub Pages source is 'Deploy from a branch'"*. Until you switch, every push also publishes the unbuilt source, and the workflow waits for that first. One click. |
| A4 | **Verify `https://rounakzeon.github.io/` in Search Console** | Search Console, `rounakzeon.github.io` repository | URL-prefix property, HTML file uploaded to the root repository (`publishing.md` section 3, parts B–C). |
| A5 | **Fill in Branding** | Cloud Console → Branding | Home page `https://rounakzeon.github.io/`, privacy and terms links, authorized domain `rounakzeon.github.io` (`publishing.md` section 2). |
| A6 | **Record the demo video** | YouTube, unlisted | The script is in `publishing.md` section 4. |
| A7 | **Submit brand verification, then Gmail (restricted scope) verification** | Cloud Console → Verification centre | Paste-ready text in `publishing.md` section 4, including the request for a written answer on the security assessment. |
| A8 | **Act on Google's answer** | — | Approved with no paid assessment: nothing more to do. Assessment required or rejected: `publishing.md` section 5 (set `SHARED_GMAIL=off`, redeploy, remove `gmail.readonly`, tell the reviewer). |
| A9 | **Try "Use my own Google key" once with your own account** | The live app | It was checked only with Google's replies simulated. If Google's screens differ from the guide, the wording in `index.html` (`ownKeyModal`) needs correcting. |
| A10 | **Decide on a contact email** for privacy questions | `privacy.html`, `terms.html` | Today the contact is GitHub Issues; some privacy laws expect a direct contact (`publishing.md` section 6). |
| A11 | *(Optional)* **Run OWASP ZAP** against the live site | Your computer | The free one-line command is in [`security-scan-2026-12-19.md`](security-scan-2026-12-19.md). |
| A12 | *(Decision)* **Rename the repository and address too?** | — | See part D. |

## B. Code and repository upkeep (not blocking)

| # | Task | Why |
| --- | --- | --- |
| B1 | Move CI off Node 20 | The deploy run warns: *"Node.js 20 is deprecated. The following actions target Node.js 20 but are being forced to run on Node.js 24"* (`actions/checkout@v4`, `actions/setup-node@v4`, `actions/upload-artifact@v4`, `actions/deploy-pages@v4`). The build itself also runs on `node-version: 20`, which reached end of life in April 2026. Update the actions to versions that run on Node 24 and build on a supported Node version. |
| B2 | Fix the build warning *"ESM syntax in a file loaded as CommonJS (scripts/cspCheck.ts)"* | `vite.config.ts` imports a `.ts` file that Node loads as CommonJS. Rename it to `.mts` or set `"type": "module"`. |
| B3 | Make the first visit lighter | The main bundle is 933 kB (306 kB gzipped), the detailed map 757 kB and the PDF reader 1.27 MB, and Vite warns about chunks over 500 kB. Loading the PDF reader and other heavy parts only when needed would speed up the first visit. |
| B4 | Tidy the repository | `dev-dist/` holds generated files and is committed; `bun.lock` was last changed on 30 November and drifts from `package-lock.json`, which CI uses; everything is listed under `dependencies`, including `express`, which only `server.js` uses locally. |
| B5 | Split `src/main.ts` | It has 3,506 lines and holds most of the screens, which makes changes riskier. |
| B6 | Put the browser checks in CI | The sign-in, own-key and import flows were checked with one-off Playwright scripts that aren't in the repository. Only the unit tests run on every push. |
| B7 | Watch `npm audit` | 4 moderate findings, all in the build-only chain (`vite-plugin-pwa` → `workbox-build` → `minimatch`). Nothing ships to users. The only fix offered is a breaking downgrade, so wait for an upstream release. |

## C. Small known problems from the Phase 1–3 reviews (not blocking)

These were found in reviews, judged minor and left open.

| # | Problem | Where |
| --- | --- | --- |
| C1 | `.mbox` files from mail programs other than Gmail that don't escape body lines starting `From ` are split into two messages at that line (Takeout escapes them). | `src/parsers/mboxReader.ts` |
| C2 | A multipart email with no `boundary` parameter yields no body text. | `src/parsers/mimeMessage.ts` |
| C3 | A base64 part with stray characters or padding in the middle decodes to nothing (`atob` is strict). The Gmail path shares this decoder. | MIME decoding |
| C4 | A single line over 40 MB with no line break is held in memory until its newline before the message is dropped. | `src/parsers/mboxReader.ts` |
| C5 | Choosing a `.zip` together with an `.mbox` shows only the "open the archive" message, although the `.mbox` flights still appear. | `src/services/fileImport.ts` |
| C6 | The import card's arrow doesn't turn when the card opens. | Scan tab |
| C7 | A Google key saved in one tab reaches other open tabs only after they reload. | Own-key settings |
| C8 | After a full-page sign-in redirect, an error from rescanning another account through the shared client could be worded as an own-key problem. This only happens if the shared client is misconfigured. | `src/main.ts` |
| C9 | During the hours after an update while an old version stays open in another tab, that tab's changes can be dropped in favour of the encrypted copy. | `src/storage/db.ts` |
| C10 | `seal()` takes its random IV from the global `crypto`, not the one passed in. This is harmless in browsers and only matters in tests. | `src/storage/vault.ts` |

## D. Optional features and decisions

| # | Item | Notes |
| --- | --- | --- |
| D1 | **Rename the repository and address to `stubatlas`** | GitHub redirects everything after a repository rename *"with the exception of project site URLs"*, so `https://rounakzeon.github.io/aerolog/` would stop working: installed home-screen apps, bookmarks, the OAuth redirect URI, the Branding links and the root home page would all need the new address. Saved flights would survive (same domain). If you want it, do it before A5–A7, then update the Google client's redirect URI and the `/aerolog/` links. |
| D2 | Read Google Takeout `.zip`/`.tgz` archives directly | Phase 1's optional item. Today the app asks people to open the archive and choose the `.mbox` inside. |
| D3 | Tell returning users about the new name | A one-time "AeroLog is now StubAtlas" note in the app. The legal pages already say so. |
| D4 | Custom domain | Only if Google won't accept the `github.io` home page. It costs a yearly fee (`zero-cost-public-launch.md`, section 5). |

## Ongoing

- Before 1 April 2027, re-read Google's usage-tier pages; never link billing to the project.
- Watch the GitHub Pages bandwidth (roughly 40,000 new installs a month fit in the soft limit).
- If the app starts using new data or a new Google permission, update `privacy.html` first (`publishing.md` section 6).
- `zero-cost-public-launch.md` section 6 lists what is still unverified; check those items before relying on them.
