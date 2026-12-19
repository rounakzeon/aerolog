# Publishing AeroLog for everyone

This checklist covers what Google needs before any Google user can sign in to AeroLog and allow Gmail access. The pages and app changes are already in this repository. The remaining steps are done once, by the app's owner, in Google Cloud Console and Search Console.

| What | Where | Status |
| --- | --- | --- |
| Public home page with links to the policy and terms | `https://rounakzeon.github.io/aerolog/` | Done |
| Privacy Policy, with Google's Limited Use disclosure | [`privacy.html`](../privacy.html) → `https://rounakzeon.github.io/aerolog/privacy.html` | Done |
| Terms of Service | [`terms.html`](../terms.html) → `https://rounakzeon.github.io/aerolog/terms.html` | Done |
| Third-party licences (generated at build) | `https://rounakzeon.github.io/aerolog/third-party-licenses.txt` | Done |
| Consent before sign-up ("By continuing, you agree…") and a link from the Gmail permission screen | Welcome screen | Done |
| Withdraw Gmail permission, delete data, revoke access | Settings → Turn off Gmail access / Sign out (and delete) / Manage access in your Google Account | Done |
| No third-party trackers or font services | Fonts ship with the app; strict Content Security Policy | Done |
| Google Auth platform: Branding, Audience, Data access | Google Cloud Console | **Owner** |
| Domain ownership | Google Search Console | **Owner** |
| Verification for Gmail access (restricted scope) | Google Cloud Console → Verification centre | **Owner** |

## 1. What works before Google verifies the app

