// Browser checks of the built app (dist/), run in Chromium with Playwright: `npm run test:e2e`.
// They cover what the unit tests can't: the page loading under its Content Security Policy, the
// file picker reading a Google Takeout archive with the browser's own decompression, and what a
// returning AeroLog user sees. Google sign-in is not exercised (it needs Google's servers).

import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { chromium, type Browser, type Page } from 'playwright';
import { preview, type PreviewServer } from 'vite';
import { makeTar, makeTextPdf, makeZip } from '../src/parsers/__fixtures__/node/archives';
import { AIR_ASTANA_HTML, AIR_ASTANA_PNR, AIR_ASTANA_SUBJECT } from '../src/parsers/__fixtures__/airAstanaBoardingPass';

let server: PreviewServer;
let browser: Browser;
let base = '';
const files = mkdtempSync(join(tmpdir(), 'stubatlas-e2e-'));

const b64Lines = (s: string) => (Buffer.from(s).toString('base64').match(/.{1,76}/g) || []).join('\r\n');
const FLIGHT_EML = [
  'From: Air Astana <noreply@info.airastana.com>',
  `Subject: ${AIR_ASTANA_SUBJECT}`,
  'Date: Wed, 31 Dec 2025 06:22:53 +0000',
  'Content-Type: text/html; charset=UTF-8',
  'Content-Transfer-Encoding: base64',
  '',
  b64Lines(AIR_ASTANA_HTML),
  ''
].join('\r\n');
const MBOX = `From 1789@xxx Wed Dec 31 06:22:53 +0000 2025\n${FLIGHT_EML}\n`;

before(async () => {
  server = await preview({ preview: { port: 0, strictPort: false, open: false }, logLevel: 'silent' });
  base = (server.resolvedUrls?.local[0] || '').replace(/\/$/, '');
  assert.ok(base, 'preview server URL');
  browser = await chromium.launch();
  writeFileSync(
    join(files, 'takeout-001.zip'),
    makeZip([
      { name: 'Takeout/archive_browser.html', data: Buffer.from('<p>index</p>') },
      { name: 'Takeout/Mail/All mail Including Spam and Trash.mbox', data: Buffer.from(MBOX) }
    ])
  );
  writeFileSync(join(files, 'boarding-pass.pdf'), makeTextPdf([`Air Astana Booking Reference: ${AIR_ASTANA_PNR}`, 'FROM: AKTAU/SCO TO: ALMATY INTL/ALA', '01 Jan 2026 KC858']));
  writeFileSync(join(files, 'takeout-001.tgz'), gzipSync(makeTar([{ name: 'Takeout/Mail/All mail.mbox', data: Buffer.from(MBOX) }])));
});

after(async () => {
  await browser?.close();
  await new Promise<void>((resolve) => server?.httpServer.close(() => resolve()));
});

/** A fresh visitor's page; collects page errors and CSP violations. */
async function openApp(seed?: Record<string, string>): Promise<{ page: Page; problems: string[] }> {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const page = await context.newPage();
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error' && /Content Security Policy|Refused to/i.test(m.text())) problems.push(`csp: ${m.text()}`);
  });
  if (seed) {
    await context.addInitScript((items: Record<string, string>) => {
      try {
        if (!sessionStorage.getItem('e2e-seeded')) {
          for (const [k, v] of Object.entries(items)) localStorage.setItem(k, v);
          sessionStorage.setItem('e2e-seeded', '1');
        }
      } catch {
        // storage blocked in this frame
      }
    }, seed);
  }
  await page.goto(`${base}/`);
  return { page, problems };
}

async function importFile(page: Page, name: string): Promise<string> {
  await page.click('#continueGuestBtn');
  await page.click('nav [data-tab="scanner"]');
  await page.click('#toggleManualFallbackBtn');
  await page.setInputFiles('#emlFileInput', join(files, name));
  const toast = page.locator('#toastInner');
  await toast.filter({ hasText: /found/ }).waitFor({ timeout: 20000 });
  return (await toast.textContent()) || '';
}

test('the app loads under its Content Security Policy with no errors', async () => {
  const { page, problems } = await openApp();
  assert.match(await page.title(), /StubAtlas/);
  await page.locator('#continueGuestBtn').waitFor();
  assert.deepEqual(problems, []);
  await page.context().close();
});

