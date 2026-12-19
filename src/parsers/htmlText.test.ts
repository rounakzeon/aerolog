import test from 'node:test';
import assert from 'node:assert/strict';
import { looksLikeHtml, subjectLine, trimLineEnds } from './htmlText';
import { parseEmailText } from './emailParser';
import { parseMimeMessage } from './mimeMessage';

// Email text and attachments come from anyone who can send the user an email, so a crafted
// message must not freeze the tab. These limits are far above what linear-time code needs.
const FAST_MS = 1500;
function elapsedMs(fn: () => unknown): number {
  const t = performance.now();
  fn();
  return performance.now() - t;
}

test('looksLikeHtml recognises markup and ignores plain text', () => {
  assert.equal(looksLikeHtml('<div class="x">Hi</div>'), true);
  assert.equal(looksLikeHtml('<P>Booking</P>'), true);
  assert.equal(looksLikeHtml('<br/>'), true);
  assert.equal(looksLikeHtml('Fare < 500 and > 300'), false);
  assert.equal(looksLikeHtml('Your flight AI 302 is confirmed'), false);
});

test('looksLikeHtml stays fast on many unclosed tags', () => {
  const crafted = '<a\u00001'.repeat(50000);
  assert.ok(elapsedMs(() => looksLikeHtml(crafted)) < FAST_MS);
});

test('subjectLine reads the Subject header of saved email text', () => {
  assert.equal(subjectLine('From: a@example.com\nSubject:  Booking AI 302 \nTo: b@example.com'), 'Booking AI 302');
  assert.equal(subjectLine('  subject: lower case\n'), 'lower case');
  assert.equal(subjectLine('No header here'), undefined);
});

test('pasted text and saved files without a Subject stay fast on long blank runs', () => {
  const crafted = 'x' + '\n'.repeat(100000) + 'y';
  assert.ok(elapsedMs(() => parseEmailText(crafted)) < FAST_MS);
  assert.ok(elapsedMs(() => parseMimeMessage(crafted)) < FAST_MS);
});

test('trimLineEnds drops spaces and tabs before line breaks, fast on long runs', () => {
  assert.equal(trimLineEnds('a  \nb\t \nc '), 'a\nb\nc ');
  const crafted = '\t'.repeat(200000) + 'x\t\n';
  let out = '';
  assert.ok(elapsedMs(() => (out = trimLineEnds(crafted))) < FAST_MS);
  assert.equal(out, '\t'.repeat(200000) + 'x\n');
});
