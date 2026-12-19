import test from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { makeTar, makeZip } from './__fixtures__/node/archives';
import { archiveKind, readArchiveEntries, type ArchiveEntry, type ArchiveReadStats } from './archiveReader';

// ---- helpers ---------------------------------------------------------------------------------

const blobOf = (b: Buffer) => new Blob([new Uint8Array(b)]);
const text = async (s: ReadableStream<Uint8Array>) => Buffer.from(await new Response(s).arrayBuffer()).toString('utf8');

async function readAll(name: string, bytes: Buffer, stats?: ArchiveReadStats) {
  const out: { name: string; size: number; body: string }[] = [];
  for await (const e of readArchiveEntries(blobOf(bytes), name, { stats })) out.push({ name: e.name, size: e.size, body: await text(e.stream()) });
  return out;
}

const mbox = 'From 1@xxx Wed Dec 31 06:22:53 +0000 2025\nSubject: Your flight\n\nAI 805 DEL-BOM\n';

// ---- tests -----------------------------------------------------------------------------------

test('archiveKind recognises the archive names Google Takeout and others use', () => {
  assert.equal(archiveKind('takeout-20261219T101010Z-001.zip'), 'zip');
  assert.equal(archiveKind('takeout-20261219T101010Z-001.tgz'), 'tgz');
  assert.equal(archiveKind('export.TAR.GZ'), 'tgz');
  assert.equal(archiveKind('mail.tar'), 'tar');
  assert.equal(archiveKind('All mail.mbox.gz'), 'gz');
  assert.equal(archiveKind('ticket.pdf'), null);
  assert.equal(archiveKind('backup.tar.bz2'), null);
});

test('zip: deflated and stored files are read; folders are skipped', async () => {
  const zip = makeZip([
    { name: 'Takeout/', data: Buffer.alloc(0), method: 0 },
    { name: 'Takeout/Mail/All mail Including Spam and Trash.mbox', data: Buffer.from(mbox) },
    { name: 'Takeout/archive_browser.html', data: Buffer.from('<p>index</p>'), method: 0 }
  ]);
  assert.deepEqual(await readAll('takeout.zip', zip), [
    { name: 'Takeout/Mail/All mail Including Spam and Trash.mbox', size: mbox.length, body: mbox },
    { name: 'Takeout/archive_browser.html', size: 12, body: '<p>index</p>' }
  ]);
});

test('zip64: sizes and offsets in ZIP64 records, and a comment after the end record', async () => {
  const zip = makeZip(
    [
      { name: 'a.eml', data: Buffer.from('Subject: a\n\nA') },
      { name: 'b.mbox', data: Buffer.from(mbox) }
    ],
    { zip64: true, comment: 'made by a test' }
  );
  const got = await readAll('big.zip', zip);
  assert.deepEqual(got.map((e) => [e.name, e.body]), [['a.eml', 'Subject: a\n\nA'], ['b.mbox', mbox]]);
});

test('zip: an encrypted file is counted, not read; the others still are', async () => {
  const stats: ArchiveReadStats = { unreadable: 0 };
  const zip = makeZip([
    { name: 'secret.mbox', data: Buffer.from(mbox), encrypted: true, method: 0 },
    { name: 'open.eml', data: Buffer.from('Subject: hi\n\nx') }
  ]);
  const got = await readAll('mixed.zip', zip, stats);
  assert.deepEqual(got.map((e) => e.name), ['open.eml']);
  assert.equal(stats.unreadable, 1);
});

test('zip: a file that is not a zip throws a clear error', async () => {
  await assert.rejects(readAll('broken.zip', Buffer.from('this is not a zip file at all')), /not a zip/i);
});

test('tgz: files are read in order; PAX and GNU long names are used', async () => {
  const longName = 'Takeout/Mail/' + 'Very long label name '.repeat(6) + '.mbox';
  const tar = makeTar([
    { name: 'Takeout/', type: '5' },
    { name: 'Takeout/Mail/All mail.mbox', data: Buffer.from(mbox) },
    { name: longName, data: Buffer.from('Subject: pax\n\n1'), pax: true },
    { name: longName.replace('.mbox', '2.mbox'), data: Buffer.from('Subject: gnu\n\n2'), gnuLong: true },
    { name: 'Takeout/link', type: '2' }
  ]);
  const got = await readAll('takeout.tgz', gzipSync(tar));
  assert.deepEqual(got.map((e) => [e.name, e.body]), [
    ['Takeout/Mail/All mail.mbox', mbox],
    [longName, 'Subject: pax\n\n1'],
    [longName.replace('.mbox', '2.mbox'), 'Subject: gnu\n\n2']
  ]);
  assert.equal(got[0].size, mbox.length);
});

test('tar: an entry the caller does not read is skipped over', async () => {
  const tar = makeTar([
    { name: 'skip.bin', data: Buffer.alloc(3000, 7) },
    { name: 'keep.eml', data: Buffer.from('Subject: keep\n\nk') }
  ]);
  const names: string[] = [];
  let kept = '';
  for await (const e of readArchiveEntries(blobOf(tar), 'x.tar')) {
    names.push(e.name);
    if (e.name === 'keep.eml') kept = await text(e.stream());
  }
  assert.deepEqual(names, ['skip.bin', 'keep.eml']);
  assert.equal(kept, 'Subject: keep\n\nk');
});

test('tar: an entry read only in part is skipped to its end', async () => {
  const tar = makeTar([
    { name: 'big.mbox', data: Buffer.alloc(200000, 65) },
    { name: 'next.eml', data: Buffer.from('Subject: next\n\nn') }
  ]);
  const got: string[] = [];
  for await (const e of readArchiveEntries(blobOf(tar), 'x.tar')) {
    const reader = e.stream().getReader();
    const first = await reader.read();
    if (e.name === 'next.eml') got.push(Buffer.from(first.value!).toString('utf8'));
    await reader.cancel();
  }
  assert.deepEqual(got, ['Subject: next\n\nn']);
});

test('gz: a single compressed file is one entry, named without .gz', async () => {
  const got = await readAll('All mail.mbox.gz', gzipSync(Buffer.from(mbox)));
  assert.deepEqual(got.map((e) => [e.name, e.body]), [['All mail.mbox', mbox]]);
});

test('progress reports how much of the archive file has been read', async () => {
  const zip = makeZip([{ name: 'a.mbox', data: Buffer.from(mbox.repeat(50)) }]);
  const seen: number[] = [];
  for await (const e of readArchiveEntries(blobOf(zip), 'a.zip', { onProgress: (n) => seen.push(n) })) await text(e.stream());
  assert.ok(seen.length > 0);
  assert.ok(seen.every((n, i) => n >= (seen[i - 1] ?? 0) && n <= zip.length));

  const tgz = gzipSync(makeTar([{ name: 'a.mbox', data: Buffer.from(mbox.repeat(50)) }]));
  const seenTgz: number[] = [];
  for await (const e of readArchiveEntries(blobOf(tgz), 'a.tgz', { onProgress: (n) => seenTgz.push(n) })) await text(e.stream());
  assert.equal(seenTgz[seenTgz.length - 1], tgz.length);
});

export type { ArchiveEntry };
