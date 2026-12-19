# StubAtlas — Personal Flight Map, Airline Tracker & Automatic Gmail Scanner

**StubAtlas** is a privacy-first Progressive Web App (PWA) for tracking past and upcoming flights on an interactive world map with airline symbols, monitoring which airlines of a country you have yet to fly, and automatically scanning Gmail accounts (including attached PDF e-tickets, Schema.org `FlightReservation` JSON-LD, and IATA BCBP boarding passes) directly in your browser—with zero backend server required.

Designed with an OLED dark-mode cockpit interface and thumb-friendly bottom navigation for Android, iOS, and desktop browsers, and pre-configured for **GitHub Pages** subpath hosting (`base: './'`).

StubAtlas was called AeroLog until 19 December 2026, when its repository was renamed and the app moved from `https://rounakzeon.github.io/aerolog/` to `https://rounakzeon.github.io/stubatlas/`. The old address forwards to the new one, and everything saved on people's devices carries over.

---

## Key Capabilities

### Sign Up / Sign In with Google
- **One button for everyone:** first launch shows **Continue with Google**. New users get an account, returning users are signed in; nobody types a client ID or creates a Google Cloud project. **Use without an account** keeps everything on the device.
- **Your own Google key, if you prefer:** **Settings → Use my own Google key** walks you through making a free Personal mode key in your own Google Cloud account (about 10 minutes, once) and pasting its Client ID. Gmail for that account then goes through your key: no Google review, no user limit, no cost. The key is stored encrypted for your account; StubAtlas never asks for the client secret. The deployer can turn off StubAtlas's own Gmail access with the `SHARED_GMAIL=off` repository variable ([`docs/publishing.md`](docs/publishing.md), section 5).
- **Gmail only with permission:** sign-in asks Google for name and email only. New accounts then see one screen, *Find your flights in Gmail?*, and **Allow & find my flights** asks Google for read-only Gmail access and starts the scan straight away. **Not now** skips it; it can be turned on later.
- **Works on Android, iOS and any browser:** Google's own sign-in popup in every browser tab (desktop and mobile), and a full-page redirect in installed home-screen apps (iOS and Android), where popups can't return. If the popup is blocked or Google's script can't load, the app falls back to its own popup or redirect. Built-in browsers of apps such as Instagram, which Google refuses, are detected and the user is told to open StubAtlas in Safari or Chrome.
- **Separate data per account:** each Google account's flights and settings are stored apart on the device. Signing out hides them (they return on the next sign-in) and can also delete them. Flights saved before signing up are kept and become the new account's.
- **Secure by design:** no client secret and no server. Every reply from Google must carry the random `state` this device created (anti-CSRF; replies are single-use and expire), every token is checked with Google so it was issued to this app, tokens are never written to `localStorage` (only this browser tab holds them, and they expire within an hour), the token is removed from the address bar immediately, and sign-out revokes the app's access with Google. The only third-party script is Google's own sign-in library, and a strict Content Security Policy allows nothing else: no `'unsafe-inline'` scripts (the one inline script is allowed by its hash, and the build fails if a page's inline code no longer matches its policy) and no form posts.
- **Encrypted on the device:** flights, settings, Gmail scan results and the tab's tokens are stored sealed with AES-GCM (Web Crypto), using one non-extractable key per browser profile kept in IndexedDB. This keeps them out of plain sight in the browser's files; it is not protection against someone who copies the whole profile, which also holds the key. The signed-in account's name and email stay unencrypted because start-up needs them. Data saved by older versions is encrypted on first load. Details: [`src/storage/vault.ts`](src/storage/vault.ts); latest free scan results: [`docs/security-scan-2026-12-19.md`](docs/security-scan-2026-12-19.md).

### 1. Interactive World Flight Map & PNG Share Cards
- **Offline Bundled Atlas Geometry:** Uses D3 v7, TopoJSON Client, and bundled `world-atlas` (`110m` default + lazy `50m` high-detail coastlines on zoom `> 2.5x`) with accurate ISO-3166 numeric + country-name highlighting.
- **Geodesic Routes & Airline Symbols:** Plots great-circle curved arcs separating overlapping corridors by airline, with custom SVG airline livery badges on route midpoints.
- **Routes Coloured by Travel Class:** Every flight is one of four classes (**Economy**, **Premium Economy**, **Business**, **First**) and each class has its own colour on the map (sky blue, green, violet, gold), in the flight log, in route details and on the share card. The colours were checked to stay distinguishable with common colour blindness. Older cabin values such as "Basic Economy" or "Charter" are folded into these four automatically.
- **Past vs. Upcoming Styling & Replay:** Solid arcs for flown routes and dashed arcs for upcoming trips, filterable by **All / Past / Upcoming** and by individual airline, plus a chronological **Replay** animation.
- **Export Share Card:** Generates a 1080×1920 vertical PNG summary card of your flight map and stats privately on-device.

### 2. Worldwide Flight Logging & Accessible Search
- **IndexedDB-Cached Global Catalogs:** Bundles curated airports, airlines, and aircraft immediately and asynchronously syncs worldwide **OurAirports** (`airports.csv`) and **OpenFlights** (`airlines.dat`, `planes.dat`) datasets in IndexedDB (14-day TTL) without blocking startup.
- **Accessible Autocomplete Comboboxes:** Instant keyboard-navigable search across thousands of global airports, airlines, and aircraft models, plus optional codeshare **Operating Carrier**, `.ics` calendar export (supporting overnight arrivals), and one-tap PNR copy.

### 3. Country Airline Checklist ("Yet to Fly")
- Tracks active scheduled passenger airlines flown vs. **Yet to Fly**, including India's 9 DGCA-verified carriers (`6E`, `AI`, `IX`, `QP`, `SG`, `9I`, `S5`, `IC`, `I7`) alongside separate **Legacy / Defunct** preservation (e.g., Vistara `UK`, Go First `G8`), plus Thailand, Singapore, UAE, UK, and Japan.

### 4. Automatic Gmail, PDF & Cloud Drive Sync
Every matching email is read in full (HTML with attributes intact, plain text, PDF/HTML/ICS attachments) and three independent sources are **merged**, never short-circuited:
- **Airline data:** Schema.org `FlightReservation` in JSON-LD **or microdata** (Amadeus/Sabre-generated airline mail), all legs. Treated as authoritative.
- **Boarding passes:** every IATA BCBP barcode string (including ones hidden in HTML attributes), every leg, with the year taken from the email's date.
- **Text:** a segment-based reader that ties each flight number to the route, travel date, times and PNR in its own neighbourhood. Handles airport codes in any layout (arrows, dashes, `CITY/CODE`, tables, `From:`/`To:` labels), city/airport **names** resolved through the catalog (unique matches only), all common date formats (`15 Jan'27`, `15th January 2027`, `15.01.2027`, year-less dates inferred from the email date), and ignores booking/issue/birth dates, boarding/gate times and cancellation boilerplate.

**No hallucinations:** text-derived flights need a flight number with context (a "Flight" label, the airline named in the email, or a route on the same line), a route, a travel date and a PNR; promotions, trains, buses, hotels and aircraft types are rejected. Real-but-unusual flights (codeshares, fifth-freedom routes, airlines outside the verified list, inferred years) are **listed for review instead of being dropped or auto-imported**. Flights from airline data, boarding passes, or ones you import yourself are marked verified and are never removed by the automatic clean-up.

**Fixing airport codes before import:** tap a From or To code on any detected flight to correct it, or open **Fix airport codes in bulk** to set the route of all ticked flights (type a code or a city), swap From and To, or replace one wrong code in every listed flight. Unknown codes are accepted but flagged. When you import a corrected flight the fix is remembered, so the next scan of the same email shows it as already logged instead of offering the wrong route again.

**Gmail search & caching:** built-in flight phrases are always searched and airline names only *add* matches, so mail from any airline or agency is found; there is no message cap. Results are cached per message and per parser version, so incremental scans replay earlier finds (nothing is silently skipped) and parser upgrades automatically re-read old mail. Scans run at full speed until Gmail reports a rate limit, then pace themselves to stay inside Google's per-user quota (6,000 units a minute) instead of failing messages. Optionally back up/restore your log privately to Google Drive `appDataFolder`.

**Without Gmail access:** the Scan tab's **Import emails without connecting Gmail** card reads a Gmail export from [Google Takeout](https://takeout.google.com/) (the `.zip` or `.tgz` as downloaded, or the `.mbox` inside it), saved emails (`.eml`) and PDF tickets on your device; nothing is uploaded. Exports of several GB are streamed message by message with progress. Only emails that match the Gmail scan's flight search, or whose attached PDF does, are read in full; each is decoded properly (base64, quoted-printable, any charset, attachments, forwarded messages) and passed to the same flight reader the Gmail scan uses. The card has step-by-step instructions for exporting only your flight emails, and the Gmail permission step offers **Import a Gmail export instead**.

---

## Deploying to GitHub Pages

This repository includes `.github/workflows/deploy.yml` configured for subpath-safe GitHub Pages deployment:

1. Push to `main` (or fork the repository).
2. In GitHub **Settings → Pages**, set **Source** to **GitHub Actions**.
3. The workflow runs `npm ci`, `npm test`, `npm run build` (`tsc --noEmit && vite build`) and the browser checks (`npm run test:e2e`, Chromium via Playwright), then publishes `./dist` to:
   ```text
   https://<your-github-username>.github.io/<your-repo-name>/
   ```

### Google sign-in setup (once, by whoever deploys the app)
An OAuth client ID identifies the *app*, not the user, so it is set once at deploy time and users never see it. The deploy workflow builds it in from the `GOOGLE_CLIENT_ID` repository variable; without it the app still works, minus Google sign-in.

Run the helper, which prints the exact values to paste, saves the variable and redeploys:
```bash
scripts/setup-google-signin.sh --project <your-gcp-project-id>
```
Or by hand:
1. In [Google Cloud Console](https://console.cloud.google.com/), enable the **Gmail API** and **Google Drive API** (`gcloud services enable gmail.googleapis.com drive.googleapis.com`).
2. Create an OAuth client of type **Web application** (or reuse one) with
   - **Authorized JavaScript origins:** `https://<your-github-username>.github.io`, which is all that browser sign-in needs (Google's own popup)
   - **Authorized redirect URIs:** `https://<your-github-username>.github.io/<your-repo-name>/oauth-callback.html`, used by the installed home-screen app (iOS/Android), where popups can't return
   (Google has no API for creating OAuth web clients, so this one step is manual.)
3. In **Google Auth platform → Data access**, add `…/auth/gmail.readonly` and `…/auth/drive.appdata`; in **Audience**, set the app to **In production**.
4. Give the build the client ID, either as the GitHub repository variable `GOOGLE_CLIENT_ID` (**Settings → Secrets and variables → Actions → Variables**) or as `VITE_GOOGLE_CLIENT_ID=<client id>` in a committed `.env.production`. The ID is public (Google shows it in every sign-in URL), so either is safe. Then re-run the deploy workflow.

For `npm run dev`, put `VITE_GOOGLE_CLIENT_ID=<client id>` in `.env.local` and add `http://localhost:3000` and `http://localhost:3000/oauth-callback.html` to the same client.

**Google's rules for Gmail access:** sign-in itself (name and email) works for any Google account once the app is *In production*. Gmail read access is a *restricted* scope: until Google has verified the app (OAuth verification plus a yearly third-party security assessment), users see an "unverified app" warning before allowing Gmail and at most 100 accounts can grant it. While the app is in *Testing*, anyone can still sign in (name and email need no test-user listing), but only listed test users can allow Gmail.

**Publishing for everyone:** the app ships a public [Privacy Policy](privacy.html) (including Google's Limited Use disclosure) and [Terms of Service](terms.html), linked from the welcome screen, the Gmail permission screen and Settings, plus a generated `third-party-licenses.txt`. [`docs/zero-cost-public-launch.md`](docs/zero-cost-public-launch.md) is the researched plan for keeping StubAtlas free for everyone, including what to do if Google asks for a paid security assessment for Gmail access. [`docs/publishing.md`](docs/publishing.md) lists the remaining one-time steps in Google Cloud Console and Search Console: the home page for `https://rounakzeon.github.io/` ([`docs/root-site/index.html`](docs/root-site/index.html)), Branding values, domain ownership, scope justifications and the demo video for Gmail verification. If you deploy your own copy, put your own name, addresses and contact in `privacy.html` and `terms.html`.

**What's left:** [`docs/remaining-tasks.md`](docs/remaining-tasks.md) lists the owner steps in Google and GitHub, upkeep, known small problems and optional features.

---

## Local Development & Verification

```bash
npm install
npm test      # Runs Node unit tests (parsers, archives, storage, sign-in logic, pages)
npm run lint  # TypeScript type-check (tsc --noEmit)
npm run build # Builds production PWA assets into ./dist with Vite & Workbox
npm run test:e2e # Browser checks of ./dist in Chromium (run after build; npx playwright install chromium once)
npm run dev   # Starts Vite dev server on http://localhost:3000
```
