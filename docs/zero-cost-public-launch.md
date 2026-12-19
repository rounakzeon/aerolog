# Making StubAtlas public at zero cost

StubAtlas was called AeroLog until 19 December 2026, when its repository was renamed and the app moved from `https://rounakzeon.github.io/aerolog/` to `https://rounakzeon.github.io/stubatlas/`. The old address forwards to the new one, and everything saved on people's devices carries over. Sections below that describe earlier phases keep the old address where it was true at the time.

Researched on 19 December 2026 from the code in this repository and from Google's and GitHub's own pages (sources at the end). Google changes these rules often: re-read the linked pages before each step.

## The short answer

- **Almost everything is already free for anyone, and stays free.** StubAtlas is a static site on GitHub Pages with no server. Flights stay on the user's device, backups go to the user's own Google Drive, and Google sign-in costs nothing. None of that sends you a bill as the app grows.
- **The only thing that can cost money is automatic Gmail scanning.** `gmail.readonly` is a *restricted* Google permission. Google charges nothing, but it may require a **yearly security assessment by an approved lab, which you would pay for**. Google's own pages disagree on whether a browser-only app like StubAtlas needs that assessment (section 2.4).
- **So the plan never relies on Google waiving that fee:**
  1. Lock in the free setup (no billing account, ever).
  2. Make StubAtlas fully usable without Gmail access: a proper import of Gmail's own export (Google Takeout) and of `.eml` files.
  3. Apply for Gmail verification, arguing that no server ever touches Gmail data.
  4. If Google still requires a paid assessment, don't pay. Drop Gmail from the shared app and let each user turn on scanning with their own free **Personal mode** key from Google. That key needs no verification and has no user limit.

---

## 1. What StubAtlas runs on today, and who pays

| Part | What the code uses | Who pays | Limit that matters |
| --- | --- | --- | --- |
| Hosting | GitHub Pages, built and deployed by `.github/workflows/deploy.yml` | Free for public repositories on GitHub Free | 1 GB per site (the build is 4.2 MB); 100 GB a month bandwidth (a soft limit) |
| Server | None. `server.cjs` only serves `dist/` locally for `npm start` and is never deployed | — | — |
| User data | IndexedDB and localStorage on the device (`src/storage/db.ts`) | The user's device | Browser storage |
| Backup | Drive `appDataFolder`, scope `drive.appdata` (`src/services/gmailSync.ts`) | The user's own Drive storage | `drive.appdata` is a **non-sensitive** scope |
| Sign-in | Google Identity Services token flow with `openid email profile` (`src/auth/oauthCore.ts`) | Free | Non-sensitive scopes |
| Gmail scan | Gmail REST API, called straight from the browser (`src/services/gmailScanCore.ts`) | Free on Google's Standard Tier | **Restricted** scope, per-user rate limit (section 2.2) |
| Airport and airline catalogues | OurAirports (`davidmegginson.github.io`) and OpenFlights (`raw.githubusercontent.com`), cached for 14 days (`src/data/catalogSync.ts`) | Free third-party files | Curated catalogues are bundled, so the app still works without them |
| Fonts and icons | Bundled with the app | — | — |

**Bandwidth in practice:** a first visit downloads about 2.5 MB (I measured the gzip size of the 23 files the service worker precaches; GitHub Pages serves them gzipped). Repeat visits come from the service worker cache. 100 GB a month is therefore room for roughly **40,000 new installs a month** before GitHub might ask you to cut usage.

**Live state today:** the app answers at `https://rounakzeon.github.io/stubatlas/` (`/aerolog/` forwards there). Since 19 December 2026 the domain root `https://rounakzeon.github.io/` serves StubAtlas's home page from the `rounakzeon.github.io` repository. The Search Console check that Google needs has not been done yet (section 4, Phase 2).

---

## 2. Research findings

### 2.1 GitHub Pages is free here, within these rules

