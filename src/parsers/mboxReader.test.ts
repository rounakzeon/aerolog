import test from 'node:test';
import assert from 'node:assert/strict';
import { LineBuffer, OVERLONG_LINE, readMboxMessages, type MboxMessage, type MboxReadStats } from './mboxReader';

function streamOf(text: string, chunkSize: number): ReadableStream<Uint8Array> {
  const bytes = new Uint8Array(Buffer.from(text, 'latin1'));
  let off = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (off >= bytes.length) {
        controller.close();
        return;
      }
      controller.enqueue(bytes.slice(off, off + chunkSize));
      off += chunkSize;
    }
  });
}

async function collect(stream: ReadableStream<Uint8Array>, opts?: Parameters<typeof readMboxMessages>[1]) {
  const out: MboxMessage[] = [];
  for await (const m of readMboxMessages(stream, opts)) out.push(m);
  return out;
}

const threeLf = [
  'From 1@xxx Wed Dec 31 06:22:53 2025',
  'Subject: one',
  '',
  'Body one',
  'From 2@xxx Thu Jan 01 07:00:00 2026',
  'Subject: two',
  '',
  'Body two',
  'From 3@xxx Fri Jan 02 08:00:00 2026',
  'Subject: three',
  '',
  'Body three',
  ''
].join('\n');

test('splits three messages at "From " lines, whatever the chunk size', async () => {
  for (const size of [1, 2, 3, 7, 64, 100000]) {
    const msgs = await collect(streamOf(threeLf, size));
    assert.equal(msgs.length, 3, `chunk ${size}`);
    assert.deepEqual(
      msgs.map((m) => m.raw.split('\n')[0]),
      ['Subject: one', 'Subject: two', 'Subject: three'],
      `chunk ${size}`
    );
    assert.ok(msgs[1].raw.includes('Body two'));
    assert.ok(!msgs[0].raw.includes('From 2@'), 'separator is not part of the previous message');
  }
});

test('CRLF files split the same way and keep their CRLF line endings', async () => {
  const crlf = threeLf.replace(/\n/g, '\r\n');
  for (const size of [1, 5, 100000]) {
    const msgs = await collect(streamOf(crlf, size));
    assert.equal(msgs.length, 3, `chunk ${size}`);
    assert.ok(msgs[0].raw.startsWith('Subject: one\r\n\r\nBody one'), JSON.stringify(msgs[0].raw));
  }
});

test('">From " body lines are unescaped once; "Fromage" does not start a message', async () => {
  const text = ['From a', 'Subject: s', '', '>From the gate', '>>From x', 'Fromage is cheese', ''].join('\n');
  const msgs = await collect(streamOf(text, 3));
  assert.equal(msgs.length, 1);
  assert.ok(msgs[0].raw.includes('\nFrom the gate\n'), msgs[0].raw);
  assert.ok(msgs[0].raw.includes('\n>From x\n'), msgs[0].raw);
  assert.ok(msgs[0].raw.includes('Fromage is cheese'));
});

test('text before the first "From " line is ignored', async () => {
  const msgs = await collect(streamOf('garbage line\nmore\n' + threeLf, 4));
  assert.equal(msgs.length, 3);
  assert.ok(!msgs[0].raw.includes('garbage'));
});

test('a message over the size limit is skipped and counted; its neighbours are kept', async () => {
  const big = 'x'.repeat(200);
  const text = ['From 1', 'Subject: small', '', 'ok', 'From 2', 'Subject: big', '', big, 'From 3', 'Subject: last', '', 'ok', ''].join('\n');
  const stats: MboxReadStats = { oversized: 0 };
  const msgs = await collect(streamOf(text, 16), { maxMessageBytes: 50, stats });
  assert.deepEqual(
    msgs.map((m) => m.raw.split('\n')[0]),
    ['Subject: small', 'Subject: last']
  );
  assert.equal(stats.oversized, 1);
});

