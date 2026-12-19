import test from 'node:test';
import assert from 'node:assert/strict';
import { binaryStringToBytes, bytesToBinaryString, decodeEncodedWords, parseMimeMessage } from './mimeMessage';

const crlf = (lines: string[]) => lines.join('\r\n');
const b64 = (s: string | Uint8Array) => Buffer.from(s as string).toString('base64');
/** A raw message as the binary string parseMimeMessage expects (UTF-8 text → one char per byte). */
const raw = (text: string) => bytesToBinaryString(new Uint8Array(Buffer.from(text, 'utf8')));

test('decodeEncodedWords: base64 and Q words, adjacent words joined', () => {
  assert.equal(decodeEncodedWords('=?UTF-8?B?WW91ciBib2FyZGluZyBwYXNzIOKciA==?='), 'Your boarding pass ✈');
  assert.equal(decodeEncodedWords('=?ISO-8859-1?Q?Caf=E9_ticket?='), 'Café ticket');
  assert.equal(decodeEncodedWords('=?UTF-8?Q?Air?= =?UTF-8?Q?_Astana?='), 'Air Astana');
  assert.equal(decodeEncodedWords('Plain subject'), 'Plain subject');
});

test('folded, encoded Subject header is unfolded and decoded; From and Date are read', () => {
  const msg = parseMimeMessage(
    raw(
      crlf([
        'From: Air Astana <noreply@info.airastana.com>',
        'Subject: =?UTF-8?B?WW91ciBib2FyZGluZw==?=',
        ' =?UTF-8?Q?_pass?=',
        'Date: Wed, 31 Dec 2025 06:22:53 +0000',
        'Content-Type: text/plain; charset=utf-8',
        '',
        'Hello'
      ])
    )
  );
  assert.equal(msg.subject, 'Your boarding pass');
  assert.equal(msg.from, 'Air Astana <noreply@info.airastana.com>');
  assert.equal(msg.date, 'Wed, 31 Dec 2025 06:22:53 +0000');
  assert.deepEqual(msg.textParts, ['Hello']);
});

test('multipart/alternative: quoted-printable text and base64 HTML are decoded', () => {
  const html = '<html><body><p>Flight KC 858 — café</p></body></html>';
  const msg = parseMimeMessage(
    raw(
      crlf([
        'Subject: Booking',
        'MIME-Version: 1.0',
        'Content-Type: multipart/alternative; boundary="b1"',
        '',
        'This is a multi-part message.',
        '--b1',
        'Content-Type: text/plain; charset=utf-8',
        'Content-Transfer-Encoding: quoted-printable',
        '',
        'Booking reference: =',
        'QX4TRB at the caf=C3=A9',
        '--b1',
        'Content-Type: text/html; charset="UTF-8"',
        'Content-Transfer-Encoding: base64',
        '',
        b64(html),
        '--b1--',
        ''
      ])
    )
  );
  assert.equal(msg.textParts.length, 1);
  assert.ok(msg.textParts[0].includes('Booking reference: QX4TRB'), msg.textParts[0]);
  assert.ok(msg.textParts[0].includes('café'), msg.textParts[0]);
  assert.deepEqual(msg.htmlParts, [html]);
});

test('8-bit ISO-8859-1 body is decoded with its declared charset', () => {
  const head = 'Subject: x\r\nContent-Type: text/plain; charset=iso-8859-1\r\nContent-Transfer-Encoding: 8bit\r\n\r\n';
  const bytes = new Uint8Array([...Buffer.from(head, 'latin1'), 0x43, 0x61, 0x66, 0xe9]);
  const msg = parseMimeMessage(bytesToBinaryString(bytes));
  assert.deepEqual(msg.textParts, ['Café']);
});

test('PDF attachment with an RFC 2231 filename keeps its exact bytes', () => {
  const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x00, 0xff, 0x80, 0x0a]);
  const msg = parseMimeMessage(
    raw(
      crlf([
        'Subject: Your e-ticket',
        'Content-Type: multipart/mixed; boundary=outer',
        '',
        '--outer',
        'Content-Type: text/plain',
        '',
        'See attached',
        '--outer',
        'Content-Type: application/pdf',
        "Content-Disposition: attachment; filename*=UTF-8''ticket%20%E2%9C%88.pdf",
        'Content-Transfer-Encoding: base64',
        '',
        b64(pdf),
        '--outer--'
      ])
    )
  );
  assert.equal(msg.pdfAttachments.length, 1);
  assert.equal(msg.pdfAttachments[0].filename, 'ticket ✈.pdf');
  assert.deepEqual(Array.from(msg.pdfAttachments[0].bytes), Array.from(pdf));
  assert.ok(msg.attachmentNames.includes('ticket ✈.pdf'));
});