From GitHub's docs (read from the source of docs.github.com):

- "GitHub Pages is available in public repositories with GitHub Free…"
- "Published GitHub Pages sites may be no larger than 1 GB." "…a *soft* bandwidth limit of 100 GB per month." "…a *soft* limit of 10 builds per hour. This limit does not apply if you build and publish your site with a custom GitHub Actions workflow." StubAtlas uses such a workflow.
- If a site goes over: "we may not be able to serve your site, or you may receive a polite email from GitHub Support suggesting strategies for reducing your site's impact…"
- Use limit: Pages "is not intended for or allowed to be used as a free web-hosting service to run your online business, e-commerce site, or any other website that is primarily directed at either facilitating commercial transactions or providing commercial software as a service (SaaS)."

**What this means:** keep StubAtlas free and non-commercial, and GitHub Pages is a sound zero-cost home. If you ever charge for StubAtlas, you would need another host.

### 2.2 Gmail and Drive API usage stays free, even under Google's new pricing

Google is rolling out usage tiers for the Gmail, Drive and Calendar APIs ("Usage tiers and quotas" page):

- **Standard Tier** "is available at no cost… with no Google Cloud Billing account or credit card required." "Usage on the Standard Tier never produces a charge on a Google Cloud bill." Above the limits, "the API or MCP server throttles requests until the quota window resets."
- Charges only exist on the **Scaled Tier**, and "Enrolling requires linking a Google Cloud Billing account." Billing starts on **1 April 2027** for projects that enroll.
- The 5,000-requests-a-day cap applies to Google's MCP servers. For the REST API that StubAtlas calls: "REST API projects operating under standard limits keep running as they do today."

**Rule that makes StubAtlas's Google bill impossible:** never link a billing account to StubAtlas's Cloud project and never enroll it in the Scaled Tier. The worst case is then slower scans, not a bill.

The Gmail API rate limits ("Gmail API and MCP server quotas" page):

| Limit | Value |
| --- | --- |
| Per minute per project | 1,200,000 quota units |
| Per minute per user per project | 6,000 quota units |
| `messages.list` | 5 units |
| `messages.get` | 20 units, or 60 when format is full, raw or html (StubAtlas uses `format=full`) |
| `messages.attachments.get` | 20 units |

**What this means:** one user can read about **100 emails a minute** (6,000 ÷ 60). A scan of 2,000 flight emails takes about 20 minutes. The whole app can read about 20,000 emails a minute across everyone.

`src/services/gmailScanCore.ts` runs 10 downloads at once and assumes "Gmail allows ~50 message reads/second per user". Under these limits it will hit rate-limit errors. The existing retry with backoff (`src/services/gmailSync.ts`) copes, but pacing the requests would make scans smoother. Google says "Existing active projects between November 2025 and April 2026 maintained prior quotas". This repository started on 30 November 2026, so the project very likely has the new limits. **Cloud Console → Gmail API → Quotas & System Limits** shows the real figure.

### 2.3 Sign-in already works for any Google account

From "Manage App Audience": for apps that request only "name, email address, and user profile (through the userinfo.email, userinfo.profile, openid scopes…), your users do not need to be in the trusted user list, they will not see a warning message, and their authorizations will not expire after 7 days." Once the project is **In production**, it "is available to any user with a Google Account."

StubAtlas asks for Gmail separately, after sign-in, so sign-in itself is not held back by Gmail's rules.

### 2.4 Gmail access: the rules and where the cost hides

**No smaller Gmail permission helps.** Google's Gmail scope list puts `gmail.readonly` **and** `gmail.metadata` (headers only) under *Restricted scopes*. The only *sensitive* (not restricted) way to read mail is the Gmail add-on scopes, such as `gmail.addons.current.message.readonly`, which work only while an add-on is open.

