// Every TIFF fixture of the end-to-end tests, decoded here in Node and compared with the pixels libtiff
// gave for the same file (see e2e/photo-fixtures/make-tiffs.py). The browser runs the same files in
// e2e/photos-tiff.e2e.mjs; this is the fast check of the same code.
import { readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { checkComplete, readTiffInfo, unsupportedDetail } from './tiffInfo';
import { inflateInto, jpegSize, lzwInto, readRows, toRgba } from './tiffPixels';

const DIR = 'e2e/photo-fixtures/tiff/';
interface Shown {
  file: string;
  expected: string;
  width: number;
  height: number;
  tolerance: number;
  alpha: boolean;
}
const manifest = JSON.parse(readFileSync(`${DIR}manifest.json`, 'utf8')) as {
  shown: Shown[];
  refused: { file: string; reason: string }[];
  damaged: string[];
};
const load = (name: string) => new Uint8Array(readFileSync(DIR + name));

function decode(bytes: Uint8Array): Uint8ClampedArray {
  const info = readTiffInfo(bytes);
  if (!info) throw new Error('no header');
  expect(unsupportedDetail(info)).toBeNull();
  checkComplete(info, bytes.length);
  return toRgba(info, readRows(info, bytes));
}

describe('TIFF files that are promised', () => {
  it.each(manifest.shown.map((entry) => [entry.file, entry] as const))(
    '%s has the pixels libtiff decodes',
    (_name, entry) => {
      const expected = new Uint8Array(readFileSync(`${DIR}expected/${entry.expected}.rgba`));
      const shown = decode(load(entry.file));
      expect(shown.length).toBe(entry.width * entry.height * 4);
      let largest = 0;
      for (const [i, want] of expected.entries()) {
        const opaque = !entry.alpha || expected[i - (i % 4) + 3] === 255;
        if (i % 4 === 3 || opaque) largest = Math.max(largest, Math.abs((shown[i] ?? 0) - want));
      }
      expect(largest).toBeLessThanOrEqual(Math.max(entry.tolerance, 1));
    }
  );
});

describe('TIFF files that are not promised', () => {
  it.each(manifest.refused.map((entry) => [entry.file, entry.reason] as const))(
    '%s is refused with its own reason',
    (name, reason) => {
      const info = readTiffInfo(load(name));
      expect(info).not.toBeNull();
      const detail = unsupportedDetail(info as NonNullable<typeof info>);
      expect(detail?.toLowerCase()).toContain(reason.toLowerCase());
      expect(detail).not.toMatch(/damaged/);
    }
  );

  it.each(manifest.damaged)('%s is damaged, because its strips are not all in the file', (name) => {
    const bytes = load(name);
    const info = readTiffInfo(bytes);
    expect(unsupportedDetail(info as NonNullable<typeof info>)).toBeNull();
    expect(() => {
      checkComplete(info as NonNullable<typeof info>, bytes.length);
    }).toThrow(/not all in the file/);
  });

  it('names a compression it does not know by its number', () => {
    const base = readTiffInfo(load('rgb8-strips-none-le.tif')) as NonNullable<
      ReturnType<typeof readTiffInfo>
    >;
    expect(unsupportedDetail({ ...base, compression: 12345 })).toBe(
      'compression 12345 compression'
    );
    expect(unsupportedDetail({ ...base, compression: 3 })).toBe('CCITT Group 3 compression');
    expect(unsupportedDetail({ ...base, predictor: 3 })).toBe('a floating point predictor');
    expect(unsupportedDetail({ ...base, fillOrder: 2 })).toBe('reversed bit order');
    expect(unsupportedDetail({ ...base, photometric: 8 })).toBe('CIE L*a*b* colours');
  });

  it('is damaged when an uncompressed strip is longer than what is left of the file', () => {
    const bytes = load('rgb8-strips-none-le.tif');
    const info = readTiffInfo(bytes) as NonNullable<ReturnType<typeof readTiffInfo>>;
    expect(() => {
      checkComplete(info, bytes.length - 5);
    }).toThrow();
  });

  it('is not a TIFF when the first directory is outside the file', () => {
    expect(readTiffInfo(Uint8Array.from([0x49, 0x49, 0x2a, 0, 0xff, 0xff, 0, 0]))).toBeNull();
    expect(readTiffInfo(new Uint8Array(4))).toBeNull();
  });
});

/** The bytes of a fixture with the first value of one tag changed (little-endian files, SHORT or LONG values). */
function withTag(name: string, tag: number, value: number): Uint8Array {
  const bytes = load(name);
  const view = new DataView(bytes.buffer);
  const at = view.getUint32(4, true);
  for (let i = 0; i < view.getUint16(at, true); i++) {
    const entry = at + 2 + i * 12;
    if (view.getUint16(entry, true) !== tag) continue;
    if (view.getUint16(entry + 2, true) === 3) view.setUint16(entry + 8, value, true);
    else view.setUint32(entry + 8, value, true);
    return bytes;
  }
  throw new Error(`no tag ${tag}`);
}

/** LZW data for a run of the byte 7, made of `codes` codes that each stand for one byte more than the last. */
function lzwRun(codes: number): Uint8Array {
  const bits: number[] = [];
  const put = (code: number, width: number) => {
    for (let i = width - 1; i >= 0; i--) bits.push((code >> i) & 1);
  };
  put(256, 9);
  put(7, 9);
  let width = 9;
  for (let next = 258; next < 257 + codes && next < 4095; next++) {
    put(next, width);
    if (next + 1 >= (1 << width) - 1 && width < 12) width++;
  }
  put(257, width);
  while (bits.length % 8 !== 0) bits.push(0);
  return Uint8Array.from({ length: bits.length / 8 }, (_, i) =>
    bits.slice(i * 8, i * 8 + 8).reduce((byte, bit) => byte * 2 + bit, 0)
  );
}

describe('TIFF files that ask for too much, or hold too little', () => {
  it('stops unpacking deflate data once the strip is full', () => {
    const packed = deflateSync(new Uint8Array(200 * 1024 * 1024).fill(7));
    const before = process.memoryUsage().arrayBuffers;
    const target = new Uint8Array(1000);
    inflateInto(target, packed, 1000);
    expect(target.every((byte) => byte === 7)).toBe(true);
    expect(process.memoryUsage().arrayBuffers - before).toBeLessThan(20 * 1024 * 1024);
  });

  it('is damaged when deflate data ends early or is not deflate data', () => {
    const target = new Uint8Array(1000);
    const packed = deflateSync(new Uint8Array(500).fill(7));
    expect(() => {
      inflateInto(target, packed, 1000);
    }).toThrow(/ends early/);
    expect(() => {
      inflateInto(target, new Uint8Array(50).fill(0xff), 1000);
    }).toThrow(/deflate/);
    // the last strip may hold fewer rows than the others
    inflateInto(target, packed, 500);
    expect(target[499]).toBe(7);
    expect(target[500]).toBe(0);
  });

  it('refuses tiles far larger than the picture, and takes one of the usual sizes', () => {
    const info = readTiffInfo(load('rgb8-tiles-lzw-le.tif')) as NonNullable<
      ReturnType<typeof readTiffInfo>
    >;
    expect(unsupportedDetail({ ...info, tileWidth: 32_000, tileHeight: 32_000 })).toBe(
      'very large tiles'
    );
    expect(unsupportedDetail({ ...info, tileWidth: 1024, tileHeight: 1024 })).toBeNull();
    // one tile for a whole large scan
    const scan = { ...info, width: 9000, height: 5500, tileWidth: 9008, tileHeight: 5504 };
    expect(unsupportedDetail(scan)).toBeNull();
  });

  it('is damaged when a JPEG strip has another size than the TIFF says, before it is decoded', () => {
    const name = 'rgb8s-strips-jpeg-le.tif';
    const { width = 0 } = readTiffInfo(load(name)) ?? {};
    expect(() => decode(withTag(name, 256, width - 8))).toThrow(/jpeg size/);
    expect(() => decode(withTag(name, 278, 4))).toThrow(/not all in the file|jpeg size/);
  });

  it('stops unpacking LZW data once the strip is full', () => {
    // clear, then ever longer runs of one byte: each code is one more than the last
    const target = new Uint8Array(1000);
    const packed = lzwRun(4000);
    lzwInto(target, packed, 1000);
    expect(target.every((byte) => byte === 7)).toBe(true);
    expect(() => {
      lzwInto(new Uint8Array(100_000_000), packed, 100_000_000);
    }).toThrow(/ends early/);
  });

  it('is damaged when an LZW code was never made, and names the LZW of old writers', () => {
    // clear (256), then the code 300, 9 bits each
    const bad = Uint8Array.from([0x80, 0x4b, 0, 0, 0]);
    expect(() => {
      lzwInto(new Uint8Array(10), bad, 10);
    }).toThrow(/lzw code/);
    expect(() => {
      lzwInto(new Uint8Array(10), Uint8Array.from([0, 1, 2]), 10);
    }).toThrow(/old LZW/);
  });

  it('never reads the directories after the first, so a chain that loops is harmless', () => {
    const name = 'rgb8-strips-lzw-le.tif';
    const bytes = load(name);
    const view = new DataView(bytes.buffer);
    const at = view.getUint32(4, true);
    view.setUint32(at + 2 + view.getUint16(at, true) * 12, at, true);
    expect(decode(bytes)).toEqual(decode(load(name)));
  });

  it('reads no more of an uncompressed strip than its rows, whatever length the file claims', () => {
    const name = 'rgb8-strips-none-le.tif';
    const bytes = load(name);
    const info = readTiffInfo(bytes) as NonNullable<ReturnType<typeof readTiffInfo>>;
    const claimed = { ...info, counts: info.counts.map(() => 0xffff_fff0) };
    expect(readRows(claimed, bytes)).toEqual(readRows(info, bytes));
  });

  it('reads the size of a JPEG from its headers', () => {
    const frame = [0xff, 0xc0, 0, 17, 8, 0x01, 0x02, 0x03, 0x04, 3];
    expect(jpegSize(Uint8Array.from([0xff, 0xd8, 0xff, 0xdb, 0, 3, 0, 0xff, ...frame]))).toEqual({
      width: 0x0304,
      height: 0x0102,
    });
    expect(jpegSize(Uint8Array.from([0xff, 0xd8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]))).toBeNull();
  });
});
