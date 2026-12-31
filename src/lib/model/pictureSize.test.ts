import { describe, expect, it } from 'vitest';
import { pngHeader } from '../../test/modelFiles';
import { imageSize } from './pictureSize';

/** A JPEG that has a comment, then a frame header of the given size. */
function jpeg(width: number, height: number, marker = 0xc0): Uint8Array {
  return Uint8Array.from([
    0xff,
    0xd8,
    0xff,
    0xfe,
    0x00,
    0x04,
    0x61,
    0x62,
    0xff,
    0xff,
    marker,
    0x00,
    0x0b,
    0x08,
    height >> 8,
    height & 255,
    width >> 8,
    width & 255,
    3,
    1,
    0x22,
    0,
  ]);
}

function riff(kind: string, fill: (b: Uint8Array) => void): Uint8Array {
  const out = new Uint8Array(40);
  out.set(new TextEncoder().encode('RIFF'));
  out.set(new TextEncoder().encode('WEBP'), 8);
  out.set(new TextEncoder().encode(kind), 12);
  fill(out);
  return out;
}

describe('imageSize', () => {
  it('reads a PNG', () => {
    expect(imageSize(pngHeader(640, 480))).toEqual({ width: 640, height: 480 });
  });

  it('reads a JPEG past its other segments, and not a table of a different kind', () => {
    expect(imageSize(jpeg(1024, 768))).toEqual({ width: 1024, height: 768 });
    expect(imageSize(jpeg(100, 50, 0xc2))).toEqual({ width: 100, height: 50 });
    expect(imageSize(jpeg(100, 50, 0xc4))).toBeNull();
  });

  it('reads the three kinds of WebP', () => {
    const lossy = riff('VP8 ', (b) => {
      b[26] = 0x20;
      b[27] = 0x01;
      b[28] = 0x90;
      b[29] = 0x00;
    });
    expect(imageSize(lossy)).toEqual({ width: 288, height: 144 });
    const lossless = riff('VP8L', (b) => {
      // width 100, height 50: (99) and (49) as 14 bit numbers
      const bits = 99 | (49 << 14);
      b[21] = bits & 255;
      b[22] = (bits >> 8) & 255;
      b[23] = (bits >> 16) & 255;
      b[24] = (bits >> 24) & 255;
    });
    expect(imageSize(lossless)).toEqual({ width: 100, height: 50 });
    const extended = riff('VP8X', (b) => {
      b[24] = 199;
      b[27] = 99;
    });
    expect(imageSize(extended)).toEqual({ width: 200, height: 100 });
  });

  it('gives null for anything else', () => {
    expect(imageSize(new Uint8Array(0))).toBeNull();
    expect(imageSize(new Uint8Array(40))).toBeNull();
    expect(imageSize(riff('ABCD', () => {}))).toBeNull();
    expect(imageSize(Uint8Array.from([0xff, 0xd8, 0x00, 0x00, 0, 0, 0, 0, 0, 0, 0]))).toBeNull();
    expect(imageSize(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 2, 0, 0, 0, 0, 0, 0]))).toBeNull();
  });
});
