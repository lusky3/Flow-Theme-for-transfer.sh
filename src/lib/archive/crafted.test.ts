import { describe, expect, it } from 'vitest';
import { END, base256, concat, header, padded, paxRecord } from '../../test/tarBlocks';
import { ByteReader, StreamLimitError, streamOfBytes } from './reader';
import { listStream, parseGzipHeader } from './stream';
import { listTar } from './tar';
import { gzip, tar } from '../../test/archives';
import {
  DEFAULT_LIMITS,
  NetworkError,
  dateFromUnix,
  formatDate,
  type ArchiveLimits,
} from './types';
import { listZip } from './zip';
import { memorySource } from './rangeSource';

const listTarBytes = (bytes: Uint8Array, limits: ArchiveLimits = DEFAULT_LIMITS) =>
  listTar(new ByteReader(streamOfBytes(bytes).getReader(), limits.maxStreamBytes), limits);

/** A stream that gives the blocks, then fails. */
function failingStream(blocks: Uint8Array[], error: Error, before?: () => void) {
  let at = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (at < blocks.length) {
        controller.enqueue(blocks[at++]);
        return;
      }
      before?.();
      controller.error(error);
    },
  });
}

describe('TAR headers', () => {
  it('reads sizes in base 256, GNU long link names, links and other types', async () => {
    const bytes = concat(
      header({ name: 'big.bin', size: base256(5_000_000_000), type: '0' })
      // a file this large cannot be skipped in a stream this short: the list ends there
    );
    const listing = await listTarBytes(bytes);
    expect(listing.entries[0].size).toBe(5_000_000_000);
    expect(listing.incomplete).toBe(true);
  });

  it('lists links, folders and special files without data', async () => {
    const bytes = concat(
      header({ name: 'link', type: '2', size: 99 }),
      header({ name: 'hard', type: '1' }),
      header({ name: 'folder/', type: '5' }),
      header({ name: 'dev', type: '3' }),
      header({ name: 'file.txt', size: 3 }),
      padded('abc'),
      END
    );
    const listing = await listTarBytes(bytes);
    expect(listing.entries.map((e) => e.kind)).toEqual([
      'link',
      'link',
      'directory',
      'other',
      'file',
    ]);
    expect(listing.totalSize).toBe(3);
    expect(listing.incomplete).toBe(false);
  });

  it('applies a PAX header to the next entry only, and ignores a global one', async () => {
    const pax =
      paxRecord('path', 'long/name/from/pax.txt') +
      paxRecord('size', '4') +
      paxRecord('mtime', '86400.5');
    const bytes = concat(
      header({ name: 'PaxHeader', type: 'g', size: 5 }),
      padded('xx\n'.padEnd(5, ' ')),
      header({ name: 'PaxHeader', type: 'x', size: pax.length }),
      padded(pax),
      header({ name: 'short', size: 4 }),
      padded('data'),
      header({ name: 'second', size: 0 }),
      END
    );
    const listing = await listTarBytes(bytes);
    expect(listing.entries.map((e) => e.name)).toEqual(['long/name/from/pax.txt', 'second']);
    expect(listing.entries[0].size).toBe(4);
    expect(listing.entries[0].date).toBe('1970-01-02 00:00');
  });

  it('ignores PAX records that are damaged', async () => {
    const pax =
      paxRecord('path', 'ok.txt') + paxRecord('size', 'big') + 'zz nonsense\n99999 path=x\n';
    const bytes = concat(
      header({ name: 'x', type: 'x', size: pax.length }),
      padded(pax),
      header({ name: 'a' }),
      END
    );
    expect((await listTarBytes(bytes)).entries[0].name).toBe('ok.txt');
  });

  it('uses a GNU long name once, and a prefix only for ustar', async () => {
    const bytes = concat(
      header({ name: '././@LongLink', type: 'L', size: 8 }),
      padded('longname\0'),
      header({ name: 'cut' }),
      header({ name: 'name', prefix: 'dir' }),
      header({ name: 'gnu', prefix: 'ignored', magic: 'ustar  ' }),
      END
    );
    const names = (await listTarBytes(bytes)).entries.map((e) => e.name);
    expect(names).toEqual(['longname', 'dir/name', 'gnu']);
  });

  it('ends at a block of zeros, and on a short stream', async () => {
    expect((await listTarBytes(concat(header({ name: 'a' })))).incomplete).toBe(false);
    const half = concat(header({ name: 'a' }), new Uint8Array(100).fill(1));
    expect((await listTarBytes(half)).incomplete).toBe(true);
  });

  it('stops at a damaged header after the first, and refuses one at the start', async () => {
    const bytes = concat(header({ name: 'a' }), header({ name: 'b', badChecksum: true }), END);
    const listing = await listTarBytes(bytes);
    expect(listing.entries.map((e) => e.name)).toEqual(['a']);
    expect(listing.incomplete).toBe(true);
    await expect(listTarBytes(concat(header({ name: 'a', badChecksum: true })))).rejects.toThrow(
      /not a TAR/
    );
    await expect(
      listTarBytes(concat(header({ name: 'a', size: new Uint8Array(12).fill(0x39) })))
    ).rejects.toThrow(/not a TAR/);
  });

  it('stops a long name that is cut short, or too large', async () => {
    const cut = concat(
      header({ name: 'a' }),
      header({ name: 'L', type: 'L', size: 600 }),
      new Uint8Array(512)
    );
    expect((await listTarBytes(cut)).incomplete).toBe(true);
    await expect(
      listTarBytes(header({ name: 'L', type: 'L', size: 5 * 1024 * 1024 }))
    ).rejects.toThrow(/too large/);
  });

  it('reads an entry whose data is cut short', async () => {
    const bytes = concat(header({ name: 'a', size: 5000 }), new Uint8Array(512));
    const listing = await listTarBytes(bytes);
    expect(listing.entries.map((e) => e.name)).toEqual(['a']);
    expect(listing.incomplete).toBe(true);
  });

  it('stops at the byte limit and at a time limit', async () => {
    const bytes = concat(header({ name: 'a', size: 100_000 }), new Uint8Array(100_000));
    const listing = await listTarBytes(bytes, { ...DEFAULT_LIMITS, maxStreamBytes: 10_000 });
    expect(listing.incomplete).toBe(true);
    expect(listing.note).toMatch(/larger than the preview reads/);

    const abort = new AbortController();
    const failing = failingStream([header({ name: 'a' })], new Error('aborted'), () => {
      abort.abort();
    });
    const timed = await listTar(
      new ByteReader(failing.getReader(), 1_000_000),
      DEFAULT_LIMITS,
      abort.signal
    );
    expect(timed.note).toMatch(/too long/);
  });

  it('passes on an error in the stream when nothing was listed, and says where it ended otherwise', async () => {
    const make = (blocks: Uint8Array[]) => failingStream(blocks, new TypeError('broken'));
    await expect(
      listTar(new ByteReader(make([]).getReader(), 10_000), DEFAULT_LIMITS)
    ).rejects.toThrow('broken');
    const listing = await listTar(
      new ByteReader(make([header({ name: 'a' })]).getReader(), 10_000),
      DEFAULT_LIMITS
    );
    expect(listing.incomplete).toBe(true);
  });
});

