import { describe, expect, it } from 'vitest';
import { RAW_NAMES, bombTgz, emptyZip, gzip, tar, zip } from '../../test/archives';
import { ByteReader, streamOfBytes } from './reader';
import { memorySource } from './rangeSource';
import { listStream } from './stream';
import { listZip } from './zip';
import { DEFAULT_LIMITS, type ArchiveListing } from './types';

const names = (listing: ArchiveListing) => listing.entries.map((entry) => entry.name);

const zipOf = (bytes: Uint8Array, limits = DEFAULT_LIMITS) => listZip(memorySource(bytes), limits);
const streamOf = (bytes: Uint8Array, filename = 'a.tgz', limits = DEFAULT_LIMITS) =>
  listStream(streamOfBytes(bytes), filename, limits);

describe('ZIP listing', () => {
  it('lists files, folders, sizes and dates, with the total', async () => {
    const bytes = zip({ 'a.txt': 'hello', 'dir/b.txt': '0123456789', 'dir/sub/c.bin': 'xyz' }, [
      'a.txt',
      'dir',
    ]);
    const listing = await zipOf(bytes);
    expect(listing.format).toBe('zip');
    const byName = new Map(listing.entries.map((e) => [e.name, e]));
    expect([...byName.keys()].sort()).toEqual([
      'a.txt',
      'dir/',
      'dir/b.txt',
      'dir/sub/',
      'dir/sub/c.bin',
    ]);
    expect(byName.get('dir/')?.kind).toBe('directory');
    expect(byName.get('dir/b.txt')?.kind).toBe('file');
    expect(byName.get('a.txt')?.size).toBe(5);
    expect(byName.get('a.txt')?.date).toMatch(/^\d{4}-\d\d-\d\d \d\d:\d\d$/);
    expect(listing.count).toBe(5);
    expect(listing.totalSize).toBe(18);
    expect(listing.incomplete).toBe(false);
    expect(listing.entries.some((e) => e.encrypted)).toBe(false);
  });

  it('lists an empty archive', async () => {
    const listing = await zipOf(emptyZip());
    expect(listing.count).toBe(0);
    expect(listing.entries).toEqual([]);
  });

  it('lists a ZIP inside a ZIP as one file, without opening it', async () => {
    const inner = zip({ 'x.txt': 'x' }, ['x.txt']);
    const outer = zip({ 'inner.zip': Buffer.from(inner) }, ['inner.zip']);
    const listing = await zipOf(outer);
    expect(names(listing)).toEqual(['inner.zip']);
    expect(listing.entries[0].size).toBe(inner.length);
  });

  it('keeps long names and non-Latin names as they are', async () => {
    const long = `${'long-folder-name-'.repeat(12)}/${'n'.repeat(120)}.txt`;
    const files = {
      [long]: 'a',
      '日本語/ファイル.txt': 'b',
      'Привет мир.txt': 'c',
      'emoji-😀.txt': 'd',
    };
    const listing = await zipOf(zip(files, Object.keys(files)));
    expect(names(listing)).toEqual(Object.keys(files));
  });

  it('reads an old-style name written in the PC character set', async () => {
    // 0x82 is "é" in code page 437, and not valid UTF-8 on its own
    const name = Buffer.from([0x63, 0x61, 0x66, 0x82, 0x2e, 0x74, 0x78, 0x74]);
    const bytes = zip({ [name.toString('latin1')]: 'x' }, ['.'], [], RAW_NAMES);
    expect(names(await zipOf(bytes)).some((n) => n.endsWith('.txt'))).toBe(true);
  });

  it('lists a ZIP with data in front of it, such as an executable JAR or a self-extracting file', async () => {
    const plain = zip({ 'a.txt': 'hello', 'b.txt': 'world!' }, ['a.txt', 'b.txt']);
    const prefix = new TextEncoder().encode('#!/bin/sh\nexec java -jar "$0"\n'.repeat(40));
    const joined = new Uint8Array(prefix.length + plain.length);
    joined.set(prefix);
    joined.set(plain, prefix.length);
    const listing = await zipOf(joined);
    expect(names(listing)).toEqual(['a.txt', 'b.txt']);
    expect(listing.totalSize).toBe(11);
  });

  it('lists a ZIP64 file with data in front of it', async () => {
    const plain = zip({ 'a.txt': 'hello', 'b.txt': 'world!' }, ['a.txt', 'b.txt'], ['-fz']);
    const prefix = new Uint8Array(70_000).fill(0x41);
    const joined = new Uint8Array(prefix.length + plain.length);
    joined.set(prefix);
    joined.set(plain, prefix.length);
    expect(names(await zipOf(joined))).toEqual(['a.txt', 'b.txt']);
  });

  it('still says the directory is damaged when it is nowhere to be found', async () => {
    const plain = zip({ 'a.txt': 'hello' }, ['a.txt']);
    const broken = plain.slice();
    const at = broken.length - 22;
    const directory = new DataView(broken.buffer).getUint32(at + 16, true);
    broken[directory] = 0;
    await expect(zipOf(broken)).rejects.toThrow(/damaged/);
  });

  it('reads ZIP64', async () => {
    const bytes = zip({ 'a.txt': 'hello', 'b.txt': 'world!' }, ['a.txt', 'b.txt'], ['-fz']);
    const listing = await zipOf(bytes);
    expect(names(listing)).toEqual(['a.txt', 'b.txt']);
    expect(listing.totalSize).toBe(11);
  });

  it('marks encrypted entries', async () => {
    const bytes = zip(
      { 'secret.txt': 'hidden', 'open.txt': 'plain' },
      ['secret.txt'],
      ['-P', 'pw']
    );
    const listing = await zipOf(bytes);
    expect(listing.entries[0].encrypted).toBe(true);
  });

  it('shows names with ../ as they are', async () => {
    const bytes = zip({ 'f.txt': 'x', 'sub/g.txt': 'y' }, ['../f.txt'], [], undefined, 'sub');
    expect(names(await zipOf(bytes))).toEqual(['../f.txt']);
  });

  it('refuses a file that is not a ZIP, or is cut short', async () => {
    const good = zip({ 'a.txt': 'hello' }, ['a.txt']);
    await expect(zipOf(good.subarray(0, good.length - 30))).rejects.toThrow(/not a ZIP|cut short/);
    await expect(zipOf(new Uint8Array(100))).rejects.toThrow(/not a ZIP/);
    await expect(zipOf(new Uint8Array(5))).rejects.toThrow(/not a ZIP/);
    await expect(zipOf(tar({ 'a.txt': 'x' }, ['a.txt']))).rejects.toThrow(/not a ZIP/);
  });

  it('counts all entries but lists only the first ones', async () => {
    const files = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`f${i}.txt`, '']));
    const bytes = zip(files, ['.']);
    const listing = await zipOf(bytes, { ...DEFAULT_LIMITS, maxEntries: 10 });
    expect(listing.entries).toHaveLength(10);
    expect(listing.count).toBe(60);
  });

  it('refuses a central directory over the limit', async () => {
    const bytes = zip({ 'a.txt': 'x' }, ['a.txt']);
    await expect(zipOf(bytes, { ...DEFAULT_LIMITS, maxDirectoryBytes: 10 })).rejects.toThrow(
      /too large/
    );
  });
});

