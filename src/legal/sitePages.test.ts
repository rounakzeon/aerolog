import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cspProblems, parseCsp, sha256Source } from '../../scripts/cspCheck';

// npm test runs from the repository root
const ROOT = process.cwd();
const read = (path: string) => readFileSync(resolve(ROOT, path), 'utf8');
const ROOT_PAGE = 'docs/root-site/index.html';

function visibleText(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&[a-z]+;|&#\d+;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function hrefs(html: string): string[] {
  return [...html.matchAll(/\shref="([^"]+)"/g)].map((m) => m[1]);
}

test('root home page is a real page, not a redirect', () => {
  const html = read(ROOT_PAGE);
  assert.doesNotMatch(html, /http-equiv="refresh"/i);
  assert.match(html, /<h1[^>]*>[\s\S]*StubAtlas[\s\S]*<\/h1>/);
  const words = visibleText(html).split(' ').length;
  assert.ok(words >= 150, `only ${words} words of visible text`);
});

test('root home page links to the app, privacy policy and terms', () => {
  const links = hrefs(read(ROOT_PAGE));
  for (const want of ['/stubatlas/', '/stubatlas/privacy.html', '/stubatlas/terms.html']) {
    assert.ok(links.includes(want), `missing link to ${want}`);
  }
});

test('root home page explains each Google permission', () => {
  const html = read(ROOT_PAGE);
  const section = html.match(/<section[^>]*id="google-data"[\s\S]*?<\/section>/);
  assert.ok(section, 'no section with id="google-data"');
  const text = visibleText(section[0]);
  for (const want of ['Gmail', 'read-only', 'Google Drive', 'never']) {
    assert.ok(text.includes(want), `google-data section does not mention "${want}"`);
  }
});

test('root home page screenshots exist and are described', () => {
  const html = read(ROOT_PAGE);
  const imgs = [...html.matchAll(/<img\b[^>]*>/g)].map((m) => m[0]);
  for (const tag of imgs) assert.match(tag, /\salt="/, `image without an alt attribute: ${tag}`);
  const shots = imgs.filter((tag) => /\ssrc="\/stubatlas\/home\//.test(tag));
  assert.ok(shots.length >= 3, 'fewer than three screenshots');
  for (const tag of shots) {
    const file = (tag.match(/\ssrc="\/stubatlas\/home\/([^"]+)"/) as RegExpMatchArray)[1];
    assert.ok(existsSync(resolve(ROOT, 'public/home', file)), `public/home/${file} is missing`);
    assert.match(tag, /\salt="[^"]+"/, `screenshot without alt text: ${tag}`);
  }
});

// ---------------------------------------------------------------- Content Security Policies

const PAGES: Array<{ file: string; hashedStyles: boolean }> = [
  { file: 'index.html', hashedStyles: false }, // D3 and the app set style attributes, so style-src keeps 'unsafe-inline'
  { file: 'oauth-callback.html', hashedStyles: true },
  { file: 'privacy.html', hashedStyles: true },
  { file: 'terms.html', hashedStyles: true },
  { file: ROOT_PAGE, hashedStyles: true },
  { file: 'docs/root-site/404.html', hashedStyles: true }
];

for (const { file, hashedStyles } of PAGES) {
  test(`${file}: inline scripts${hashedStyles ? ' and styles' : ''} are allowed by hash, never by 'unsafe-inline'`, () => {
    assert.deepEqual(cspProblems(read(file), { hashedStyles }), []);
  });
  test(`${file}: forms cannot post anywhere and plugins cannot load`, () => {
    // form-action has no default-src fallback, so each page sets it; the app's one form is handled in JS.
    const csp = parseCsp(read(file));
    assert.deepEqual(csp?.get('form-action'), ["'none'"]);
    assert.ok(csp?.get('object-src')?.includes("'none'") || csp?.get('default-src')?.includes("'none'"));
  });
}

test('the CSP check catches a block the build rewrote and a policy that allows unsafe-inline', () => {
  const page = (policy: string, body: string) =>
    `<meta http-equiv="Content-Security-Policy" content="${policy}" /><!-- <style>not this</style> -->${body}`;
  const css = 'p { color: red; }';
  assert.deepEqual(cspProblems(page(`style-src ${sha256Source(css)}`, `<style>${css}</style>`), { hashedStyles: true }), []);
  assert.deepEqual(
    cspProblems(page(`style-src ${sha256Source(css)}`, '<style>p{color:red}</style>'), { hashedStyles: true }),
    [`add ${sha256Source('p{color:red}')} to style-src`]
  );
  assert.deepEqual(cspProblems(page("script-src 'self' 'unsafe-inline'", '<script src="a.js"></script>'), { hashedStyles: false }), [
    "script-src allows 'unsafe-inline'"
  ]);
  assert.deepEqual(cspProblems('<p>no policy</p>', { hashedStyles: false }), ['no Content-Security-Policy meta tag']);
});

test('privacy policy explains the own Google key the app links to', () => {
  const html = read('privacy.html');
  const start = html.indexOf('id="own-key"');
  assert.ok(start > 0, 'the app links to privacy.html#own-key');
  const section = visibleText(html.slice(start, html.indexOf('<h3', start + 10)));
  for (const want of ['your own Google key', 'Client ID', 'client secret', 'encrypted']) {
    assert.ok(section.includes(want), `own-key section mentions "${want}"`);
  }
  assert.ok(read('index.html').includes('./privacy.html#own-key'), 'the guide links to this section');
});