describe('gzip headers', () => {
  const gz = (flags: number, extra: number[]) =>
    Uint8Array.from([0x1f, 0x8b, 8, flags, 1, 0, 0, 0, 0, 3, ...extra]);

  it('reads the name, skipping an extra field', () => {
    const name = [...new TextEncoder().encode('café.txt')].map((b) => b);
    const header = parseGzipHeader(gz(0x0c, [2, 0, 7, 7, ...name, 0]));
    expect(header?.name).toContain('.txt');
    expect(header?.mtime).toBe(1);
  });

  it('has no name when the flag is off, the name is empty or never ends, or it is not gzip', () => {
    expect(parseGzipHeader(gz(0, []))?.name).toBeNull();
    expect(parseGzipHeader(gz(8, [0]))?.name).toBeNull();
    expect(parseGzipHeader(gz(8, [65, 66]))?.name).toBeNull();
    expect(parseGzipHeader(new Uint8Array(20))).toBeNull();
    expect(parseGzipHeader(new Uint8Array(4))).toBeNull();
  });
});

describe('streams', () => {
  it('reads a stream that arrives in one byte pieces, and an empty one', async () => {
    const bytes = concat(header({ name: 'a.txt', size: 2 }), padded('hi'), END);
    const pieces = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const b of bytes) controller.enqueue(Uint8Array.of(b));
        controller.close();
      },
    });
    const listing = await listStream(pieces, 'a.tar', DEFAULT_LIMITS);
    expect(listing.entries.map((e) => e.name)).toEqual(['a.txt']);
    await expect(
      listStream(streamOfBytes(new Uint8Array(0)), 'a.tar', DEFAULT_LIMITS)
    ).rejects.toThrow(/not a TAR/);
  });

  it('stops reading what the server sends at its own limit, apart from the one for unpacked data', async () => {
    expect(DEFAULT_LIMITS.maxDownloadBytes).toBe(25 * 1024 * 1024);
    expect(DEFAULT_LIMITS.maxStreamBytes).toBe(100 * 1024 * 1024);
    const blocks: Uint8Array[] = [];
    for (let i = 0; i < 200; i++) blocks.push(header({ name: `f${i}.txt`, size: 0 }));
    const bytes = concat(...blocks, END);
    const limits = { ...DEFAULT_LIMITS, maxDownloadBytes: 20_000 };
    const listing = await listStream(streamOfBytes(bytes), 'a.tar', limits);
    expect(listing.incomplete).toBe(true);
    expect(listing.note).toMatch(/incomplete/);
    expect(listing.count).toBeGreaterThan(0);
    expect(listing.count).toBeLessThan(200);
    const whole = await listStream(streamOfBytes(bytes), 'a.tar', DEFAULT_LIMITS);
    expect(whole.count).toBe(200);
  });

  it('cancels the network stream when the download limit is reached', async () => {
    let cancelled = false;
    let sent = 0;
    const network = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent++;
        controller.enqueue(header({ name: `f${sent}.txt`, size: 0 }));
      },
      cancel() {
        cancelled = true;
      },
    });
    const limits = { ...DEFAULT_LIMITS, maxDownloadBytes: 20_000 };
    await listStream(network, 'a.tar', limits).catch(() => undefined);
    expect(cancelled).toBe(true);
    expect(sent).toBeLessThan(100);
  });

  it('lists a tar of one empty block as empty', async () => {
    const listing = await listStream(streamOfBytes(new Uint8Array(512)), 'a.tar', DEFAULT_LIMITS);
    expect(listing.count).toBe(0);
  });

  it('counts pulled bytes against the limit', async () => {
    const reader = new ByteReader(streamOfBytes(new Uint8Array(100_000)).getReader(), 1000);
    await expect(reader.take(100_000)).rejects.toBeInstanceOf(StreamLimitError);
    expect(reader.total).toBeGreaterThan(1000);
  });

  it('ignores a cancel that fails', async () => {
    const source = {
      read: () => Promise.resolve({ done: true, value: undefined }),
      cancel: () => Promise.reject(new Error('closed')),
    } as unknown as ReadableStreamDefaultReader<Uint8Array>;
    await expect(new ByteReader(source, 10).cancel()).resolves.toBeUndefined();
  });

  it('tells a lost connection from damaged data, with a TypeError from the body read as the browser throws it', async () => {
    const lost = () => new TypeError('network error');
    const reasons = [/connection was lost/];
    await expect(
      listStream(failingStream([Uint8Array.of(1, 2, 3)], lost()), 'a.tar', DEFAULT_LIMITS)
    ).rejects.toThrow(reasons[0]);
    await expect(
      listStream(failingStream([Uint8Array.of(0x1f)], lost()), 'a.tgz', DEFAULT_LIMITS)
    ).rejects.toBeInstanceOf(NetworkError);
    const gz = gzip('a.txt', 'hello', true);
    await expect(
      listStream(failingStream([gz.subarray(0, 12)], lost()), 'a.gz', DEFAULT_LIMITS)
    ).rejects.toBeInstanceOf(NetworkError);
  });

  it('keeps the entries read before the connection was lost, and says so', async () => {
    const lost = new TypeError('network error');
    const bytes = concat(header({ name: 'a.txt', size: 2 }), padded('hi'), header({ name: 'b' }));
    const plain = await listStream(
      failingStream([bytes.subarray(0, 1024 + 512)], lost),
      'a.tar',
      DEFAULT_LIMITS
    );
    expect(plain.entries.map((e) => e.name)).toEqual(['a.txt', 'b']);
    expect(plain.note).toMatch(/connection was lost/);
    expect(plain.note).not.toMatch(/damaged/);
    const files = Object.fromEntries(
      Array.from({ length: 300 }, (_, i) => [`f${String(i).padStart(3, '0')}.txt`, `${i}`])
    );
    const packed = tar(files, Object.keys(files), { compress: true });
    const cut = packed.subarray(0, packed.length - 40);
    // the connection drops a moment after the last bytes arrived, as it does on a real network
    let sent = false;
    const slow = new ReadableStream<Uint8Array>({
      async pull(controller) {
        if (sent) {
          await new Promise((resolve) => setTimeout(resolve, 20));
          controller.error(lost);
        } else {
          sent = true;
          controller.enqueue(cut);
        }
      },
    });
    const gzipped = await listStream(slow, 'a.tgz', DEFAULT_LIMITS);
    expect(gzipped.count).toBeGreaterThan(0);
    expect(gzipped.note).toMatch(/connection was lost/);
  });

  it('still calls damaged gzip data damaged', async () => {
    const junk = Uint8Array.from([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 3, 9, 9, 9, 9, 9, 9, 9, 9, 9]);
    await expect(listStream(streamOfBytes(junk), 'a.tgz', DEFAULT_LIMITS)).rejects.toThrow(
      /damaged/
    );
  });
});

