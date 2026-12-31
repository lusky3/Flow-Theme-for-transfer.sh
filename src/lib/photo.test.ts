import { photoFixture as fixture } from '../test/photoFixtures';
import { describe, expect, it } from 'vitest';
import {
  MAX_PHOTO_PIXELS,
  MAX_PHOTO_PIXELS_PHONE,
  SHOWN_SIDE,
  SHOWN_SIDE_PHONE,
  PhotoError,
  failureReason,
  megapixels,
  orientation,
  pixelLimit,
  readHeicHeader,
  readTiffHeader,
  reduction,
  shownSide,
  sniffPhoto,
} from './photo';

/** A TIFF of one or more empty pages, little or big endian, with the given entries in the first. */
function tiff(options: {
  big?: boolean;
  pages?: number;
  entries?: Array<[tag: number, type: number, value: number]>;
  loop?: boolean;
}): Uint8Array {
  const little = !options.big;
  const entries = options.entries ?? [
    [256, 3, 40],
    [257, 4, 30],
  ];
  const pages = options.pages ?? 1;
  const sizes = [entries.length, ...Array.from({ length: pages - 1 }, () => 0)];
  const out = new Uint8Array(8 + sizes.reduce((sum, n) => sum + 2 + n * 12 + 4, 0));
  const view = new DataView(out.buffer);
  out.set(little ? [0x49, 0x49] : [0x4d, 0x4d]);
  view.setUint16(2, 42, little);
  view.setUint32(4, 8, little);
  let at = 8;
  sizes.forEach((count, page) => {
    view.setUint16(at, count, little);
    const list = page === 0 ? entries : [];
    list.forEach(([tag, type, value], i) => {
      const entry = at + 2 + i * 12;
      view.setUint16(entry, tag, little);
      view.setUint16(entry + 2, type, little);
      view.setUint32(entry + 4, 1, little);
      if (type === 3) view.setUint16(entry + 8, value, little);
      else view.setUint32(entry + 8, value, little);
    });
    const end = at + 2 + count * 12;
    const last = page === sizes.length - 1;
    view.setUint32(end, last ? (options.loop ? 8 : 0) : end + 4, little);
    at = end + 4;
  });
  return out;
}

describe('sniffPhoto', () => {
  it('knows the formats from their first bytes, not a name', () => {
    expect(sniffPhoto(fixture('plain.heic'))).toEqual({ format: 'heic', mime: 'image/heic' });
    expect(sniffPhoto(fixture('lzw.tif'))).toEqual({ format: 'tiff', mime: 'image/tiff' });
    expect(sniffPhoto(tiff({ big: true }))?.format).toBe('tiff');
  });

  it('reads the brands of an HEIF file that does not say heic', () => {
    const head = (major: string, ...compatible: string[]) => {
      const bytes = new Uint8Array(16 + compatible.length * 4);
      new DataView(bytes.buffer).setUint32(0, bytes.length);
      bytes.set(new TextEncoder().encode(`ftyp${major}`), 4);
      compatible.forEach((brand, i) => bytes.set(new TextEncoder().encode(brand), 16 + i * 4));
      return bytes;
    };
    expect(sniffPhoto(head('mif1', 'heic'))?.mime).toBe('image/heic');
    expect(sniffPhoto(head('mif1', 'miaf'))).toEqual({ format: 'heic', mime: 'image/heif' });
    expect(sniffPhoto(head('mif1', 'avif'))).toEqual({ format: 'other', mime: 'image/avif' });
    expect(sniffPhoto(head('isom'))).toBeNull();
  });

  it('passes on other pictures a browser shows, and refuses the rest', () => {
    const types = new Map<string, number[]>([
      ['image/png', [0x89, 0x50, 0x4e, 0x47]],
      ['image/jpeg', [0xff, 0xd8, 0xff, 0xe0]],
      ['image/gif', [0x47, 0x49, 0x46, 0x38]],
      ['image/bmp', [0x42, 0x4d, 0, 0]],
    ]);
    for (const [mime, bytes] of types) {
      expect(sniffPhoto(new Uint8Array(bytes))).toEqual({ format: 'other', mime });
    }
    const webp = new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 ');
    expect(sniffPhoto(webp)?.mime).toBe('image/webp');
    expect(sniffPhoto(new TextEncoder().encode('RIFF\0\0\0\0WAVEfmt '))).toBeNull();
    expect(sniffPhoto(new TextEncoder().encode('just some words'))).toBeNull();
    expect(sniffPhoto(new Uint8Array(0))).toBeNull();
    expect(sniffPhoto(new Uint8Array([0x49, 0x49, 0x2a]))).toBeNull();
  });
});

