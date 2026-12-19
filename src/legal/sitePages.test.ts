import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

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
  assert.match(html, /<h1[^>]*>[\s\S]*AeroLog[\s\S]*<\/h1>/);
  const words = visibleText(html).split(' ').length;
  assert.ok(words >= 150, `only ${words} words of visible text`);
});

test('root home page links to the app, privacy policy and terms', () => {
  const links = hrefs(read(ROOT_PAGE));
  for (const want of ['/aerolog/', '/aerolog/privacy.html', '/aerolog/terms.html']) {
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
  const shots = imgs.filter((tag) => /\ssrc="\/aerolog\/home\//.test(tag));
  assert.ok(shots.length >= 3, 'fewer than three screenshots');
  for (const tag of shots) {
    const file = (tag.match(/\ssrc="\/aerolog\/home\/([^"]+)"/) as RegExpMatchArray)[1];
    assert.ok(existsSync(resolve(ROOT, 'public/home', file)), `public/home/${file} is missing`);
    assert.match(tag, /\salt="[^"]+"/, `screenshot without alt text: ${tag}`);
  }
});
