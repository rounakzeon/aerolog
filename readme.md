# AeroLog — Personal Flight Map, Airline Tracker & Automatic Gmail Scanner

**AeroLog** is a privacy-first, single-file Progressive Web App (PWA) for tracking past and upcoming flights on an interactive world map with airline symbols, monitoring which airlines of a country you have yet to fly, and automatically scanning Gmail accounts (including attached PDF e-tickets and boarding passes) directly from your browser—with zero backend server required.

Designed with an OLED dark-mode cockpit interface and thumb-friendly bottom navigation for **Android (including Samsung Galaxy S24 Ultra)**, **iOS**, and desktop browsers.

---

## Features

### 1. Interactive World Flight Map
- **Vector World Atlas:** Built with [D3.js v7](https://cdn.jsdelivr.net/npm/d3@7.9.0/dist/d3.min.js), [TopoJSON v3](https://cdn.jsdelivr.net/npm/topojson-client@3.1.0/dist/topojson-client.min.js), and [World Atlas 110m](https://cdn.jsdelivr.net/npm/world-atlas@2/countries-110m.json) for crisp, offline-resilient rendering without map tile API keys.
- **Geodesic Routes & Airline Symbols:** Plots great-circle curved arcs separating overlapping corridors by airline, with custom SVG airline livery badges on route midpoints.
- **Past vs. Upcoming Styling:** Solid cyan arcs for flown routes and dashed amber arcs for upcoming trips, filterable by **All / Past / Upcoming** and by individual airline.
- **Touch Ergonomics:** Pinch-to-zoom, pan, zoom presets (**India**, **Asia**, **World**), toggleable **Symbols** and **Airport Codes**, and a chronological **Replay** animation.
- **Route & Airport Inspector:** Tap any arc, airline badge, or airport pin to inspect all flights on that corridor or airport (flight number, date, times, PNR, great-circle distance).

### 2. Exhaustive Manual Flight Logging (Worldwide)
- **Global Searchable Dropdowns:** Loads the open-source [OpenFlights datasets](https://openflights.org/data.php) (`airports.dat`, `airlines.dat`, and `planes.dat`) in the background for instant search across thousands of worldwide IATA airports (with exact latitude/longitude), active global airlines, and commercial aircraft models.
- **Complete Trip Metadata:** Log origin, destination, airline, flight number, date, auto-detected or manual Past/Upcoming status, local departure/arrival times, PNR, seat, cabin class (`Economy`, `Basic Economy`, `Premium Economy`, `Business`, `First`, `Private / Charter`), and aircraft type.
- **Live Flight Statistics:** Automatically calculates total flights, upcoming count, great-circle Haversine distance in km (and Earth-lap equivalents), unique airports, countries visited, and active national airline coverage.

### 3. Country Airline Checklist ("Yet to Fly")
- Tracks which active scheduled passenger airlines in a country you have flown versus **Yet to Fly**, with a progress bar and one-tap **+ Log Flight** buttons.
- Includes India's active scheduled passenger airline roster (sourced from [Wikipedia's DGCA-backed list of airlines of India](https://en.wikipedia.org/wiki/List_of_airlines_of_India): IndiGo `6E`, Air India `AI`, Air India Express `IX`, Akasa Air `QP`, SpiceJet `SG`, Alliance Air `9I`, Star Air `S5`, FLY91 `IC`, and IndiaOne Air `I7`), plus a separate **Legacy / Defunct** view so historical flights (e.g., Vistara `UK`, Go First `G8`) stay preserved without skewing active counts.
- Supports switching across additional countries (Thailand, Singapore, UAE, United Kingdom, Japan).

### 4. Automatic Multi-Account Gmail & PDF Scanner
- **Direct Multi-Account Gmail Sync:** Connects to one or more Gmail / Google Workspace accounts using client-side Google Identity Services OAuth (`gmail.readonly` scope). Switch or add secondary email IDs anytime via Google's account picker.
- **Automatic PDF Attachment Reading:** Uses Mozilla's [PDF.js 3.11.174](https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js) client-side by default to extract text from attached `.pdf` e-tickets and boarding passes alongside the email body (safely skipping password-protected or unreadable PDFs).
- **Customizable Scan Keywords:** View, add, delete, or reset the exact **Ticket & Confirmation Terms** (e.g., `e-ticket`, `itinerary`, `PNR`) and **Airlines & Booking Sites** (e.g., `IndiGo`, `Air India`, `MakeMyTrip`, `Ixigo`) used to query Gmail, with a live query preview.
- **Cancellation & Duplicate Guards:** Detects cancellation/refund notices so cancelled bookings are flagged and excluded from auto-logging, and skips flights already present in your log.
- **Manual Fallback:** Includes a collapsible paste box and file picker supporting `.eml`, `.txt`, `.mbox`, `.html`, `.msg`, and `.pdf` files for offline or non-Gmail accounts.

### 5. Privacy-First Storage & Backup
- **100% Client-Side:** No external backend, tracking, or third-party database. All flight records, connected account metadata, OAuth Client ID, and scan keywords stay in your browser's `localStorage`.
- **Portable JSON Backups:** Export your flight log to a `.json` file or import it on another device from the top-right Settings button.

---

## How Anyone Can Deploy & Use AeroLog (Step-by-Step)

### Step 1: Fork & Host on GitHub Pages (Free, ~2 Minutes)
1. Click **Fork** in the top-right corner of this GitHub repository to create your own copy (or upload `index.html`, `manifest.json`, `icon.svg`, and `sw.js` to a new public repository).
2. In your repository, go to **Settings → Pages** ([GitHub Pages Quickstart](https://docs.github.com/en/pages/quickstart)).
3. Under **Build and deployment → Source**, select **Deploy from a branch**, pick **main** and **/ (root)**, then click **Save**.
4. Wait 1–2 minutes and refresh. Your live app will be available at:
   ```
   https://<your-github-username>.github.io/<your-repo-name>/
   ```

### Step 2: Install as a Standalone App on Your Phone
- **Android (Chrome / Samsung Internet):** Open your GitHub Pages URL, tap the menu (`⋮` or `≡`), and tap **Install app** (or **Add page to Home screen**).
- **iOS (Safari):** Open your GitHub Pages URL, tap **Share**, and tap **Add to Home Screen**.

### Step 3: Enable Automatic Gmail & PDF Scanning (One-Time Setup, ~3 Minutes)
Because AeroLog has no backend server, each user creates their own free personal OAuth Client ID in Google Cloud so their browser talks directly to Gmail ([Gmail API JavaScript Quickstart](https://developers.google.com/workspace/gmail/api/quickstart/js)):

1. Open [Google Cloud Console](https://console.cloud.google.com/) and create a new project (e.g., `AeroLog`).
2. Search for **Gmail API** in the top search bar and click **Enable**.
3. Open the navigation menu (`☰`) → **Google Auth platform** → **Overview** (or **Branding**) → **Get Started**:
   - Enter an app name (`AeroLog`) and your email address.
   - Choose **External** as the audience and click **Create**.
4. Go to **Google Auth platform → Audience → Test users**, click **Add users**, and add every Gmail address you want to scan (personal, work, or secondary email IDs).
5. Go to **Google Auth platform → Clients → Create Client**:
   - **Application type:** `Web application`
   - **Authorized JavaScript origins:** `https://<your-github-username>.github.io` *(domain only—no repository path and no trailing slash)*
   - Click **Create** and copy the generated **Client ID** (`...apps.googleusercontent.com`).
6. Open AeroLog → **Scan Email** tab → paste your **Client ID** → tap **Connect & Auto-Scan Another Email ID**.
   - If Google displays an *"unverified app"* warning (normal for personal test-mode projects), tap **Advanced → Go to AeroLog**.

---

## Everyday Workflows

| Workflow | Steps in AeroLog |
| :--- | :--- |
| **Scan a primary or secondary Gmail ID** | Open **Scan Email** → adjust **Scan Window** (`All Time` / `3 Years` / `1 Year`) → tap **Connect & Auto-Scan Another Email ID** → pick the account. Emails and attached PDFs are parsed automatically. |
| **Customize scanned airlines or OTAs** | In **Scan Email → Scan Keywords**, pick `Airline / Booking Site` or `Ticket / Subject Term`, type a keyword (e.g., `Ixigo`, `EaseMyTrip`), and tap **+ Add**. Tap `×` on any chip to remove it. |
| **Import from Outlook / Yahoo / Corporate Mail** | Either set an auto-forward rule for flight confirmations to a connected Gmail ID, or expand **Manual Paste or .EML File Fallback** to upload `.eml` / `.pdf` tickets or paste email text. |
| **Log a flight manually** | Tap **+ Log Flight** in the header → type any airport code/city, airline code/name, and aircraft type from the worldwide searchable lists → save. |
| **Check unflown national airlines** | Open **Airlines** → select a country → filter by **Yet to Fly** → tap **+ Log Flight** on any carrier after you fly it. |
| **Back up or move to a new phone** | Tap the top-right **Settings** icon → **Export Flights Backup (JSON)** → on your new device, tap **Import Flights Backup (JSON)**. |

---

## Updating Your Deployment via Git or Browser

- **Local Git:**
  ```bash
  git apply <patch-file>.patch
  git commit -am "Update AeroLog"
  git push
  ```
- **Browser-Only ([GitHub Codespaces](https://docs.github.com/en/codespaces/developing-in-a-codespace/creating-a-codespace-for-a-repository)):** Open your repo → **Code → Codespaces → Create codespace on main**, drag the `.patch` file into the Explorer, run `git apply <patch-file>.patch && rm <patch-file>.patch && git commit -am "Update" && git push`, then delete the temporary codespace.

---

## Architecture & Tech Stack

- **Files:** `index.html` (complete app), `manifest.json` (PWA metadata), `icon.svg` (app icon), `sw.js` (network-first offline service worker).
- **Libraries (CDN):** Tailwind CSS `3.4.17`, D3 `7.9.0`, TopoJSON Client `3.1.0`, Lucide Icons `0.460.0`, Google Identity Services (`gsi/client`), PDF.js `3.11.174`.
- **Open Data Sources:** [World Atlas TopoJSON](https://cdn.jsdelivr.net/npm/world-atlas@2/countries-110m.json), [OpenFlights Global Datasets](https://openflights.org/data.php), and [Wikipedia List of Airlines of India](https://en.wikipedia.org/wiki/List_of_airlines_of_India).