describe('readTiffHeader', () => {
  it('reads the size, orientation and pages without decoding', () => {
    expect(readTiffHeader(fixture('lzw.tif'))).toEqual({
      width: 64,
      height: 48,
      orientation: 1,
      pages: 1,
    });
    expect(readTiffHeader(fixture('pages.tif'))?.pages).toBe(2);
    expect(readTiffHeader(fixture('rotated.tif'))?.orientation).toBe(6);
  });

  it('reads both byte orders and both kinds of value', () => {
    for (const big of [false, true]) {
      const header = readTiffHeader(
        tiff({
          big,
          entries: [
            [256, 4, 9000],
            [257, 3, 7],
            [274, 3, 3],
            [305, 2, 1],
          ],
        })
      );
      expect(header).toEqual({ width: 9000, height: 7, orientation: 3, pages: 1 });
    }
  });

  it('counts the pages and stops at a loop', () => {
    expect(readTiffHeader(tiff({ pages: 5 }))?.pages).toBe(5);
    expect(readTiffHeader(tiff({ pages: 3, loop: true }))?.pages).toBe(3);
  });

  it('ignores an orientation that is not 1 to 8', () => {
    const entries: Array<[number, number, number]> = [
      [256, 3, 4],
      [257, 3, 4],
      [274, 3, 12],
    ];
    expect(readTiffHeader(tiff({ entries }))?.orientation).toBe(1);
  });

  it('refuses what is not a usable TIFF', () => {
    expect(readTiffHeader(fixture('plain.heic'))).toBeNull();
    expect(readTiffHeader(tiff({ entries: [[256, 3, 4]] }))).toBeNull();
    expect(
      readTiffHeader(
        tiff({
          entries: [
            [256, 3, 0],
            [257, 3, 4],
          ],
        })
      )
    ).toBeNull();
    const cut = tiff({}).subarray(0, 6);
    expect(readTiffHeader(cut)).toBeNull();
    const far = tiff({});
    new DataView(far.buffer).setUint32(4, 5000, true);
    expect(readTiffHeader(far)).toBeNull();
    const low = tiff({});
    new DataView(low.buffer).setUint32(4, 2, true);
    expect(readTiffHeader(low)).toBeNull();
  });

  it('stops at a page directory that is cut off', () => {
    const bytes = tiff({ pages: 3 });
    expect(readTiffHeader(bytes.subarray(0, bytes.length - 8))?.pages).toBe(2);
  });
});