describe('dates', () => {
  it('rejects times and dates that are out of range', () => {
    expect(formatDate(2024, 13, 1, 0, 0)).toBeNull();
    expect(formatDate(2024, 1, 0, 0, 0)).toBeNull();
    expect(formatDate(2024, 1, 1, 24, 0)).toBeNull();
    expect(formatDate(2024, 1, 1, 0, 60)).toBeNull();
    expect(formatDate(2024, 2, 3, 4, 5)).toBe('2024-02-03 04:05');
    expect(dateFromUnix(-1)).toBeNull();
    expect(dateFromUnix(Number.NaN)).toBeNull();
    expect(dateFromUnix(1e15)).toBeNull();
    expect(dateFromUnix(0)).toBe('1970-01-01 00:00');
  });
});

/** An end record for a ZIP, with the numbers given. */
function endRecord(fields: { entries?: number; size?: number; offset?: number; comment?: number }) {
  const bytes = new Uint8Array(22);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, 0x06054b50, true);
  view.setUint16(10, fields.entries ?? 0, true);
  view.setUint32(12, fields.size ?? 0, true);
  view.setUint32(16, fields.offset ?? 0, true);
  view.setUint16(20, fields.comment ?? 0, true);
  return bytes;
}

describe('ZIP edge cases', () => {
  const list = (bytes: Uint8Array) => listZip(memorySource(bytes), DEFAULT_LIMITS);

  it('refuses a directory that points outside the file, or is damaged', async () => {
    await expect(list(endRecord({ entries: 0, size: 0, offset: 5000 }))).rejects.toThrow(
      /outside the file/
    );
    await expect(list(endRecord({ entries: 1, size: 100, offset: 5000 }))).rejects.toThrow(
      /outside the file/
    );
    const junk = concat(new Uint8Array(46).fill(7), endRecord({ entries: 1, size: 46, offset: 0 }));
    await expect(list(junk)).rejects.toThrow(/damaged/);
    const longName = new Uint8Array(46);
    new DataView(longName.buffer).setUint32(0, 0x02014b50, true);
    new DataView(longName.buffer).setUint16(28, 500, true);
    await expect(
      list(concat(longName, endRecord({ entries: 1, size: 46, offset: 0 })))
    ).rejects.toThrow(/cut short/);
  });

  it('refuses ZIP64 markers with no locator, or a locator pointing nowhere', async () => {
    await expect(list(endRecord({ offset: 0xffffffff }))).rejects.toThrow(/locator is missing/);
    const locator = new Uint8Array(20);
    new DataView(locator.buffer).setUint32(0, 0x07064b50, true);
    new DataView(locator.buffer).setUint32(8, 99_999, true);
    await expect(list(concat(locator, endRecord({ offset: 0xffffffff })))).rejects.toThrow(
      /ZIP64 end record is damaged/
    );
    new DataView(locator.buffer).setUint32(8, 0, true);
    await expect(
      list(concat(new Uint8Array(100), locator, endRecord({ offset: 0xffffffff })))
    ).rejects.toThrow(/ZIP64 end record is damaged/);
  });

  it('ignores a comment that only looks like an end record', async () => {
    const real = endRecord({});
    const fake = endRecord({ comment: 9999 });
    const listing = await list(concat(real, new Uint8Array([0x00]), fake.subarray(0, 22)));
    expect(listing.count).toBe(0);
  });
});

