import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

// npm test runs from the repository root
const ROOT = process.cwd();
const read = (path: string) => readFileSync(resolve(ROOT, path), 'utf8');

function sourceFiles(dir: string): string[] {
  return readdirSync(resolve(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === '__fixtures__' ? [] : sourceFiles(path);
    return /\.ts$/.test(entry.name) && !/\.test\.ts$|\.fixture\.ts$/.test(entry.name) ? [path] : [];
  });
}

// Everything people see: the pages, the home page, the installed app's manifest and the app's own
// text (screens, toasts, share cards, file names).
const SHIPPED = [
  'index.html',
  'privacy.html',
  'terms.html',
  'oauth-callback.html',
  'docs/root-site/index.html',
  'vite.config.ts',
  ...sourceFiles('src')
];

// The old name stays only in the name of the on-device database (renaming it would hide everyone's
// saved flights) and where a page says the app used to be called AeroLog.
const KEPT = [/'AeroLogDB'/g, /formerly AeroLog/g];

test('the app is called StubAtlas everywhere people see it', () => {
  for (const file of SHIPPED) {
    let text = read(file);
    for (const kept of KEPT) text = text.replace(kept, '');
    assert.doesNotMatch(text, /AeroLog|AEROLOG|Aerolog/, `${file} still uses the old name`);
    assert.doesNotMatch(text, /aerolog_(replay|share|flights)_/, `${file} still names downloads aerolog_…`);
  }
});

test('the installed app, the pages and the home page are named StubAtlas', () => {
  const config = read('vite.config.ts');
  assert.match(config, /short_name: 'StubAtlas'/);
  assert.match(config, /name: 'StubAtlas — /);
  for (const page of ['index.html', 'privacy.html', 'terms.html']) {
    assert.match(read(page), /<title>[^<]*StubAtlas[^<]*<\/title>/, `${page} title`);
  }
  assert.match(read('docs/root-site/index.html'), /<title>[^<]*StubAtlas[^<]*<\/title>/);
});

test('the legal pages say StubAtlas was called AeroLog before', () => {
  for (const page of ['privacy.html', 'terms.html']) {
    assert.match(read(page), /StubAtlas \(formerly AeroLog\)/, page);
  }
});

test('data already saved on devices keeps its storage names', () => {
  // renaming any of these would hide people's saved flights, settings or Drive backup after the update
  const db = read('src/storage/db.ts');
  assert.match(db, /indexedDB\.open\('AeroLogDB', 1\)/);
  assert.match(db, /FLIGHTS: 'aerolog_s24_flights_v1'/);
  assert.match(db, /SESSION_KEY = 'aerolog_session_v1'/);
  assert.match(read('src/storage/vault.ts'), /TEXT_PREFIX = 'aerolog-sealed:1:'/);
  assert.match(read('src/services/gmailSync.ts'), /name: 'aerolog_backup\.json'/);
});