test('bytesRead of the last message is the whole file', async () => {
  const msgs = await collect(streamOf(threeLf, 10));
  assert.equal(msgs[msgs.length - 1].bytesRead, Buffer.byteLength(threeLf, 'latin1'));
});

test('stopping early releases the stream', async () => {
  const stream = streamOf(threeLf, 8);
  for await (const m of readMboxMessages(stream)) {
    assert.ok(m.raw.startsWith('Subject: one'));
    break;
  }
  assert.equal(stream.locked, false);
});

test('an unescaped body line starting "From " does not split a message when separators carry a date', async () => {
  const text = [
    'From 1789@xxx Wed Dec 31 06:22:53 +0000 2025',
    'Subject: Your trip',
    '',
    'From Delhi to Mumbai on 12 Mar, flight AI 805',
    'Booking reference ABC123',
    '',
    'From 1790@xxx Thu Jan  1 07:00:00 +0000 2026',
    'Subject: two',
    '',
    'Body two',
    ''
  ].join('\n');
  for (const size of [1, 7, 100000]) {
    const msgs = await collect(streamOf(text, size));
    assert.equal(msgs.length, 2, `chunk size ${size}`);
    assert.match(msgs[0].raw, /From Delhi to Mumbai on 12 Mar, flight AI 805\nBooking reference ABC123/);
    assert.match(msgs[1].raw, /^Subject: two/);
  }
});

test('separators without a date still split messages (other mail programs)', async () => {
  const text = ['From alice@example.com', 'Subject: one', '', 'Body one', 'From bob@example.com', 'Subject: two', '', 'Body two', ''].join('\n');
  const msgs = await collect(streamOf(text, 3));
  assert.deepEqual(
    msgs.map((m) => m.raw.split('\n')[0]),
    ['Subject: one', 'Subject: two']
  );
});

test('without dated separators, a body line starting "From " splits only when headers follow it', async () => {
  const text = [
    'From alice@example.com',
    'Subject: one',
    '',
    'Hi,',
    'From here we went straight to gate 12.',
    'Seat 14A, flight AI 805',
    '',
    'From bob@example.com',
    'Subject: two',
    '',
    'Body two',
    ''
  ].join('\n');
  for (const size of [1, 5, 100000]) {
    const msgs = await collect(streamOf(text, size));
    assert.equal(msgs.length, 2, `chunk size ${size}`);
    assert.match(msgs[0].raw, /From here we went straight to gate 12\.\nSeat 14A, flight AI 805/);
    assert.match(msgs[1].raw, /^Subject: two/);
  }
});

test('a "From " line at the very end of the file stays in its message', async () => {
  const msgs = await collect(streamOf('From a@b\nSubject: one\n\nBody\nFrom the team', 4));
  assert.equal(msgs.length, 1);
  assert.match(msgs[0].raw, /Body\nFrom the team$/);
});

test('LineBuffer never holds more than its limit while a line has no end', () => {
  const buf = new LineBuffer(10);
  const out: (string | typeof OVERLONG_LINE)[] = [];
  out.push(...buf.push('ok\n'));
  for (let i = 0; i < 1000; i++) {
    out.push(...buf.push('abcdefg'));
    assert.ok(buf.held <= 10, `held ${buf.held} after chunk ${i}`);
  }
  out.push(...buf.push('xyz\nnext\npart'));
  out.push(...buf.end());
  assert.deepEqual(out, ['ok\n', OVERLONG_LINE, 'next\n', 'part']);
});

test('a message with a line longer than the limit is skipped and counted; the next one is kept', async () => {
  const text = 'From a@b\nSubject: one\n\n' + 'x'.repeat(500) + '\nFrom c@d\nSubject: two\n\nBody two\n';
  const stats: MboxReadStats = { oversized: 0 };
  const msgs = await collect(streamOf(text, 7), { maxMessageBytes: 100, stats });
  assert.equal(stats.oversized, 1);
  assert.deepEqual(msgs.map((m) => m.raw.split('\n')[0]), ['Subject: two']);
});