- **Sign-in** (name, email, profile picture) uses non-sensitive permissions. Once **Audience → Publishing status** is **In production**, any Google user can sign up. Google's *Manage App Audience* page says sign-in that asks only for name, email and profile works for anyone even while the app is **Testing**; Gmail access in Testing works only for the test users you list, and their consent expires after 7 days.
- **Drive backup** (`drive.appdata`, AeroLog's own hidden folder) is non-sensitive too.
- **Gmail** (`gmail.readonly`) is a *restricted* permission. Until the app is verified, people see Google's "Google hasn't verified this app" screen before they can allow it, and no more than 100 Google accounts can ever grant it. Uploading `.eml` and PDF files works for everyone without Gmail access.

## 2. Google Auth platform settings

In [Google Cloud Console](https://console.cloud.google.com/auth/overview), open the project that owns the OAuth client `543704686126-….apps.googleusercontent.com`.

**Branding**

| Field | Value |
| --- | --- |
| App name | `AeroLog` (it must match the name on the home page and in the policy) |
| User support email | an address you are happy to show users |
| App logo (optional) | [`docs/brand/aerolog-logo-120.png`](brand/aerolog-logo-120.png), 120 × 120 px. A logo makes Google check your brand before it is shown, so you can add it later. |
| Application home page | `https://rounakzeon.github.io/aerolog/` |
| Application privacy policy link | `https://rounakzeon.github.io/aerolog/privacy.html` |
| Application terms of service link | `https://rounakzeon.github.io/aerolog/terms.html` |
| Authorized domains | `rounakzeon.github.io` |
| Developer contact information | your email address (only Google sees it) |

**Audience:** User type **External**; Publishing status **In production**.

**Data access:** add exactly these scopes, and nothing else:
`openid`, `.../auth/userinfo.email`, `.../auth/userinfo.profile`, `.../auth/gmail.readonly`, `.../auth/drive.appdata`.

**Clients → your Web client**
- Authorized JavaScript origins: `https://rounakzeon.github.io`
- Authorized redirect URIs: `https://rounakzeon.github.io/aerolog/oauth-callback.html`, which is needed for sign-in from the installed home-screen app.

`scripts/setup-google-signin.sh` prints these values for whichever address you deploy to.

## 3. Prove you own the domain

Without this step, Google stops the app with:

> The website of your home page URL "https://rounakzeon.github.io/aerolog/" is not registered to you.

Google checks that a Google account which is an **Owner or Editor of the Cloud project** has verified the home page's domain in [Search Console](https://search.google.com/search-console).

`github.io` is on the Public Suffix List, so your domain is `rounakzeon.github.io` itself, and Google wants its root, `https://rounakzeon.github.io/`, verified. That root is not served by this repository: a project site like this one only ever appears under `/aerolog/`. The root comes from a separate repository named exactly **`rounakzeon.github.io`**, which does not exist yet, so nothing can be verified there today.

Everything below happens in the browser and takes about ten minutes.

**A. Create the root site**
1. Open [github.com/new](https://github.com/new). Repository name: `rounakzeon.github.io` (exactly). Visibility: **Public**. Tick **Add a README file**. Click **Create repository**.
2. In the new repository click **Add file → Create new file**, name it `index.html`, paste the contents of [`docs/root-site/index.html`](root-site/index.html), and commit. It sends visitors to `/aerolog/`, so the root never shows a 404.
3. Open **Settings → Pages**. If it doesn't already say *Your site is live at https://rounakzeon.github.io/*, set **Source** to **Deploy from a branch**, branch **main**, folder **/ (root)**, and save. Wait for the site to come up (a minute or two).

Don't create a folder named `aerolog` in that repository: it would hide this app's address.

**B. Verify it in Search Console**

Sign in with the **same Google account that owns the Cloud project**, or one that is an Owner or Editor in it (**IAM & Admin → IAM**).

4. In [Search Console](https://search.google.com/search-console), **Add property → URL prefix** → `https://rounakzeon.github.io/` (the root, not `/aerolog/`). Don't choose **Domain**: that needs DNS records, which you can't add to `github.io`.
5. Choose **HTML file** and download the `google….html` file. Don't rename it or change its contents.
6. In the `rounakzeon.github.io` repository click **Add file → Upload files**, upload that file to the root, and commit.
7. When `https://rounakzeon.github.io/google….html` opens in your browser, go back to Search Console and click **Verify**. Keep the file there for good: Google checks it again from time to time.

**C. Tell Google Cloud**

8. Back in **Google Auth platform → Branding**, check that **Authorized domains** lists `rounakzeon.github.io` and the home page is `https://rounakzeon.github.io/aerolog/`, then **Save**.
9. In **Verification centre**, run the check again or resubmit. If you verified with a different Google account, add that account as an Owner or Editor of the Cloud project first, or add the Cloud project's owner as an **Owner** of the Search Console property (**Settings → Users and permissions**).

Developers report that the Cloud Console can take a while to see a new Search Console verification. If the same error comes back right after verifying, wait a few hours and resubmit.

**If Google won't accept a `github.io` address.** Google's guidance discourages home pages on shared hosting platforms. Reviewers may also reject a `github.io` home page for restricted-scope (Gmail) verification even after the domain is verified. In that case use a **custom domain** (for example `aerolog.app`):
1. Set it in this repository's Settings → Pages → Custom domain.
2. Verify it in Search Console with a DNS TXT record.
3. Update the client's origin and redirect URI, the Branding URLs, and the addresses in `privacy.html` and `terms.html`.

The app itself needs no code changes for a custom domain.

## 4. Verification for Gmail access

In **Verification centre**, submit the app. You will be asked for the following.

**Why each scope is needed** (you can paste this):

> **gmail.readonly** — AeroLog is a personal flight log. When the user chooses "Allow & find my flights", AeroLog searches their Gmail for airline booking confirmations, e-tickets and boarding passes. It reads those messages and their PDF attachments to extract flight details (airline, flight number, airports, dates and times, booking reference, seat) and shows them on a world map and in a flight log. The messages are read and processed entirely in the user's browser. AeroLog has no backend server and never stores, transmits or shares email content; only the extracted flight details are kept, on the user's device. Read access to message content is required because the flight details are in message bodies and attachments: `gmail.metadata` and `gmail.labels` cannot read them, and no narrower scope can. AeroLog never sends, modifies or deletes email.
>
> **drive.appdata** — optional backup. When the user taps Drive Backup, AeroLog saves one file containing their flight log in its own hidden app-data folder in the user's Drive, and reads it back when they tap Drive Restore. It cannot see any other Drive files.

**A demo video** (YouTube, unlisted, in English) that shows:
1. the home page at `https://rounakzeon.github.io/aerolog/`, with its Privacy Policy and Terms links;
2. clicking **Continue with Google**, with the Google window's address bar visible, including `client_id=543704686126-…`;
3. signing in, the "Find your flights in Gmail?" screen, then **Allow & find my flights** and Google's consent screen listing read-only Gmail access;
4. the scan running and a flight appearing, next to the email it came from;
5. **Settings → Turn off Gmail access**, **Sign out** with "Also delete this account's flights", and AeroLog listed under [Google Account → Third-party connections](https://myaccount.google.com/connections);
6. (optional) Drive Backup and Restore.

**The yearly security assessment:** Google ties the third-party security assessment to apps that store or transmit restricted-scope data on or through a server. AeroLog has none: Gmail data goes from Google's API straight to the user's browser. Say so in the form and point to the "Google user data" section of the Privacy Policy. Google decides whether an assessment is still required. Google's own *Security Assessment* page states it for every app with restricted scopes, without the server condition, so plan for either answer: [`zero-cost-public-launch.md`](zero-cost-public-launch.md) compares the wording and gives a zero-cost fallback.

Verification usually takes a few weeks, and Google's reviewers reply by email to the developer contact address.

## 5. Keeping the pages accurate

- If the app starts handling new data, uses a new Google permission or contacts a new service, update `privacy.html` (sections 2, 4 and 6) and the dates at the top before releasing it. A new use of Google data also needs new consent from users and may need re-verification.
- The pages name the publisher (the GitHub user `rounakzeon`) and give GitHub Issues as the contact. You may want to add an email address for privacy questions, because some privacy laws expect a direct contact. If you deploy your own copy of AeroLog, put your own name, addresses and contact in both pages.