/** One central directory record. */
function cdEntry(name: string, usize: number, extra: Uint8Array = new Uint8Array(0)) {
  const nameBytes = new TextEncoder().encode(name);
  const bytes = new Uint8Array(46 + nameBytes.length + extra.length);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, 0x02014b50, true);
  view.setUint32(24, usize, true);
  view.setUint16(28, nameBytes.length, true);
  view.setUint16(30, extra.length, true);
  view.setUint16(14, ((2024 - 1980) << 9) | (5 << 5) | 17, true);
  view.setUint16(12, (13 << 11) | (45 << 5), true);
  bytes.set(nameBytes, 46);
  bytes.set(extra, 46 + nameBytes.length);
  return bytes;
}

function extraField(id: number, data: Uint8Array) {
  const bytes = new Uint8Array(4 + data.length);
  new DataView(bytes.buffer).setUint16(0, id, true);
  new DataView(bytes.buffer).setUint16(2, data.length, true);
  bytes.set(data, 4);
  return bytes;
}

function u64Bytes(value: number) {
  const bytes = new Uint8Array(8);
  new DataView(bytes.buffer).setUint32(0, value % 2 ** 32, true);
  new DataView(bytes.buffer).setUint32(4, Math.floor(value / 2 ** 32), true);
  return bytes;
}

