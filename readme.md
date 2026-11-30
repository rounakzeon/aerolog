# AeroLog — Personal Flight Map, Airline Tracker & Automatic Gmail Scanner

**AeroLog** is a privacy-first Progressive Web App (PWA) for tracking past and upcoming flights on an interactive world map with airline symbols, monitoring which airlines of a country you have yet to fly, and automatically scanning Gmail accounts (including attached PDF e-tickets, Schema.org `FlightReservation` JSON-LD, and IATA BCBP boarding passes) directly in your browser—with zero backend server required.

Designed with an OLED dark-mode cockpit interface and thumb-friendly bottom navigation for Android, iOS, and desktop browsers, and pre-configured for **GitHub Pages** subpath hosting (`base: './'`).

---

## Key Capabilities

### 1. Interactive World Flight Map & PNG Share Cards
- **Offline Bundled Atlas Geometry:** Uses D3 v7, TopoJSON Client, and bundled `world-atlas` (`110m` default + lazy `50m` high-detail coastlines on zoom `> 2.5x`) with accurate ISO-3166 numeric + country-name highlighting.
- **Geodesic Routes & Airline Symbols:** Plots great-circle curved arcs separating overlapping corridors by airline, with custom SVG airline livery badges on route midpoints.
- **Past vs. Upcoming Styling & Replay:** Solid cyan arcs for flown routes and dashed amber arcs for upcoming trips, filterable by **All / Past / Upcoming** and by individual airline, plus a chronological **Replay** animation.
- **Export Share Card:** Generates a 1080×1920 vertical PNG summary card of your flight map and stats privately on-device.

### 2. Worldwide Flight Logging & Accessible Search
- **IndexedDB-Cached Global Catalogs:** Bundles curated airports, airlines, and aircraft immediately and asynchronously syncs worldwide **OurAirports** (`airports.csv`) and **OpenFlights** (`airlines.dat`, `planes.dat`) datasets in IndexedDB (14-day TTL) without blocking startup.
- **Accessible Autocomplete Comboboxes:** Instant keyboard-navigable search across thousands of global airports, airlines, and aircraft models, plus optional codeshare **Operating Carrier**, `.ics` calendar export (supporting overnight arrivals), and one-tap PNR copy.

### 3. Country Airline Checklist ("Yet to Fly")
- Tracks active scheduled passenger airlines flown vs. **Yet to Fly**, including India's 9 DGCA-verified carriers (`6E`, `AI`, `IX`, `QP`, `SG`, `9I`, `S5`, `IC`, `I7`) alongside separate **Legacy / Defunct** preservation (e.g., Vistara `UK`, Go First `G8`), plus Thailand, Singapore, UAE, UK, and Japan.

### 4. Automatic 3-Tier Gmail, PDF & Cloud Drive Sync
- **Tier 1 (JSON-LD):** Parses structured Schema.org `FlightReservation` metadata embedded in airline confirmations.
- **Tier 2 (IATA BCBP):** Decodes `M1...` boarding pass strings (with Julian day year inference across Dec/Jan boundaries).
- **Tier 3 (Text / PDF Heuristic):** Bundled Mozilla `pdfjs-dist` extracts text from PDF e-tickets/boarding passes locally alongside multi-leg route pairing, stopword filtering, cancellation detection, and schedule-update merging.
- **Incremental Scan Cache & Private Drive AppData Sync:** Caches processed Gmail message IDs in IndexedDB and optionally backs up/restores your log privately to Google Drive `appDataFolder`.

---

## Deploying to GitHub Pages

This repository includes `.github/workflows/deploy.yml` configured for subpath-safe GitHub Pages deployment:

1. Push to `main` (or fork the repository).
2. In GitHub **Settings → Pages**, set **Source** to **GitHub Actions**.
3. The workflow runs `npm ci`, `npm test`, and `npm run build` (`tsc --noEmit && vite build`), then publishes `./dist` to:
   ```text
   https://<your-github-username>.github.io/<your-repo-name>/
   ```

### Optional: Enable Gmail OAuth & Google Drive Sync
1. In [Google Cloud Console](https://console.cloud.google.com/), create a project and enable **Gmail API** (and **Google Drive API** if using cloud backup).
2. Configure **Google Auth platform** (External Audience → add your Gmail accounts under **Test users**) and create an **OAuth 2.0 Web application Client ID**.
3. Add `https://<your-github-username>.github.io` *(origin domain only, no path or trailing slash)* under **Authorized JavaScript origins**.
4. Paste the Client ID into **Scan Email → Google OAuth Web Client ID**.

---

## Local Development & Verification

```bash
npm install
npm test      # Runs Node unit tests for math, calendar invites, and 3-tier email parser
npm run lint  # TypeScript type-check (tsc --noEmit)
npm run build # Builds production PWA assets into ./dist with Vite & Workbox
npm run dev   # Starts Vite dev server on http://localhost:3000
```