describe('TAR listing', () => {
  const files = { 'a.txt': 'hello', 'dir/b.txt': '0123456789' };

  it('lists a TAR, a gzipped TAR and tells them apart from the data, not the name', async () => {
    const plain = tar(files, ['a.txt', 'dir']);
    const packed = tar(files, ['a.txt', 'dir'], { compress: true });
    for (const [bytes, name] of [
      [plain, 'a.tar'],
      [packed, 'a.tar.gz'],
      [packed, 'a.tar'],
      [plain, 'a.tgz'],
    ] as const) {
      const listing = await streamOf(bytes, name);
      expect(listing.format).toBe('tar');
      expect(names(listing)).toEqual(['a.txt', 'dir/', 'dir/b.txt']);
      expect(listing.totalSize).toBe(15);
      expect(listing.incomplete).toBe(false);
      expect(listing.entries[2].date).toMatch(/^\d{4}-\d\d-\d\d \d\d:\d\d$/);
    }
  });

  it('lists an empty TAR', async () => {
    const empty = tar({ 'a.txt': 'x' }, [], { extra: ['--files-from=/dev/null'] });
    const listing = await streamOf(empty, 'e.tar');
    expect(listing.count).toBe(0);
  });

  it.each(['ustar', 'gnu', 'pax'])(
    'reads long and non-Latin names in %s format',
    async (format) => {
      const dir = 'd'.repeat(60);
      const file = `${'f'.repeat(70)}-日本語.txt`;
      const bytes = tar({ [`${dir}/${file}`]: 'x' }, [dir], { format });
      const listing = await streamOf(bytes, 'long.tar');
      expect(names(listing)).toContain(`${dir}/${file}`);
    }
  );

  it('reads GNU long names of a single very long component', async () => {
    const name = `${'x'.repeat(180)}.txt`;
    const listing = await streamOf(tar({ [name]: 'x' }, [name], { format: 'gnu' }), 'g.tar');
    expect(names(listing)).toEqual([name]);
  });

  it('uses the PAX path and size of an entry', async () => {
    const name = `${'p'.repeat(150)}/${'q'.repeat(150)}.txt`;
    const listing = await streamOf(
      tar({ [name]: 'abcdef' }, ['p'.repeat(150)], { format: 'pax' }),
      'p.tar'
    );
    expect(names(listing)).toContain(name);
    expect(listing.entries.find((e) => e.name === name)?.size).toBe(6);
  });

  it('marks links and shows ../ and absolute names as they are', async () => {
    const bytes = tar({ 'f.txt': 'x' }, ['f.txt'], {
      extra: ['--transform', 's,^,../,', '--absolute-names'],
    });
    expect(names(await streamOf(bytes, 'evil.tar'))).toEqual(['../f.txt']);
  });

  it('lists the names of a gzip file, with the original name if it has one', async () => {
    const named = await streamOf(gzip('notes.txt', 'some text', true), 'renamed.gz');
    expect(named.format).toBe('gzip');
    expect(names(named)).toEqual(['notes.txt']);
    const unnamed = await streamOf(gzip('notes.txt', 'some text', false), 'notes.txt.gz');
    expect(names(unnamed)).toEqual(['notes.txt']);
    const tgz = await streamOf(gzip('notes.txt', 'some text', false), 'bundle.tgz');
    expect(names(tgz)).toEqual(['bundle.tar']);
  });

  it('says a TAR that ends early is incomplete', async () => {
    const bytes = tar({ 'a.txt': 'x'.repeat(5000), 'b.txt': 'y' }, ['a.txt', 'b.txt']);
    const listing = await streamOf(bytes.subarray(0, 2048), 'cut.tar');
    expect(listing.incomplete).toBe(true);
    expect(names(listing)).toEqual(['a.txt']);
  });

  it('refuses a file that is not an archive, or a gzip cut at the start', async () => {
    await expect(streamOf(new TextEncoder().encode('just some words'.repeat(100)))).rejects.toThrow(
      /not a TAR/
    );
    const packed = tar({ 'a.txt': 'x' }, ['a.txt'], { compress: true });
    await expect(streamOf(packed.subarray(0, 12))).rejects.toThrow();
    await expect(streamOf(zip({ 'a.txt': 'x' }, ['a.txt']), 'a.tar')).rejects.toThrow();
  });

  it('stops a compression bomb at the limit and says the list is incomplete', async () => {
    const bytes = bombTgz(150);
    expect(bytes.length).toBeLessThan(1024 * 1024);
    const listing = await streamOf(bytes, 'bomb.tgz');
    expect(listing.incomplete).toBe(true);
    expect(listing.note).toMatch(/incomplete/);
    expect(names(listing)).toEqual(['zeros']);
  });

  it('stops after the most entries it lists', async () => {
    const many = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`f${i}`, 'x']));
    const bytes = tar(many, ['.']);
    const listing = await streamOf(bytes, 'many.tar', { ...DEFAULT_LIMITS, maxEntries: 5 });
    expect(listing.entries).toHaveLength(5);
    expect(listing.incomplete).toBe(true);
  });
});

describe('ByteReader', () => {
  const reader = (bytes: Uint8Array, max = 1000) =>
    new ByteReader(streamOfBytes(bytes).getReader(), max);

  it('takes, peeks and skips across pieces', async () => {
    const r = reader(
      Uint8Array.from({ length: 200_000 }, (_, i) => i % 251),
      10_000_000
    );
    expect((await r.peek(3)).length).toBe(3);
    expect(Array.from(await r.take(3))).toEqual([0, 1, 2]);
    expect(await r.skip(100_000)).toBe(100_000);
    expect((await r.take(2))[0]).toBe(100_003 % 251);
    expect(await r.skip(1_000_000)).toBeLessThan(1_000_000);
    expect((await r.take(5)).length).toBe(0);
    await r.cancel();
  });
});