test('forwarded email (message/rfc822) contributes its parts; the outer subject is kept', () => {
  const msg = parseMimeMessage(
    raw(
      crlf([
        'Subject: Fwd: trip',
        'Content-Type: multipart/mixed; boundary="m"',
        '',
        '--m',
        'Content-Type: text/plain',
        '',
        'Forwarding this',
        '--m',
        'Content-Type: message/rfc822',
        '',
        'Subject: Inner booking',
        'Content-Type: text/html',
        '',
        '<p>Inner KC 858</p>',
        '--m--'
      ])
    )
  );
  assert.equal(msg.subject, 'Fwd: trip');
  assert.deepEqual(msg.htmlParts, ['<p>Inner KC 858</p>']);
  assert.deepEqual(msg.textParts, ['Forwarding this']);
});

test('missing closing boundary and unknown transfer encoding: readable parts still returned', () => {
  const msg = parseMimeMessage(
    raw(
      crlf([
        'Subject: broken',
        'Content-Type: multipart/mixed; boundary=zz',
        '',
        '--zz',
        'Content-Type: text/plain',
        'Content-Transfer-Encoding: x-weird',
        '',
        'still readable',
        '--zz',
        'Content-Type: text/html',
        '',
        '<b>last part</b>'
      ])
    )
  );
  assert.deepEqual(msg.textParts, ['still readable']);
  assert.deepEqual(msg.htmlParts, ['<b>last part</b>']);
});

test('LF line endings and a leading mbox "From " envelope line are accepted', () => {
  const msg = parseMimeMessage(
    raw(['From 123@xxx Wed Dec 31 06:22:53 2025', 'Subject: LF only', 'Content-Type: text/plain', '', 'Body here'].join('\n'))
  );
  assert.equal(msg.subject, 'LF only');
  assert.deepEqual(msg.textParts, ['Body here']);
});

test('a file with no headers is treated as one body', () => {
  const html = parseMimeMessage(raw('<html><body>KC 858</body></html>'));
  assert.equal(html.htmlParts.length, 1);
  assert.equal(html.subject, '');
  const text = parseMimeMessage(raw('Flight KC 858 from SCO to ALA\nSubject: Trip'));
  assert.equal(text.textParts.length, 1);
  assert.equal(text.subject, 'Trip');
});

test('broken base64 in one part does not stop the other parts', () => {
  const msg = parseMimeMessage(
    raw(
      crlf([
        'Content-Type: multipart/mixed; boundary=q',
        '',
        '--q',
        'Content-Type: text/plain',
        'Content-Transfer-Encoding: base64',
        '',
        '@@@',
        '--q',
        'Content-Type: text/plain',
        '',
        'good part',
        '--q--'
      ])
    )
  );
  assert.ok(msg.textParts.includes('good part'));
});

test('binary string conversion round-trips every byte value', () => {
  const bytes = new Uint8Array(100000);
  for (let i = 0; i < bytes.length; i++) bytes[i] = i % 256;
  const back = binaryStringToBytes(bytesToBinaryString(bytes));
  assert.equal(back.length, bytes.length);
  assert.deepEqual(Buffer.from(back), Buffer.from(bytes));
});

test('multipart with no boundary parameter: the boundary is taken from the first "--" line', () => {
  const msg = parseMimeMessage(
    raw(
      crlf([
        'Subject: Booking',
        'Content-Type: multipart/alternative',
        '',
        'This is a multi-part message in MIME format.',
        '--=_Part_17',
        'Content-Type: text/plain',
        '',
        'Flight AI 805 DEL to BOM',
        '--=_Part_17',
        'Content-Type: text/html',
        '',
        '<p>Flight AI 805</p>',
        '--=_Part_17--'
      ])
    )
  );
  assert.deepEqual(msg.textParts, ['Flight AI 805 DEL to BOM']);
  assert.equal(msg.htmlParts.length, 1);
});

test('base64 with stray characters, or padding in the middle, still decodes', () => {
  const text = 'Booking reference ABC123, flight AI 805';
  const enc = b64(text);
  const withJunk = enc.slice(0, 8) + '!*' + enc.slice(8, 20) + '\u00a0' + enc.slice(20);
  const chunked = b64('Booking reference ') + b64('ABC123, flight AI 805');
  for (const body of [withJunk, chunked]) {
    const msg = parseMimeMessage(
      raw(crlf(['Content-Type: text/plain', 'Content-Transfer-Encoding: base64', '', body, '']))
    );
    assert.deepEqual(msg.textParts.map((t) => t.trim()), [text], body);
  }
});