**StubAtlas's use is one Google explicitly approves.** From the Gmail section of Google's *Google Workspace user data and developer policy*: "Applications that use information from emails to provide reporting or monitoring services for the benefit of users that improve the email experience (such as applications that automate travel itineraries or track flights or package delivery statuses)."

**Before verification:**
- "…the unverified app screen will be displayed before the consent screen, and your app will be limited to 100 new users until it is verified."
- "The user cap applies over the entire lifetime of the project, and it cannot be reset or changed."
- The FAQ adds that an exhausted cap "might… cause Google sign-in to be disabled".
- If verification is rejected: "users' access to the unapproved sensitive or restricted scopes in the app via OAuth will no longer work."

**How long it takes:** the FAQ estimates brand verification at "2-3 Business days" and restricted scope verification at "6 weeks".

**The security assessment: Google's pages disagree.**

| Google page | What it says |
| --- | --- |
| Restricted scope verification (developers.google.com) | "If you store or transmit restricted scope data on servers, then you need to complete a security assessment." "Every app that requests access to Google users' restricted data and has the ability to access data from or through a third-party server must go through a security assessment…" |
| Gmail API scopes page | "If you store restricted scope data on servers (or transmit), then you must go through a security assessment." |
| Security Assessment (support.google.com) | "…applications requesting access to restricted scopes must undergo an annual security assessment." It names no server condition. |
| API Services User Data Policy, last updated 15 February 2024 | "Depending on the API being accessed and number of user grants or users, applications must pass an annual security assessment…" |
| Google Workspace user data and developer policy | "Required security measures for Restricted Scopes also include following the Cloud Application Security Assessment (CASA)." "…depending on the API being accessed and number of user grants or users, we may also require… a periodic security assessment…" |

Older copies of the User Data Policy, still quoted on forums, said that "local client applications that only allow user-configured transmissions of Restricted Scope data from the device may be exempt". **That sentence is not in the current policy.** Don't rely on it.

**What this means:** StubAtlas has a strong case. Gmail data goes from Google's API straight into the user's browser and never reaches a server, so the "server" wording in the first two rows does not fit it. But two other official pages make the assessment depend on the scope and the number of users, not on servers. **Only Google decides, and it may change its mind as user numbers grow.**

**What it would cost if required:**
- Google's FAQ: "Google does not charge the developer any fees for security assessment… The cost for such a service is agreed on between the developer and the assessor." The restricted scope page says it recurs "at least every 12 months".
- The same FAQ mentions a "free tier 2 assessment" for apps "in scope" for it, without saying which apps qualify. The App Defense Alliance's own pages mark the CASA self-scanning process as **deprecated**.
- Lab prices: TAC Security's pages (seen through search results, not opened) list Tier 2 plans from about **US$540 a year**, with higher figures elsewhere. They conflict, so treat them as rough.

**Google's security measures for restricted scopes** include "Using an industry accepted encryption standard to encrypt user data that is: Stored on portable devices…" and "Keeping user data and credentials, specifically tokens such as OAuth access and refresh tokens, encrypted at rest." Before Phase 2, StubAtlas kept access tokens as plain JSON in `sessionStorage` (`src/auth/googleAuth.ts`) and flights, settings and the scan cache unencrypted in IndexedDB and localStorage (`src/storage/db.ts`). Phase 2 encrypts all of them with AES-GCM and a non-extractable key (`src/storage/vault.ts`); only the signed-in account's name, email and picture link stay plain, because start-up reads them. It is unclear whether a reviewer applies these lines to browser storage on the user's own phone.

### 2.5 Home page and domain rules

From "Verification requirements" and "Brand verification":

- "The homepage must be hosted on a verified domain you own."
- "The homepage must describe your app's functionality to its users. Your homepage can not be only a login page."
- "The Privacy Policy should be hosted within the domain that hosts your homepage."
- The Authorized domains list must hold "the top private domains" used in the home page, policy and redirect URIs.
- Ownership is checked in Search Console, by "an account listed as a project owner or editor".

