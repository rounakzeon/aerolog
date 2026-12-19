// Takes the screenshots shown on the root home page (docs/root-site/index.html), using made-up
// flights so no real person's data appears.
//
//   npm run build && npx vite preview --port 4173 &
//   node scripts/capture-home-screenshots.mjs [http://localhost:4173/]
//
// Needs Playwright with Chromium (npx playwright install chromium). Writes public/home/*.jpg.
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';

// require() also finds a Playwright installed globally (NODE_PATH), which import does not
const { chromium } = createRequire(import.meta.url)('playwright');

const BASE = process.argv[2] || 'http://localhost:4173/';
const OUT = new URL('../public/home/', import.meta.url);
mkdirSync(OUT, { recursive: true });

const f = (n, date, airline, flightNo, from, to, depTime, arrTime, cabin, status = 'auto') => ({
  id: `demo_${n}`,
  date,
  airline,
  flightNo,
  from,
  to,
  depTime,
  arrTime,
  pnr: `DEMO${String(n).padStart(2, '0')}`,
  seat: '',
  cabin,
  status,
  source: 'manual'
});

const FLIGHTS = [
  f(1, '2023-02-14', 'AI', 'AI 101', 'DEL', 'JFK', '02:00', '07:30', 'Economy'),
  f(2, '2023-03-02', 'AI', 'AI 102', 'JFK', 'DEL', '11:00', '10:45', 'Economy'),
  f(3, '2023-08-19', 'EK', 'EK 501', 'BOM', 'DXB', '04:30', '06:15', 'Economy'),
  f(4, '2023-08-19', 'EK', 'EK 1', 'DXB', 'LHR', '07:45', '11:40', 'Premium Economy'),
  f(5, '2023-09-01', 'BA', 'BA 138', 'LHR', 'BOM', '21:00', '11:10', 'Economy'),
  f(6, '2024-01-20', '6E', '6E 2134', 'BLR', 'DEL', '06:10', '08:55', 'Economy'),
  f(7, '2024-05-11', 'SQ', 'SQ 501', 'BLR', 'SIN', '23:30', '06:25', 'Business'),
  f(8, '2024-05-18', 'SQ', 'SQ 12', 'SIN', 'NRT', '08:00', '15:55', 'Business'),
  f(9, '2024-05-25', 'NH', 'NH 829', 'NRT', 'BLR', '17:30', '23:45', 'Economy'),
  f(10, '2025-10-04', 'LH', 'LH 755', 'BLR', 'FRA', '03:05', '08:40', 'Economy'),
  f(11, '2025-10-12', 'LH', 'LH 1032', 'FRA', 'CDG', '09:15', '10:30', 'Economy'),
  f(12, '2027-03-08', 'AI', 'AI 302', 'DEL', 'SYD', '13:45', '07:30', 'Economy', 'upcoming')
];

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
await context.addInitScript((flights) => {
  if (localStorage.getItem('aerolog_demo_seeded')) return;
  localStorage.setItem('aerolog_demo_seeded', '1');
  localStorage.setItem('aerolog_guest_v1', '1');
  localStorage.setItem('aerolog_s24_seeded_v1', '1');
  localStorage.setItem('aerolog_s24_flights_v1', JSON.stringify(flights));
}, FLIGHTS);
const page = await context.newPage();
await page.goto(BASE, { waitUntil: 'networkidle' });
await page.waitForTimeout(1500);

async function shot(tab, name, scrollTo) {
  await page.click(`.nav-btn[data-tab="${tab}"]`);
  await page.waitForTimeout(900);
  if (scrollTo) {
    await page.evaluate((sel) => document.querySelector(sel)?.scrollIntoView({ block: 'end' }), scrollTo);
    await page.waitForTimeout(400);
  }
  await page.screenshot({ path: new URL(`${name}.jpg`, OUT).pathname, type: 'jpeg', quality: 82 });
}

await shot('map', 'map', '#mapWrapper');
await shot('flights', 'log');
await shot('scanner', 'scan');
await browser.close();
console.log('saved map.jpg, log.jpg and scan.jpg in public/home/');
