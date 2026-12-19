import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { inlineBlocks } from '../../scripts/cspCheck';

// npm test runs from the repository root
const ROOT = process.cwd();
const read = (path: string) => readFileSync(resolve(ROOT, path), 'utf8');

// The app moved from https://rounakzeon.github.io/aerolog/ to https://rounakzeon.github.io/stubatlas/
// when the repository was renamed. GitHub doesn't redirect project sites after a rename, so the root
// site (docs/root-site/, copied to the rounakzeon.github.io repository) answers for the old address.

const PAGES = ['index.html', 'privacy.html', 'terms.html', 'oauth-callback.html', 'docs/root-site/index.html'];

test('pages link to the new address and repository', () => {
  const old = /(href|src)="(https:\/\/rounakzeon\.github\.io)?\/aerolog[/"]|(href|src)="https:\/\/github\.com\/rounakzeon\/aerolog[/"]/;
  for (const file of PAGES) assert.doesNotMatch(read(file), old, `${file} links to the old address`);
});

/** Runs the root site's not-found page for a URL; returns where it sends the browser, if anywhere. */
function notFoundPageGoesTo(url: string): string | null {
  const [script] = inlineBlocks(read('docs/root-site/404.html'), 'script');
  const u = new URL(url);
  let target: string | null = null;
  const location = { pathname: u.pathname, search: u.search, hash: u.hash, replace: (to: string) => (target = to) };
  runInNewContext(script, { location, window: { location } });
  return target;
}

test('the old address sends each page to the same page at the new address', () => {
  const base = 'https://rounakzeon.github.io';
  assert.equal(notFoundPageGoesTo(`${base}/aerolog/`), '/stubatlas/');
  assert.equal(notFoundPageGoesTo(`${base}/aerolog`), '/stubatlas/');
  assert.equal(notFoundPageGoesTo(`${base}/aerolog/index.html`), '/stubatlas/index.html');
  assert.equal(notFoundPageGoesTo(`${base}/aerolog/privacy.html#own-key`), '/stubatlas/privacy.html#own-key');
  assert.equal(
    notFoundPageGoesTo(`${base}/aerolog/oauth-callback.html?x=1#state=abc&access_token=t`),
    '/stubatlas/oauth-callback.html?x=1#state=abc&access_token=t'
  );
});

test('other missing pages are left alone', () => {
  assert.equal(notFoundPageGoesTo('https://rounakzeon.github.io/missing.html'), null);
  assert.equal(notFoundPageGoesTo('https://rounakzeon.github.io/aerologger/'), null);
  assert.equal(notFoundPageGoesTo('https://rounakzeon.github.io/stubatlas/nothing-here'), null);
});

test('the not-found page links to the new address without JavaScript', () => {
  assert.match(read('docs/root-site/404.html'), /href="\/stubatlas\/"/);
});

test("the old address's service worker removes the old copy and moves open windows to the new address", async () => {
  const listeners = new Map<string, (event: { waitUntil: (p: Promise<unknown>) => void }) => void>();
  const waits: Promise<unknown>[] = [];
  const event = { waitUntil: (p: Promise<unknown>) => void waits.push(p) };
  const deleted: string[] = [];
  const navigated: string[] = [];
  const calls: string[] = [];
  const windowAt = (url: string) => ({ url, navigate: async (to: string) => void navigated.push(to) });
  const self = {
    addEventListener: (type: string, fn: (e: typeof event) => void) => listeners.set(type, fn),
    skipWaiting: async () => void calls.push('skipWaiting'),
    registration: { scope: 'https://rounakzeon.github.io/aerolog/', unregister: async () => (calls.push('unregister'), true) },
    clients: {
      claim: async () => void calls.push('claim'),
      matchAll: async () => [
        windowAt('https://rounakzeon.github.io/aerolog/'),
        windowAt('https://rounakzeon.github.io/aerolog/privacy.html#own-key')
      ]
    }
  };
  const caches = {
    keys: async () => [
      'workbox-precache-v2-https://rounakzeon.github.io/aerolog/',
      'workbox-precache-v2-https://rounakzeon.github.io/stubatlas/',
      'aerolog-catalog-cache'
    ],
    delete: async (name: string) => (deleted.push(name), true)
  };
  runInNewContext(read('docs/root-site/aerolog/sw.js'), { self, caches, URL });

  listeners.get('install')?.(event);
  listeners.get('activate')?.(event);
  await Promise.all(waits);

  assert.deepEqual(deleted, ['workbox-precache-v2-https://rounakzeon.github.io/aerolog/'], 'only the old copy goes');
  assert.deepEqual(navigated, [
    'https://rounakzeon.github.io/stubatlas/',
    'https://rounakzeon.github.io/stubatlas/privacy.html#own-key'
  ]);
  assert.deepEqual(calls, ['skipWaiting', 'claim', 'unregister']);
  assert.equal(listeners.has('fetch'), false, 'requests go to the network, which answers with the not-found page');
});

test('a window the old worker cannot move still lets it unregister', async () => {
  const listeners = new Map<string, (event: { waitUntil: (p: Promise<unknown>) => void }) => void>();
  const waits: Promise<unknown>[] = [];
  let unregistered = false;
  const self = {
    addEventListener: (type: string, fn: (e: { waitUntil: (p: Promise<unknown>) => void }) => void) => listeners.set(type, fn),
    skipWaiting: async () => undefined,
    registration: { unregister: async () => (unregistered = true) },
    clients: {
      claim: async () => undefined,
      matchAll: async () => [{ url: 'https://rounakzeon.github.io/aerolog/', navigate: async () => Promise.reject(new TypeError('not controlled')) }]
    }
  };
  const caches = { keys: async () => [], delete: async () => true };
  runInNewContext(read('docs/root-site/aerolog/sw.js'), { self, caches, URL });
  listeners.get('activate')?.({ waitUntil: (p) => void waits.push(p) });
  await Promise.all(waits);
  assert.equal(unregistered, true);
});