`github.io` is on the Public Suffix List, so `rounakzeon.github.io` counts as its own top private domain. It can only be verified with Search Console's **URL prefix** method and an HTML file. Developers report mixed results with `github.io` home pages on Google's developer forum ("…not registered to you" even after verifying). One forum reply says the verified URL prefix must match the home page URL exactly. None of this is official.

**Two zero-cost problems in the current setup:**
1. StubAtlas's page at `/aerolog/` opens on a sign-in dialog with one line of description. That reads like "only a login page".
2. `docs/root-site/index.html` redirects straight to `/aerolog/`, so the domain root is not a real home page either.

Phase 2 fixes both without moving the app.

If Google still refuses `github.io`, the documented fallback is a custom domain, which costs a yearly registration fee. Free subdomain services that are also on the Public Suffix List exist (I checked `js.org`, `is-a.dev` and `eu.org` in the list). I found no evidence either way about whether Google accepts them.

### 2.6 Personal mode: a free Gmail key for each user

From "Manage App Audience" and the Google Auth Platform setup page:

- "Projects configured with a user type of Personal limit authorization requests exclusively to the single Google Account that created the application."
- "Personal mode apps do not require OAuth app verification, are not subject to the OAuth user cap or 7-day test user token expiration, and do not display the unverified app screen."
- On the onboarding page (`console.cloud.google.com/auth/overview/personal`) you "Choose the platform for your OAuth client (Web application, Android, iOS, or Desktop app)".
- Personal mode "cannot be switched to External or Internal" later.
- Workspace (work or school) accounts may still need their administrator to allow restricted Gmail access.

**What this means:** if each user creates their own Personal mode Web client and pastes its Client ID into StubAtlas, Gmail scanning runs under *their* project. Nobody needs verification, no cap applies, there is no warning screen, and nobody pays. The Standard Tier needs no billing account on their side either. The cost is about ten minutes of Cloud Console setup, which suits enthusiasts better than everyone.

Google describes Personal mode as being "for your own use". A person using their own key with StubAtlas fits that reading, but Google has not addressed this exact case.

### 2.7 Google Takeout: Gmail export with no Google permission at all

From Google's "How to download your Google data" page:

- "When you export your mail from Gmail, each message's labels are preserved in a special X-Gmail-Labels header…"
- "Unfortunately at this time, we don't support timeframe exports."
- "…this process could take from a few minutes to a few days. Most people get the link to their archive the same day…"
- "Your archive expires in about 7 days." Google recommends downloading on a desktop computer.

Gmail Community threads describe exporting only chosen labels (Takeout → Gmail → "All mail data included" → pick labels). Users can therefore label their flight emails, export just that label as MBOX, and import it. **StubAtlas cannot use such a file well today:**

- The file upload in `src/main.ts` (the `emlFileInput` handler) passes each `.eml` or `.mbox` file to `parseEmailText` as one raw text blob (`src/parsers/emailParser.ts`).
- Base64 or quoted-printable bodies, multipart messages and PDF tickets attached inside an email are not decoded.
- A large `.mbox` is read whole with `file.text()`, which can run out of memory on a big export.

---

## 3. Options considered