for (const name of ['takeout-001.zip', 'takeout-001.tgz']) {
  test(`a Google Takeout ${name.split('.').pop()} is read in the browser and its flight is found`, async () => {
    const { page, problems } = await openApp();
    const toast = await importFile(page, name);
    assert.match(toast, /^Scanned 1 file: 1 flight found$/);
    assert.match((await page.locator('#scanResultsList').textContent()) || '', /KC\s*858/);
    assert.deepEqual(problems, []);
    await page.context().close();
  });
}

test('a PDF ticket is read: the PDF reader loads when first needed', async () => {
  const { page, problems } = await openApp();
  const pdfChunk = page.waitForRequest((r) => /\/assets\/pdf-[^/]*\.js$/.test(r.url()), { timeout: 20000 });
  const toast = await importFile(page, 'boarding-pass.pdf');
  await pdfChunk;
  assert.match(toast, /1 flight found/);
  assert.match((await page.locator('#scanResultsList').textContent()) || '', /KC\s*858/);
  assert.deepEqual(problems, []);
  await page.context().close();
});

test('the import card’s arrow turns when the card opens', async () => {
  const { page } = await openApp();
  await page.click('#continueGuestBtn');
  await page.click('nav [data-tab="scanner"]');
  const arrow = page.locator('#toggleManualFallbackBtn svg').last();
  // Tailwind 4's rotate-180 sets the CSS `rotate` property
  const turn = async () => {
    await page.waitForTimeout(400); // let the turn's transition finish
    return arrow.evaluate((el) => getComputedStyle(el).rotate);
  };
  assert.equal(await turn(), 'none');
  await page.click('#toggleManualFallbackBtn');
  assert.equal(await turn(), '180deg');
  await page.click('#toggleManualFallbackBtn');
  assert.match(await turn(), /^(none|0deg)$/);
  await page.context().close();
});

test('someone who used AeroLog sees the new-name notice once; a new visitor never does', async () => {
  const returning = await openApp({ aerolog_guest_v1: '1' });
  const notice = returning.page.locator('#renameNotice');
  await notice.waitFor({ state: 'visible' });
  assert.match((await notice.textContent()) || '', /StubAtlas \(formerly AeroLog\)/);
  await returning.page.click('#renameNoticeClose');
  await notice.waitFor({ state: 'hidden' });
  await returning.page.reload();
  await returning.page.locator('#continueGuestBtn').or(returning.page.locator('nav')).first().waitFor();
  assert.equal(await notice.isVisible(), false);
  assert.deepEqual(returning.problems, []);
  await returning.page.context().close();

  const fresh = await openApp();
  await fresh.page.locator('#continueGuestBtn').waitFor();
  assert.equal(await fresh.page.locator('#renameNotice').isVisible(), false);
  await fresh.page.context().close();
});

test('“Continue with Google” reaches Google’s sign-in (blocked in this test) without page errors', async () => {
  const { page, problems } = await openApp();
  const google: string[] = [];
  await page.context().route(/^https:\/\/accounts\.google\.com\//, (route) => {
    google.push(route.request().url());
    return route.abort();
  });
  await page.click('#googleSignInBtn');
  await page.waitForTimeout(2500);
  assert.ok(google.length > 0, 'no request to accounts.google.com');
  assert.deepEqual(problems, []);
  await page.context().close();
});

test('settings and the tabs open for someone using the app without an account', async () => {
  const { page, problems } = await openApp();
  await page.click('#continueGuestBtn');
  await page.click('#openSettingsBtn');
  await page.locator('#settingsModal').waitFor({ state: 'visible' });
  await page.click('#closeSettingsModalBtn');
  await page.locator('#settingsModal').waitFor({ state: 'hidden' });
  for (const tab of ['flights', 'airlines', 'scanner', 'map']) await page.click(`nav [data-tab="${tab}"]`);
  assert.deepEqual(problems, []);
  await page.context().close();
});

test('the privacy policy and terms load', async () => {
  const context = await browser.newContext();
  const page = await context.newPage();
  for (const path of ['privacy.html', 'terms.html']) {
    const res = await page.goto(`${base}/${path}`);
    assert.equal(res?.status(), 200, path);
    assert.match(await page.title(), /StubAtlas/, path);
  }
  await context.close();
});