describe('readHeicHeader', () => {
  it('reads the size of the primary image from the file structure', () => {
    // the coded size: the encoder pads 48 rows to 64 and crops them again with a `clap` box, so the
    // header can only be larger than the picture, which is the safe side for a limit
    expect(readHeicHeader(fixture('plain.heic'))).toMatchObject({ width: 64, height: 64 });
    expect(readHeicHeader(fixture('rotated.heic'))).toMatchObject({ width: 64, height: 64 });
  });

  it('gives null for data that has no such structure', () => {
    expect(readHeicHeader(new Uint8Array(0))).toBeNull();
    expect(readHeicHeader(new TextEncoder().encode('not a photo at all'))).toBeNull();
    expect(readHeicHeader(fixture('plain.heic').subarray(0, 60))).toBeNull();
    expect(readHeicHeader(fixture('lzw.tif'))).toBeNull();
  });

  it('survives every cut and every damaged byte of a real file', () => {
    const bytes = fixture('plain.heic');
    for (let n = 0; n < bytes.length; n += 7) readHeicHeader(bytes.subarray(0, n));
    for (let i = 0; i < 400; i++) {
      const copy = bytes.slice();
      copy[i] = copy[i] ^ 0xff;
      readHeicHeader(copy);
    }
    expect(true).toBe(true);
  });

  it('reads the size when the boxes use the wide forms', () => {
    const bytes = fixture('plain.heic');
    // the same file with the item id and associations in the 32 bit forms is not made here: the
    // wide association form is read from a hand made structure
    const box = (type: string, ...parts: number[][]): number[] => {
      const body = parts.flat();
      const size = body.length + 8;
      return [0, 0, size >>> 8, size & 255, ...[...type].map((c) => c.charCodeAt(0)), ...body];
    };
    const u32 = (n: number) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
    const ispe = box('ispe', [0, 0, 0, 0], u32(300), u32(200));
    const ipco = box('ipco', ispe);
    const ipma = box('ipma', [1, 0, 0, 1], u32(1), u32(7), [1], [0x80, 0x01]);
    const iprp = box('iprp', ipco, ipma);
    const pitm = box('pitm', [1, 0, 0, 0], u32(7));
    const meta = box('meta', [0, 0, 0, 0], pitm, iprp);
    expect(readHeicHeader(new Uint8Array(meta))).toMatchObject({ width: 300, height: 200 });
    expect(bytes.length).toBeGreaterThan(0);
  });
});

describe('orientation', () => {
  const sizeOf = (code: number) => {
    const { width, height } = orientation(code, 6, 4);
    return [width, height];
  };

  it('swaps the sides for the turns and keeps them for the flips', () => {
    for (const code of [1, 2, 3, 4, 99]) expect(sizeOf(code)).toEqual([6, 4]);
    for (const code of [5, 6, 7, 8]) expect(sizeOf(code)).toEqual([4, 6]);
  });

  it('moves the top left corner to where each orientation puts it', () => {
    const where = (code: number): [number, number] => {
      const [, , , , e, f] = orientation(code, 6, 4).matrix;
      return [e, f];
    };
    expect(where(1)).toEqual([0, 0]);
    expect(where(2)).toEqual([6, 0]);
    expect(where(3)).toEqual([6, 4]);
    expect(where(4)).toEqual([0, 4]);
    expect(where(5)).toEqual([0, 0]);
    expect(where(6)).toEqual([4, 0]);
    expect(where(7)).toEqual([4, 6]);
    expect(where(8)).toEqual([0, 6]);
  });
});

describe('limits and messages', () => {
  it('has a lower pixel limit and a smaller shown size on a phone', () => {
    expect(pixelLimit(false)).toBe(MAX_PHOTO_PIXELS);
    expect(pixelLimit(true)).toBe(MAX_PHOTO_PIXELS_PHONE);
    expect(MAX_PHOTO_PIXELS).toBe(50_000_000);
    expect(MAX_PHOTO_PIXELS_PHONE).toBe(25_000_000);
    expect(shownSide(false)).toBe(SHOWN_SIDE);
    expect(shownSide(true)).toBe(SHOWN_SIDE_PHONE);
  });

  it('reduces only what is longer than the limit', () => {
    expect(reduction(100, 50, 4096)).toBe(1);
    expect(reduction(8192, 4096, 4096)).toBe(0.5);
    expect(reduction(1000, 4000, 2000)).toBe(0.5);
  });

  it('says why a photo is not shown', () => {
    expect(megapixels(100_000_000)).toBe('100');
    expect(failureReason('too-large', 60_000_000)).toBe(
      'this photo has 60 megapixels, and 50 is the most that is shown here.'
    );
    expect(failureReason('too-large', 30_000_000, true)).toContain('25 is the most');
    expect(failureReason('timeout')).toMatch(/too long/);
    expect(failureReason('unsupported-kind', 0, false, 'zstd compression')).toBe(
      'this kind of TIFF (zstd compression) cannot be shown here.'
    );
    expect(failureReason('unsupported')).toMatch(/browser cannot/);
    expect(failureReason('unavailable')).toBe('the photo viewer could not be loaded.');
    expect(failureReason('damaged')).toMatch(/damaged/);
    const error = new PhotoError('too-large', 'x', 5);
    expect([error.code, error.pixels]).toEqual(['too-large', 5]);
  });
});