| Option | Cost to you | Effort for users | Verdict |
| --- | --- | --- | --- |
| **A. Shared, verified Gmail access** (today's design) | $0 if Google waives the assessment, else a lab fee every year | One tap | **Try it** (Phase 2); keep only if it stays $0 |
| **B. Personal mode key per user** | $0 | About 10 minutes, once | **The fallback** if A would cost money (Phase 3) |
| **C. Import Takeout MBOX, `.eml` and PDF** | $0 | Export, wait, upload | **Build it now** (Phase 1); works for everyone whatever Google decides |
| D. Testing mode with listed test users | $0 | Developer adds each person by email; Gmail consent expires every 7 days | Rejected: 100 named people is not "anyone" |
| E. Your own server, or forwarding emails to a server | Hosting costs, and a security assessment becomes certain | Low | Rejected: costs money and breaks the "no server" promise |
| F. IMAP | Needs a server | — | Rejected: browsers can't open IMAP connections, and Gmail IMAP needs `https://mail.google.com/`, which is restricted too |
| G. Gmail add-on (sensitive scope) | Sensitive-scope review, no assessment | Opens each email, then taps | Not recommended: a separate Apps Script product that reads only the open email, with no simple way to hand flights to the app on the device |

---

## 4. Recommended plan

### Phase 0: lock in zero cost (Cloud Console, about 15 minutes, no code)

1. **Billing:** make sure no billing account is linked to the project that owns client `543704686126-…`, and don't enroll in the Scaled Tier. This alone makes a Google Cloud bill impossible.
2. **Quotas:** check **Gmail API → Quotas & System Limits** for the per-user figure (section 2.2).
3. **User cap:** check **Audience → OAuth user cap**. Each new account that allows Gmail while the app is unverified uses one of 100 slots for the life of the project. Until verification is through, don't advertise Gmail scanning widely.
4. **Publishing status:** set **Audience → Publishing status** to **In production**, so any Google account can sign in (section 2.3).
5. **Pages source:** keep **Settings → Pages → Source** on **GitHub Actions**. The deploy workflow already tries to set it.

### Phase 1: make StubAtlas complete without Gmail access (code, $0)

**Status: done on 19 December 2026** (`src/parsers/mimeMessage.ts`, `src/parsers/mboxReader.ts`, `src/services/fileImport.ts`, `src/services/gmailRateLimit.ts`; plan in `docs/superpowers/plans/2026-12-19-phase-1-import-without-gmail.md`).

1. ✅ **Real `.eml` reading:** decode MIME properly (multipart, base64, quoted-printable, character sets, attached PDFs and `.ics` files). Reuse the part-walking logic already written for Gmail's API in `src/services/gmailMessage.ts`.
2. ✅ **Streaming `.mbox` import for Takeout:** read the file in chunks (`File.stream()`), split it into messages, and parse them one by one with progress and the existing duplicate checks. Optionally accept the `.tgz` archive directly (`DecompressionStream('gzip')` plus a small tar reader). *Not done: the optional archive reading. Choosing a `.zip` or `.tgz` shows a message to open it and choose the `.mbox` inside.*
3. ✅ **"Find flights without connecting Gmail" guide in the app:** search Gmail for flight emails, apply a label, export that label in Takeout, then upload here.
4. ✅ **Graceful fallback:** when the Gmail consent fails (cap reached, app unverified or rejected), show this import path instead of a dead end. The Gmail permission step also offers **Import a Gmail export instead**.
5. ✅ **Pace Gmail scans** to the per-user quota (section 2.2) instead of relying on retries. Scans start at full speed and, after the first rate limit, pace themselves to 5,400 units a minute (90% of 6,000).

After Phase 1, the promise "anyone can sign in and use StubAtlas" no longer depends on Google's Gmail decision.

### Phase 2: apply for shared Gmail access ($0 unless Google requires the paid assessment)

**Status: code done on 19 December 2026** (home page `docs/root-site/index.html` with screenshots in `public/home/`; encryption `src/storage/vault.ts`; policies in each page's `<meta>` tag, checked at build; scan report `docs/security-scan-2026-12-19.md`; plan in `docs/superpowers/plans/2026-12-19-phase-2-verification-readiness.md`). The root site is published. **Still yours:** verify it in Search Console, set Branding, and submit (items 1 and 2; `docs/publishing.md` sections 2–4).

1. ✅ (page written; publishing it is yours) **Home page that passes Google's rules:** turn the `rounakzeon.github.io` root site into a real home page instead of a redirect. It should say what StubAtlas does, show a couple of screenshots, and link to the Privacy Policy, the Terms of Service and an "Open StubAtlas" button. Use `https://rounakzeon.github.io/` as the **Application home page** in Branding. The verified Search Console property and the home page then match exactly, and the policy stays on the same domain (`/aerolog/privacy.html`). The app itself doesn't move, so the OAuth origins, redirect URI and installed apps are unaffected. `docs/publishing.md` section 3 has the repository and Search Console steps. Update its "Application home page" value and the demo-video script to match.
2. **Brand verification, then data access verification**, with the scope justifications already written in `docs/publishing.md` section 4. In the submission, cite the "from or through a third-party server" wording. State that StubAtlas has no server and that GitHub Pages serves only the app's code, never Gmail data. Ask for a written answer on whether the security assessment applies.
3. **Low-cost hardening before submitting**, which also prepares for an assessment if one is asked for:
   - ✅ Encrypt the stored flight data, the scan cache and the per-tab tokens with Web Crypto (AES-GCM, with a non-extractable key kept in IndexedDB). This answers the "encrypted at rest" measures in section 2.4.
   - ✅ Run a free dynamic scan (OWASP ZAP) and a free static scan against the live site, and fix any high findings. The App Defense Alliance lists both kinds of tools for CASA Tier 2. *Done with Wapiti instead of ZAP, which could not be downloaded where the work was done: no high findings, three smaller ones fixed. The report gives the free ZAP command to run yourself.*
   - ✅ Consider removing `'unsafe-inline'` from `script-src` in the Content Security Policy (`index.html`), the kind of thing automated scanners report. *Removed; the one inline script is allowed by its hash. `style-src` keeps `'unsafe-inline'` because D3 sets style attributes.*
4. **Outcomes:**
   - *Approved, no assessment:* done, at $0. Google re-checks compliance every year.
   - *Assessment required:* go to Phase 3, unless you decide to pay.
   - *Rejected:* go to Phase 3.

### Phase 3: if the shared Gmail access would cost money ($0)

**Status: code done on 19 December 2026** (`src/auth/gmailAccess.ts`, the guide `ownKeyModal` in `index.html`; plan in `docs/superpowers/plans/2026-12-19-phase-3-own-google-key.md`). Anyone signed in can already use their own key. The shared Gmail access stays on until you set the `SHARED_GMAIL` repository variable to `off`; `docs/publishing.md` section 5 has the steps, in order. **Still yours, if Google's answer calls for it:** the switch and item 1.

1. Remove `gmail.readonly` from the shared project's **Data access**. The shared project then holds only non-sensitive scopes (sign-in, `drive.appdata`), needs only brand verification, and has no cap or assessment.
2. ✅ Add **Settings → Gmail scanning → Use my own Google key**:
   - A step-by-step guide links to the Personal mode page. The user creates a Web application client, adds `https://rounakzeon.github.io` as an Authorized JavaScript origin (and the `oauth-callback.html` redirect URI for the installed app), turns on the Gmail API, and pastes the Client ID into StubAtlas.
   - StubAtlas keeps that Client ID on the device. It is public, and the client secret is never needed for the browser flow.
   - StubAtlas uses that ID only for Gmail requests and checks Google's `tokeninfo` reply against it. *Done: each request names its client, the pending request keeps it for the installed app's redirect, and `verifyToken` checks against it. The key is stored encrypted, per account; another Gmail account never uses it. A pasted client secret is refused.*
   - *Done as well: the `SHARED_GMAIL=off` build switch, which stops offering Gmail through the shared client (no Gmail step after sign-in; the Scan tab offers the own key or a Gmail export).*
3. ✅ Keep the Takeout import (Phase 1) as the easy path for people who won't touch Cloud Console. The own-key guide and the Scan tab both offer it.

### Ongoing

- Watch the GitHub Pages bandwidth (about 40,000 new installs a month). If you outgrow it, move to another free static host or put a free CDN in front, as GitHub's own docs suggest.
- Re-read Google's tier pages before 1 April 2027, when Standard Tier limits are enforced across all projects.
- Never add a server that touches Gmail data, and never link billing to the project.

---

## 5. Decisions for you

1. **If Google requires a paid security assessment:** pay the lab every year, or switch Gmail to Personal mode keys (Phase 3)? **Recommendation: Personal mode.** It is the only option that keeps your cost at zero for good, because Google says the assessment level can rise as users grow.
2. **If Google rejects the `github.io` home page:** try a free subdomain service (acceptance unknown) or buy a domain (a small yearly fee)? Phase 3 works on `github.io` either way, because Personal mode needs no verification.

## 6. Not verified, so check before relying on it

- Whether Google will require the assessment for StubAtlas. Only Google's review answers this.
- Assessment lab prices. They come from vendor pages seen through search results, and the figures conflict.
- Whether `github.io`, or a free subdomain, passes Google's home page ownership check. The evidence is forum reports only.
- That Google's sign-in popup works with a user's Personal mode Web client and JavaScript origin. The app's side was checked with Google's replies simulated, but not with a real Personal mode key. The guide turns on the Gmail API with the separate enable link from Google's Gmail quickstart, not a pre-filled Personal mode link (Google's page mentions such links without giving their format).
- The exact error Gmail returns when the Gmail API is off for a project. StubAtlas treats any 403 that is not a rate limit as "turn on the Gmail API" for a person's own key.
- Exporting only chosen labels in Takeout. Gmail Community threads describe it; Google's help page doesn't spell it out.
- The Gmail per-user quota of StubAtlas's own Cloud project (check in the console).

## Sources

Google:
- [Restricted scope verification](https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification)
- [Brand verification](https://developers.google.com/identity/protocols/oauth2/production-readiness/brand-verification)
- [OAuth verification FAQ](https://support.google.com/cloud/answer/13463817)
- [Security Assessment](https://support.google.com/cloud/answer/13465431)
- [Verification requirements](https://support.google.com/cloud/answer/13464321)
- [Unverified apps](https://support.google.com/cloud/answer/7454865)
- [Manage App Audience](https://support.google.com/cloud/answer/15549945)
- [Google Auth Platform setup and Personal mode](https://support.google.com/cloud/answer/15544987)
- [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy)
- [Google Workspace user data and developer policy](https://developers.google.com/workspace/gmail/api/policy)
- [Gmail API scopes](https://developers.google.com/workspace/gmail/api/auth/scopes)
- [Gmail API quotas](https://developers.google.com/workspace/gmail/api/reference/quota)
- [Usage tiers for Workspace APIs](https://developers.google.com/workspace/guides/quota-usage-tiers)
- [Drive API scopes](https://developers.google.com/workspace/drive/api/guides/api-specific-auth)
- [How to download your Google data (Takeout)](https://support.google.com/accounts/answer/3024190)

GitHub:
- [GitHub Pages limits](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits) (read from its source, [github/docs](https://github.com/github/docs/blob/main/content/pages/getting-started-with-github-pages/github-pages-limits.md))
- [What is GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages)

Other:
- [Public Suffix List](https://github.com/publicsuffix/list/blob/main/public_suffix_list.dat)
- [App Defense Alliance, CASA Tier 2](https://appdefensealliance.dev/casa/tier-2/tier2-overview) (via search results)
- [TAC Security CASA](https://tacsecurity.com/google-casa-cloud-application-security-assessment/) (via search results)
- Google Developer forum threads: [client-only Gmail app and the assessment](https://discuss.google.dev/t/restricted-gmail-scope-in-a-client-only-app-is-a-security-assessment-required/404126) and [github.io home page "not registered to you"](https://discuss.google.dev/t/oauth-verification-stuck-homepage-website-is-not-registered-to-you-despite-search-console-verification-github-io-no-trust-safety-email-received/422342) (via search results)
