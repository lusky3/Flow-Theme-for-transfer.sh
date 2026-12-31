// Every TIFF fixture of the end-to-end tests, decoded here in Node and compared with the pixels libtiff
// gave for the same file (see e2e/photo-fixtures/make-tiffs.py). The browser runs the same files in
// e2e/photos-tiff.e2e.mjs; this is the fast check of the same code.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as UTIF from 'utif2';
import { checkComplete, readTiffInfo, unsupportedDetail } from './tiffInfo';
import { readRows, toRgba } from './tiffPixels';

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
  const buffer = bytes.slice().buffer;
  const ifd = UTIF.decode(buffer)[0] as unknown as Record<string, unknown>;
  ifd.isLE = bytes[0] === 0x49;
  return toRgba(info, ifd, readRows(info, ifd, new Uint8Array(buffer)));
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
