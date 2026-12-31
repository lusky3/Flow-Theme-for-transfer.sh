import { readFileSync } from 'node:fs';
import { photoFixture as fixture } from '../test/photoFixtures';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { decodePhoto, type Heif, type HeifImage, type PhotoJob } from './photoCodec';
import { HeifLoadError } from './photo';

interface Drawn {
  size: [number, number];
  transform?: number[];
  put?: [number, number];
}

const canvases: Drawn[] = [];

/** Just enough of a canvas to see what is drawn, and how the picture is turned. */
class FakeCanvas {
  drawn: Drawn;
  constructor(width: number, height: number) {
    this.drawn = { size: [width, height] };
    canvases.push(this.drawn);
  }
  getContext() {
    return fakeContext.available
      ? {
          putImageData: (data: { width: number; height: number }) => {
            this.drawn.put = [data.width, data.height];
          },
          setTransform: (...matrix: number[]) => {
            this.drawn.transform = matrix;
          },
          drawImage: () => undefined,
        }
      : null;
  }
  convertToBlob(options: { type: string }) {
    return Promise.resolve(new Blob(['png'], { type: options.type }));
  }
}
const fakeContext = { available: true };

const job = (over: Partial<PhotoJob> = {}): PhotoJob => ({
  format: 'tiff',
  bytes: fixture('lzw.tif'),
  maxPixels: 50_000_000,
  maxSide: 4096,
  libheifUrl: 'libheif.js',
  wasmUrl: 'libheif.wasm',
  ...over,
});

