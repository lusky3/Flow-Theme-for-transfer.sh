import * as UTIF from 'utif2';
import {
  HeifLoadError,
  PhotoError,
  orientation,
  readTiffHeader,
  reduction,
  type PhotoFailure,
  type PhotoFormat,
} from './photo';

/** What the worker is asked to do. The addresses are relative to the worker, so they follow the page under a path prefix. */
export interface PhotoJob {
  readonly format: PhotoFormat;
  readonly bytes: Uint8Array;
  readonly maxPixels: number;
  /** The longest side of the picture that comes back; a larger one is reduced. */
  readonly maxSide: number;
  readonly libheifUrl: string;
  readonly wasmUrl: string;
}

export type PhotoReply =
  | { readonly ok: true; readonly blob: Blob; readonly width: number; readonly height: number }
  | { readonly ok: false; readonly code: PhotoFailure; readonly pixels: number };

/** The part of libheif-js that is used. */
export interface HeifImage {
  get_width(): number;
  get_height(): number;
  is_primary(): boolean;
  display(target: PixelTarget, done: (shown: PixelTarget | null) => void): void;
  free(): void;
}

export interface PixelTarget {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
}

export interface Heif {
  HeifDecoder: new () => { decode(bytes: Uint8Array): HeifImage[] };
}

/** How the worker gets the library: loaded by the worker script, kept apart from this code. */
export type HeifLoader = (job: PhotoJob) => Promise<Heif>;

/** A picture decoded to pixels, before it is turned and reduced. */
interface Raster {
  readonly data: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
  readonly orient: number;
}

const tooLarge = (pixels: number) => new PhotoError('too-large', 'too many pixels', pixels);

function check(width: number, height: number, max: number) {
  if (width * height > max) throw tooLarge(width * height);
}

async function decodeHeic(job: PhotoJob, load: HeifLoader): Promise<Raster> {
  const lib = await load(job).catch((error: unknown) => {
    throw new PhotoError(
      error instanceof HeifLoadError ? 'unavailable' : 'unsupported',
      String(error)
    );
  });
  const images = new lib.HeifDecoder().decode(job.bytes);
  try {
    const primary = images.find((image) => image.is_primary()) ?? images[0];
    if (!primary) throw new PhotoError('damaged', 'no image');
    const width = primary.get_width();
    const height = primary.get_height();
    check(width, height, job.maxPixels);
    const target = { width, height, data: new Uint8ClampedArray(width * height * 4) };
    const shown = await new Promise<PixelTarget | null>((resolve) => {
      primary.display(target, resolve);
    });
    if (!shown) throw new PhotoError('damaged', 'not decoded');
    // libheif has already applied the rotation and mirroring stored in the file
    return { data: target.data, width, height, orient: 1 };
  } finally {
    for (const image of images) image.free();
  }
}

function decodeTiff(job: PhotoJob): Raster {
  const header = readTiffHeader(job.bytes);
  if (!header) throw new PhotoError('damaged', 'no header');
  check(header.width, header.height, job.maxPixels);
  const buffer = job.bytes.slice().buffer;
  const ifd = UTIF.decode(buffer)[0];
  if (!ifd) throw new PhotoError('damaged', 'no image');
  UTIF.decodeImage(buffer, ifd);
  const rgba = UTIF.toRGBA8(ifd);
  // UTIF.js does not turn the picture, so the stored orientation is applied once, when it is drawn
  return {
    data: new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, rgba.length),
    width: ifd.width,
    height: ifd.height,
    orient: header.orientation,
  };
}

/** Draws the pixels turned as stored and reduced to the longest side, and encodes them as a PNG. */
async function render(raster: Raster, maxSide: number): Promise<PhotoReply> {
  const turned = orientation(raster.orient, raster.width, raster.height);
  const scale = reduction(turned.width, turned.height, maxSide);
  const source = new OffscreenCanvas(raster.width, raster.height);
  const context = source.getContext('2d');
  if (!context) throw new PhotoError('unsupported', 'no canvas');
  context.putImageData(
    new ImageData(raster.data as Uint8ClampedArray<ArrayBuffer>, raster.width, raster.height),
    0,
    0
  );
  const width = Math.max(1, Math.round(turned.width * scale));
  const height = Math.max(1, Math.round(turned.height * scale));
  const target = new OffscreenCanvas(width, height);
  const out = target.getContext('2d');
  if (!out) throw new PhotoError('unsupported', 'no canvas');
  const [a, b, c, d, e, f] = turned.matrix;
  out.setTransform(a * scale, b * scale, c * scale, d * scale, e * scale, f * scale);
  out.drawImage(source, 0, 0);
  const blob = await target.convertToBlob({ type: 'image/png' });
  return { ok: true, blob, width, height };
}

function failure(error: unknown): PhotoReply {
  if (error instanceof PhotoError) {
    return { ok: false, code: error.code, pixels: error.pixels };
  }
  return { ok: false, code: 'damaged', pixels: 0 };
}

/** Decodes one photo. Never throws: every failure is a reply that says what to tell the visitor. */
export async function decodePhoto(job: PhotoJob, load: HeifLoader): Promise<PhotoReply> {
  try {
    const raster = job.format === 'heic' ? await decodeHeic(job, load) : decodeTiff(job);
    return await render(raster, job.maxSide);
  } catch (error) {
    return failure(error);
  }
}
