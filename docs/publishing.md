# Publishing StubAtlas for everyone

This checklist covers what Google needs before any Google user can sign in to StubAtlas and allow Gmail access. The pages and app changes are already in this repository. The remaining steps are done once, by the app's owner, in Google Cloud Console and Search Console.

| What | Where | Status |
| --- | --- | --- |
| Public home page with links to the app, the policy and the terms | [`docs/root-site/index.html`](root-site/index.html) → `https://rounakzeon.github.io/` | Done: live from the [`rounakzeon.github.io`](https://github.com/rounakzeon/rounakzeon.github.io) repository (section 3, part A) |
| Privacy Policy, with Google's Limited Use disclosure | [`privacy.html`](../privacy.html) → `https://rounakzeon.github.io/stubatlas/privacy.html` | Done |
| Terms of Service | [`terms.html`](../terms.html) → `https://rounakzeon.github.io/stubatlas/terms.html` | Done |
| Third-party licences (generated at build) | `https://rounakzeon.github.io/stubatlas/third-party-licenses.txt` | Done |
| Consent before sign-up ("By continuing, you agree…") and a link from the Gmail permission screen | Welcome screen | Done |
| Withdraw Gmail permission, delete data, revoke access | Settings → Turn off Gmail access / Sign out (and delete) / Manage access in your Google Account | Done |
| No third-party trackers or font services | Fonts ship with the app; strict Content Security Policy | Done |
| Data encrypted on the device; free security scans | [`src/storage/vault.ts`](../src/storage/vault.ts), [`security-scan-2026-12-19.md`](security-scan-2026-12-19.md) | Done |
| Gmail with each person's own free Google key, and a switch to stop offering StubAtlas's own Gmail access | Settings → Use my own Google key; the `SHARED_GMAIL` repository variable | Done. The switch stays off until you need it (section 5) |
| New name and address in Google's settings: app name StubAtlas, links and redirect URI under `/stubatlas/` | Google Cloud Console (section 2, "Renaming the app") | Redirect URI, app name and links done; **Verify Branding** and **Publish branding** from 21 December 2026: **Owner** |
| Google Auth platform: Branding, Audience, Data access | Google Cloud Console | Branding filled in; Audience and Data access: **Owner** |
| Domain ownership: the root, `https://rounakzeon.github.io/`, verified in Search Console and used as the Branding home page | Google Search Console (section 3, parts B–C) | Done (verified on 20 December 2026). Keep `google7a59c73f0d97ac57.html` in the root repository |
| Verification for Gmail access (restricted scope) | Google Cloud Console → Verification centre | **Owner** |

## 1. What works before Google verifies the app

- **Sign-in** (name, email, profile picture) uses non-sensitive permissions. Once **Audience → Publishing status** is **In production**, any Google user can sign up. Google's *Manage App Audience* page says sign-in that asks only for name, email and profile works for anyone even while the app is **Testing**; Gmail access in Testing works only for the test users you list, and their consent expires after 7 days.
- **Drive backup** (`drive.appdata`, StubAtlas's own hidden folder) is non-sensitive too.
- **Gmail** (`gmail.readonly`) is a *restricted* permission. Until the app is verified, people see Google's "Google hasn't verified this app" screen before they can allow it, and no more than 100 Google accounts can ever grant it. Uploading `.eml` and PDF files works for everyone without Gmail access.
- **Gmail with a person's own Google key** works for everyone now, with no verification and no limit: **Settings → Use my own Google key** guides them through making a free Personal mode key in their own Google Cloud account (section 5).

## 2. Google Auth platform settings

In [Google Cloud Console](https://console.cloud.google.com/auth/overview), open the project that owns the OAuth client `543704686126-….apps.googleusercontent.com`.

**Branding**

| Field | Value |
| --- | --- |
| App name | `StubAtlas` (it must match the name on the home page and in the policy) |
| User support email | an address you are happy to show users |
| App logo (optional) | [`docs/brand/stubatlas-logo-120.png`](brand/stubatlas-logo-120.png), 120 × 120 px. A logo makes Google check your brand before it is shown, so you can add it later. |
| Application home page | `https://rounakzeon.github.io/` (the root site from section 3, which matches the verified Search Console property exactly) |
| Application privacy policy link | `https://rounakzeon.github.io/stubatlas/privacy.html` |
| Application terms of service link | `https://rounakzeon.github.io/stubatlas/terms.html` |
| Authorized domains | `rounakzeon.github.io` |
| Developer contact information | your email address (only Google sees it) |

**Renaming the app (AeroLog → StubAtlas).** Google shows the Branding app name on its sign-in and consent screens, and brand verification checks that it matches the home page and the Privacy Policy, which now say StubAtlas. Google's [Brand verification](https://developers.google.com/identity/protocols/oauth2/production-readiness/brand-verification) page says:
- "Branding modifications are not permitted while verification is in progress. To make branding changes, you must first cancel any ongoing verification by clicking the Cancel button."
- "Any changes you make are saved as Draft Branding. Click the Verify Branding button to start the evaluation process." When it passes, "Click the Publish branding button to make the new branding live."
- "Compliant verification results are valid for 7 days. If you don't publish within that timeframe, the status will change to Need to re-verify".

So: if a verification is in progress, cancel it first. Set **App name** to `StubAtlas`, click **Verify Branding**, then **Publish branding** within 7 days, and only then submit (or resubmit) the Gmail verification. Until you publish, Google's screens still say AeroLog while the app says StubAtlas.

**The new address.** The repository was renamed from `aerolog` to `stubatlas` on 19 December 2026, so the app moved from `https://rounakzeon.github.io/aerolog/` to `https://rounakzeon.github.io/stubatlas/`. Two settings follow it:
- **Clients → your Web client → Authorized redirect URIs:** add `https://rounakzeon.github.io/stubatlas/oauth-callback.html` and save (done on 19 December 2026). Sign-in in a browser tab uses Google's own popup, which needs only the JavaScript origin (unchanged), so it keeps working. Sign-in from the installed home-screen app, and the app's own popup when Google's script can't load, fail with `redirect_uri_mismatch` until you add it. You can remove the old `/aerolog/` URI once the new one works.
- **Branding:** the privacy policy and terms links are now under `/stubatlas/` (the table above). Change them in the same draft as the app name. The **home page stays `https://rounakzeon.github.io/`**, the root site: don't change it to `/stubatlas/`. Google checks the home page against your Search Console properties, and only the root is set up to be verified there (section 3).

The old address keeps working for people who have it: section 7.

**Audience:** User type **External**; Publishing status **In production**.

**Data access:** add exactly these scopes, and nothing else:
`openid`, `.../auth/userinfo.email`, `.../auth/userinfo.profile`, `.../auth/gmail.readonly`, `.../auth/drive.appdata`.

**Clients → your Web client**
- Authorized JavaScript origins: `https://rounakzeon.github.io`
- Authorized redirect URIs: `https://rounakzeon.github.io/stubatlas/oauth-callback.html`, which is needed for sign-in from the installed home-screen app.

`scripts/setup-google-signin.sh` prints these values for whichever address you deploy to.

## 3. Prove you own the domain

Without this step, Google stops the app with:

> The website of your home page URL "https://rounakzeon.github.io/aerolog/" is not registered to you.

or, after the move, the same message for `https://rounakzeon.github.io/stubatlas/`, followed by "Verify ownership of your home page, then wait 24 hours before retrying to allow our systems to update." Both mean the same thing: the Branding home page isn't covered by a Search Console property that you own. The fix is parts B and C below: verify the root, `https://rounakzeon.github.io/`, and make that root the Branding home page.

Google checks that a Google account which is an **Owner or Editor of the Cloud project** has verified the home page's domain in [Search Console](https://search.google.com/search-console).

`github.io` is on the Public Suffix List, so your domain is `rounakzeon.github.io` itself, and Google wants its root, `https://rounakzeon.github.io/`, verified. That root is not served by this repository: a project site like this one only ever appears under `/stubatlas/`. The root comes from a separate repository named exactly **`rounakzeon.github.io`**. That repository now exists and serves the home page (part A is done), so parts B and C remain.

Everything below happens in the browser and takes about ten minutes.

**A. Create the root site** (done on 19 December 2026; repeat step 2 whenever `docs/root-site/index.html` changes)
1. Open [github.com/new](https://github.com/new). Repository name: `rounakzeon.github.io` (exactly). Visibility: **Public**. Tick **Add a README file**. Click **Create repository**.
2. In the new repository click **Add file → Create new file**, name it `index.html`, paste the contents of [`docs/root-site/index.html`](root-site/index.html), and commit. This is StubAtlas's home page: it says what the app does, shows screenshots, explains each Google permission, and links to **Open StubAtlas**, the Privacy Policy and the Terms. Its logo and screenshots load from `/stubatlas/`, so they stay current with this repository. When that file changes here, copy it again. The repository also holds `404.html` and `aerolog/sw.js` from [`docs/root-site/`](root-site/), which keep the old address working (section 7).
3. Open **Settings → Pages**. If it doesn't already say *Your site is live at https://rounakzeon.github.io/*, set **Source** to **Deploy from a branch**, branch **main**, folder **/ (root)**, and save. Wait for the site to come up (a minute or two).

Don't create a folder named `stubatlas` in that repository: it would hide this app's address.

**B. Verify it in Search Console**

Sign in with the **same Google account that owns the Cloud project**, or one that is an Owner or Editor in it (**IAM & Admin → IAM**).

4. In [Search Console](https://search.google.com/search-console), **Add property → URL prefix** → `https://rounakzeon.github.io/` (the root, not `/stubatlas/`). Don't choose **Domain**: that needs DNS records, which you can't add to `github.io`.
5. Choose **HTML file** and download the `google….html` file. Don't rename it or change its contents.
6. In the `rounakzeon.github.io` repository click **Add file → Upload files**, upload that file to the root, and commit.
7. When `https://rounakzeon.github.io/google….html` opens in your browser, go back to Search Console and click **Verify**. Keep the file there for good: Google checks it again from time to time.

**C. Tell Google Cloud**

8. Back in **Google Auth platform → Branding**, check that **Authorized domains** lists `rounakzeon.github.io` and set the home page to `https://rounakzeon.github.io/`, then **Save**.
9. In **Verification centre**, run the check again or resubmit. If you verified with a different Google account, add that account as an Owner or Editor of the Cloud project first, or add the Cloud project's owner as an **Owner** of the Search Console property (**Settings → Users and permissions**).

Google's own message says to "wait 24 hours before retrying to allow our systems to update". So after you click **Verify** in Search Console and change the home page, wait a full day before you run the Branding check again. If the error is still there after that, check that the Search Console property is exactly `https://rounakzeon.github.io/` and that the account that verified it is an Owner or Editor of the Cloud project.

When you retry, Google first shows a **Branding verification issues** dialog listing *"Issues found from the previous verification attempt"*. That is the old result, not a new check: the same "not registered to you" line appears there even for `https://rounakzeon.github.io/` if the earlier attempt ran before the Search Console verification. Once the 24 hours are up, choose **I have fixed the issues** and **Proceed**. Keep **I believe the issues found are incorrect** for the case where a re-check made more than 24 hours after verification still fails with the right account.

**If Google won't accept a `github.io` address.** Google's guidance discourages home pages on shared hosting platforms. Reviewers may also reject a `github.io` home page for restricted-scope (Gmail) verification even after the domain is verified. In that case use a **custom domain** (for example `stubatlas.app`):
1. Set it in this repository's Settings → Pages → Custom domain.
2. Verify it in Search Console with a DNS TXT record.
3. Update the client's origin and redirect URI, the Branding URLs, and the addresses in `privacy.html` and `terms.html`.

The app itself needs no code changes for a custom domain.

## 4. Verification for Gmail access

In **Verification centre**, submit the app. You will be asked for the following.

**Why each scope is needed** (you can paste this):

> **gmail.readonly** — StubAtlas is a personal flight log. When the user chooses "Allow & find my flights", StubAtlas searches their Gmail for airline booking confirmations, e-tickets and boarding passes. It reads those messages and their PDF attachments to extract flight details (airline, flight number, airports, dates and times, booking reference, seat) and shows them on a world map and in a flight log. The messages are read and processed entirely in the user's browser. StubAtlas has no backend server and never stores, transmits or shares email content; only the extracted flight details are kept, on the user's device. Read access to message content is required because the flight details are in message bodies and attachments: `gmail.metadata` and `gmail.labels` cannot read them, and no narrower scope can. StubAtlas never sends, modifies or deletes email.
>
> **drive.appdata** — optional backup. When the user taps Drive Backup, StubAtlas saves one file containing their flight log in its own hidden app-data folder in the user's Drive, and reads it back when they tap Drive Restore. It cannot see any other Drive files.

**A demo video** (YouTube, unlisted, in English) that shows:
1. the home page at `https://rounakzeon.github.io/`, with its Privacy Policy and Terms links, then **Open StubAtlas**;
2. clicking **Continue with Google**, with the Google window's address bar visible, including `client_id=543704686126-…`;
3. signing in, the "Find your flights in Gmail?" screen, then **Allow & find my flights** and Google's consent screen listing read-only Gmail access;
4. the scan running and a flight appearing, next to the email it came from;
5. **Settings → Turn off Gmail access**, **Sign out** with "Also delete this account's flights", and StubAtlas listed under [Google Account → Third-party connections](https://myaccount.google.com/connections);
6. (optional) Drive Backup and Restore.

**The yearly security assessment.** Google's restricted-scope verification page ties the assessment to servers: "Every app that requests access to Google users' restricted data and has the ability to access data from or through a third-party server must go through a security assessment" and "If you store or transmit restricted scope data on servers, then you need to complete a security assessment." StubAtlas has no server. Say so in the form and ask for a written answer (you can paste this):

> StubAtlas has no server. Gmail data goes from Google's API over HTTPS straight to the user's browser and is processed there. It is never sent to, stored on or passed through any server run by the developer. GitHub Pages serves only the app's static code and never receives Gmail data. Extracted flight details stay on the user's device, encrypted at rest, unless the user saves a backup to their own Drive app-data folder. Could you confirm in writing whether the security assessment applies to StubAtlas?

Then list the security measures, which also answer Google's "encrypted at rest" requirements for restricted scopes:
- **Least privilege.** Gmail access is `gmail.readonly` only, asked for only after the user chooses to scan. Drive access is `drive.appdata` only.
- **Encrypted on the device.** Flights, settings, scan results and tokens are stored with AES-GCM 256, using a non-extractable Web Crypto key per browser profile (the Privacy Policy, section 5, says what that does and does not protect against).
- **Tokens.** Tokens are kept for the open tab only, checked with Google, and revoked at sign-out. There are no refresh tokens and no client secret.
- **Content Security Policy.** Every page has one. Scripts load only from the site and from Google's sign-in client; there is no `'unsafe-inline'` for scripts and no form posts.
- **Free scans.** A dynamic scan (Wapiti) and static scans (njsscan, ESLint no-unsanitized, recheck, npm audit) found nothing high. The three findings were fixed: [`security-scan-2026-12-19.md`](security-scan-2026-12-19.md).

Point to the "Google user data" section of the Privacy Policy as well. Google decides whether an assessment is still required. Google's own *Security Assessment* page states it for every app with restricted scopes, without the server condition, so plan for either answer: [`zero-cost-public-launch.md`](zero-cost-public-launch.md) compares the wording and gives a zero-cost fallback.

Verification usually takes a few weeks, and Google's reviewers reply by email to the developer contact address.

## 5. If Gmail access would cost money: switch to people's own keys

Phase 3 of [`zero-cost-public-launch.md`](zero-cost-public-launch.md). Do this only if Google requires the paid security assessment for StubAtlas's Gmail access, or rejects it.

Everyone can already use their own key: **Settings → Use my own Google key** (or **Set up my Google key** on the Scan tab) explains how to make a free Personal mode key in their own Google Cloud account and paste its Client ID. Gmail requests for that account then go through their key; Google needs no verification for it and applies no user limit. The guide's links and screen names come from Google's own pages: the [Personal mode onboarding page](https://console.cloud.google.com/auth/overview/personal) ([help](https://support.google.com/cloud/answer/15544987)), the Gmail API [enable link](https://console.cloud.google.com/apis/enableflow;apiid=gmail.googleapis.com) from Google's Gmail JavaScript quickstart, and the [Clients page](https://console.developers.google.com/auth/clients).

To stop offering StubAtlas's own Gmail access, in this order:
1. **Switch the app.** In this GitHub repository open **Settings → Secrets and variables → Actions → Variables**, add the repository variable `SHARED_GMAIL` with the value `off`, then run **Actions → Deploy StubAtlas to GitHub Pages → Run workflow**.
2. **Check the live app.** After signing in there is no "Find your flights in Gmail?" screen, and the Scan tab offers **Set up my Google key** and **Import a Gmail export**.
3. **Remove the permission from the project.** In Google Cloud Console → **Google Auth platform → Data access**, remove `…/auth/gmail.readonly` and save. What remains (sign-in and `drive.appdata`) is non-sensitive: Google needs only brand verification, with no user cap and no assessment.
4. **Tell Google.** If a Gmail verification request is open, reply to the reviewer that StubAtlas no longer asks for `gmail.readonly`, and keep the brand verification going. Section 4's Gmail text and demo-video steps 3–4 are then no longer needed.

People who allowed Gmail through StubAtlas before keep their flights. They can make their own key or import a Gmail export, and remove StubAtlas's old Gmail access under [Google Account → Third-party connections](https://myaccount.google.com/connections). To undo the switch, delete the variable (or set it to `on`) and run the workflow again.

Anyone who made their own key before the app moved to `/stubatlas/` and signs in from the installed home-screen app must add the new `oauth-callback.html` address to their key's Authorized redirect URIs. The guide in the app shows the address to use.

**Not tested with a real Google account:** the Personal mode screens themselves (no account was available where this was built; the app's side was checked with Google's replies simulated). Before you rely on it, follow the guide in the app once with your own account and correct the wording in `index.html` (`ownKeyModal`) if Google's screens differ.

## 6. Keeping the pages accurate

- If the app starts handling new data, uses a new Google permission or contacts a new service, update `privacy.html` (sections 2, 4 and 6) and the dates at the top before releasing it. A new use of Google data also needs new consent from users and may need re-verification.
- The pages name the publisher (the GitHub user `rounakzeon`) and give GitHub Issues as the contact. On 19 December 2026 the owner chose to keep GitHub Issues and publish no email address; if that changes, add the address to both pages. If you deploy your own copy of StubAtlas, put your own name, addresses and contact in both pages.

## 7. The old address (`/aerolog/`)

After a rename GitHub redirects everything about a repository "with the exception of project site URLs" ([Renaming a repository](https://docs.github.com/en/repositories/creating-and-managing-repositories/renaming-a-repository)), so on its own nothing would answer at `https://rounakzeon.github.io/aerolog/` any more. The `rounakzeon.github.io` repository now answers for it, with two files from [`docs/root-site/`](root-site/):
- **`404.html`.** GitHub Pages shows it for every missing address on the domain. Its script sends `/aerolog/…` to the same page under `/stubatlas/…`, keeping the query and `#` part. That covers bookmarks, shared links and the policy links Google may still have.
- **`aerolog/sw.js`.** Browsers that opened the old address keep serving their cached copy of the app until its service worker changes. This replacement worker deletes that copy, moves open windows to the new address and unregisters itself.

Saved flights carry over: browser storage belongs to the `rounakzeon.github.io` domain, not to the folder. An app installed on the home screen from the old address stays a separate install. It opens the new address, but people should install StubAtlas again from `https://rounakzeon.github.io/stubatlas/` and remove the old icon.

Keep both files for as long as people may still use the old address. Don't reuse the name `aerolog` for a new repository: GitHub says redirects to the renamed repository stop working if you do.