beforeEach(() => {
  canvases.length = 0;
  fakeContext.available = true;
  vi.stubGlobal('OffscreenCanvas', FakeCanvas);
  vi.stubGlobal(
    'ImageData',
    class {
      constructor(
        readonly data: Uint8ClampedArray,
        readonly width: number,
        readonly height: number
      ) {}
    }
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const heifOf = (images: Partial<HeifImage>[]): Heif => ({
  HeifDecoder: class {
    decode() {
      return images as HeifImage[];
    }
  },
});

function image(width: number, height: number, over: Partial<HeifImage> = {}): Partial<HeifImage> {
  return {
    get_width: () => width,
    get_height: () => height,
    is_primary: () => true,
    display: (target, done) => {
      target.data.fill(255);
      done(target);
    },
    free: vi.fn(),
    ...over,
  };
}

describe('decodePhoto of a TIFF', () => {
  it('decodes the pixels and encodes them as a PNG at the stored size', async () => {
    const reply = await decodePhoto(job(), () => Promise.reject(new Error('not needed')));
    expect(reply.ok && [reply.width, reply.height]).toEqual([64, 48]);
    expect(reply.ok && reply.blob.type).toBe('image/png');
    expect(canvases[0].put).toEqual([64, 48]);
    expect(canvases[1].transform).toEqual([1, 0, 0, 1, 0, 0]);
  });

  it('turns the picture once, by the orientation stored in the file', async () => {
    const reply = await decodePhoto(job({ bytes: fixture('rotated.tif') }), vi.fn());
    expect(reply.ok && [reply.width, reply.height]).toEqual([48, 64]);
    expect(canvases[1].transform).toEqual([0, 1, -1, 0, 48, 0]);
  });

  it('reduces a picture longer than the shown size, and turns it by the same amount', async () => {
    const reply = await decodePhoto(job({ bytes: fixture('rotated.tif'), maxSide: 32 }), vi.fn());
    expect(reply.ok && [reply.width, reply.height]).toEqual([24, 32]);
    expect(canvases[1].transform).toEqual([0, 0.5, -0.5, 0, 24, 0]);
  });

  it('reads only the first page of several', async () => {
    const reply = await decodePhoto(job({ bytes: fixture('pages.tif') }), vi.fn());
    expect(reply.ok).toBe(true);
  });

  it('refuses a picture over the pixel limit from the header, before decoding', async () => {
    const reply = await decodePhoto(job({ maxPixels: 1000 }), vi.fn());
    expect(reply).toEqual({ ok: false, code: 'too-large', pixels: 64 * 48 });
  });

  it('says damaged for data that is not a TIFF or that cannot be read', async () => {
    expect(await decodePhoto(job({ bytes: new Uint8Array(40) }), vi.fn())).toMatchObject({
      ok: false,
      code: 'damaged',
    });
    const cut = fixture('lzw.tif');
    const reply = await decodePhoto(job({ bytes: cut.subarray(0, 8) }), vi.fn());
    expect(reply).toMatchObject({ ok: false, code: 'damaged' });
  });

  it('refuses a kind it has not verified, naming it, and never draws it', async () => {
    const bytes = new Uint8Array(readFileSync('e2e/photo-fixtures/tiff/zstd.tif'));
    const reply = await decodePhoto(job({ bytes }), vi.fn());
    expect(reply).toEqual({
      ok: false,
      code: 'unsupported-kind',
      pixels: 0,
      detail: 'zstd compression',
    });
    expect(canvases).toHaveLength(0);
  });

  it('says damaged for a TIFF whose strips are not all in the file', async () => {
    const bytes = new Uint8Array(readFileSync('e2e/photo-fixtures/tiff/incomplete.tif'));
    expect(await decodePhoto(job({ bytes }), vi.fn())).toMatchObject({
      ok: false,
      code: 'damaged',
    });
  });

  it('says unsupported when the browser has no canvas for a worker', async () => {
    fakeContext.available = false;
    expect(await decodePhoto(job(), vi.fn())).toMatchObject({ ok: false, code: 'unsupported' });
    vi.unstubAllGlobals();
    vi.stubGlobal('OffscreenCanvas', undefined);
    expect(await decodePhoto(job(), vi.fn())).toMatchObject({ ok: false, code: 'damaged' });
  });

  it('says unsupported when the second canvas has no context', async () => {
    let calls = 0;
    class Odd extends FakeCanvas {
      override getContext() {
        return ++calls === 1 ? super.getContext() : null;
      }
    }
    vi.stubGlobal('OffscreenCanvas', Odd);
    expect(await decodePhoto(job(), vi.fn())).toMatchObject({ ok: false, code: 'unsupported' });
  });
});

const heic = (over: Partial<PhotoJob> = {}) => job({ format: 'heic', ...over });

describe('decodePhoto of a HEIC', () => {
  it('shows the primary image, which libheif has already turned', async () => {
    const other = image(10, 10, { is_primary: () => false });
    const primary = image(48, 64);
    const reply = await decodePhoto(heic(), () => Promise.resolve(heifOf([other, primary])));
    expect(reply.ok && [reply.width, reply.height]).toEqual([48, 64]);
    expect(canvases[1].transform).toEqual([1, 0, 0, 1, 0, 0]);
    expect(other.free).toHaveBeenCalled();
    expect(primary.free).toHaveBeenCalled();
  });

  it('takes the first image when none says it is primary', async () => {
    const one = image(8, 8, { is_primary: () => false });
    const reply = await decodePhoto(heic(), () => Promise.resolve(heifOf([one])));
    expect(reply.ok).toBe(true);
  });

  it('refuses by the size of the image handle, before decoding it', async () => {
    const display = vi.fn();
    const big = image(10_000, 10_000, { display });
    const reply = await decodePhoto(heic(), () => Promise.resolve(heifOf([big])));
    expect(reply).toEqual({ ok: false, code: 'too-large', pixels: 100_000_000 });
    expect(display).not.toHaveBeenCalled();
    expect(big.free).toHaveBeenCalled();
  });

  it('says damaged when there is no image or it does not decode', async () => {
    expect(await decodePhoto(heic(), () => Promise.resolve(heifOf([])))).toMatchObject({
      ok: false,
      code: 'damaged',
    });
    const failing = image(8, 8, { display: (_target, done) => done(null) });
    expect(await decodePhoto(heic(), () => Promise.resolve(heifOf([failing])))).toMatchObject({
      ok: false,
      code: 'damaged',
    });
  });

  it('says unsupported when the library cannot be loaded', async () => {
    const reply = await decodePhoto(heic(), () => Promise.reject(new Error('404')));
    expect(reply).toEqual({ ok: false, code: 'unsupported', pixels: 0 });
  });

  it('says unavailable when a file of the library could not be fetched', async () => {
    const reply = await decodePhoto(heic(), () => Promise.reject(new HeifLoadError('404')));
    expect(reply).toEqual({ ok: false, code: 'unavailable', pixels: 0 });
  });

  it('turns an error of any other kind into damaged', async () => {
    const own = await decodePhoto(heic(), () => {
      throw new Error('x');
    });
    expect(own).toMatchObject({ ok: false, code: 'damaged' });
  });
});