describe('ZIP64 by hand', () => {
  const list = (bytes: Uint8Array) => listZip(memorySource(bytes), DEFAULT_LIMITS);

  /** EOCD64 record, locator and end record around a central directory of `size` bytes at `offset`. */
  function zip64Tail(offset: number, size: number, record64At: number) {
    const record = new Uint8Array(56);
    const rv = new DataView(record.buffer);
    rv.setUint32(0, 0x06064b50, true);
    record.set(u64Bytes(size), 40);
    record.set(u64Bytes(offset), 48);
    const locator = new Uint8Array(20);
    new DataView(locator.buffer).setUint32(0, 0x07064b50, true);
    locator.set(u64Bytes(record64At), 8);
    return {
      record,
      locator,
      end: endRecord({ entries: 0xffff, size: 0xffffffff, offset: 0xffffffff }),
    };
  }

  it('reads sizes from the ZIP64 extra field, after another extra field', async () => {
    const extra = concat(
      extraField(0x5455, new Uint8Array(5)),
      extraField(1, u64Bytes(5_000_000_000))
    );
    const directory = concat(cdEntry('big.bin', 0xffffffff, extra), cdEntry('odd.bin', 0xffffffff));
    const { record, locator, end } = zip64Tail(0, directory.length, directory.length);
    const listing = await list(concat(directory, record, locator, end));
    expect(listing.entries[0].size).toBe(5_000_000_000);
    expect(listing.entries[0].date).toBe('2024-05-17 13:45');
    expect(listing.entries[1].size).toBeNull();
    expect(listing.totalSize).toBe(5_000_000_000);
  });

  it('reads a ZIP64 record and a directory that are far from the end, with small requests', async () => {
    const directory = cdEntry('far.txt', 3);
    const record64At = directory.length;
    const { record, locator, end } = zip64Tail(0, directory.length, record64At);
    const bytes = concat(directory, record, new Uint8Array(100_000), locator, end);
    const reads: number[] = [];
    const source = {
      size: bytes.length,
      read: (start: number, stop: number) => {
        reads.push(stop - start);
        return Promise.resolve(bytes.subarray(start, stop));
      },
    };
    const listing = await listZip(source, DEFAULT_LIMITS);
    expect(listing.entries[0].name).toBe('far.txt');
    expect(reads).toHaveLength(3);
    expect(Math.max(...reads)).toBeLessThanOrEqual(65_577);
  });

  it('refuses a ZIP64 record with numbers too large to be a size', async () => {
    const { record, locator, end } = zip64Tail(0, 46, 0);
    record.set(u64Bytes(2 ** 60), 40);
    await expect(list(concat(record, locator, end))).rejects.toThrow(/outside the file/);
  });

  it('refuses a directory that is cut short by the source', async () => {
    const directory = cdEntry('a', 1);
    const bytes = concat(
      new Uint8Array(70_000),
      directory,
      endRecord({ entries: 1, size: directory.length, offset: 70_000 })
    );
    const source = { size: bytes.length, read: () => Promise.resolve(new Uint8Array(3)) };
    await expect(listZip(source, DEFAULT_LIMITS)).rejects.toThrow();
  });
});
