import pako from 'pako';
import * as UTIF from 'utif2';
import { PhotoError } from './photo';
import { chunkCount, rowBytes, type TiffInfo } from './tiffInfo';

/** The parts of utif2 that are used and its typings leave out. */
interface Internals {
  decode: {
    _decompress(
      ifd: unknown,
      ifds: unknown,
      data: Uint8Array,
      offset: number,
      length: number,
      compression: number,
      target: Uint8Array,
      at: number,
      fillOrder: number,
      width: number,
      rows: number
    ): void;
  };
  JpegDecoder: new () => {
    width: number;
    height: number;
    parse(bytes: Uint8Array): void;
    getData(options: Record<string, unknown>): Uint8Array;
  };
}

const lib = UTIF as unknown as Internals;

type Tags = Record<string, number[] | undefined>;

const damaged = (why: string) => new PhotoError('damaged', why);

const DEFLATE = new Set([8, 32946]);
/** The marker of the frame header of a JPEG, which holds its size: C0 to CF without C4, C8 and CC. */
const isFrame = (marker: number) =>
  marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);

/** The size a JPEG says it has, from its headers and without decoding it, or null. */
export function jpegSize(bytes: Uint8Array): { width: number; height: number } | null {
  const u16 = (at: number) => ((bytes[at] ?? 0) << 8) | (bytes[at + 1] ?? 0);
  let at = 2;
  while (at + 9 <= bytes.length && bytes[at] === 0xff) {
    const marker = bytes[at + 1] ?? 0;
    if (isFrame(marker)) return { height: u16(at + 5), width: u16(at + 7) };
    at += marker === 0xff ? 1 : 2 + u16(at + 2);
  }
  return null;
}

/**
 * Unpacks deflate data into `target` and stops once it is full, so that a small strip cannot ask for
 * a large amount of memory by unpacking to far more than its rows. Fewer bytes than `needed` is
 * damage. utif2 has an inflate of its own, but unpacks everything first, and only where `require`
 * exists, which is never the case in a worker.
 */
export function inflateInto(target: Uint8Array, packed: Uint8Array, needed: number): void {
  let filled = 0;
  const full = new Error('full');
  // the two bytes of the zlib header are skipped, and the checksum at the end is not asked for
  const inflator = new pako.Inflate({ raw: true, chunkSize: 65_536 });
  inflator.onData = (chunk) => {
    const part = chunk.subarray(0, target.length - filled);
    target.set(part, filled);
    filled += part.length;
    if (filled >= target.length) throw full;
  };
  try {
    inflator.push(packed.subarray(2), true);
  } catch (error) {
    if (error !== full) throw damaged('deflate');
  }
  if (filled < needed) throw damaged('deflate data ends early');
}

/** The JPEG of one strip or tile: the tables of the directory in front of it, as `UTIF.js` does. */
function jpegBytes(tables: number[] | undefined, data: Uint8Array, at: number, length: number) {
  const body = data.subarray(at, at + length);
  if (!tables) return body;
  const end = tables.findIndex((byte, i) => byte === 0xff && tables[i + 1] === 0xd9);
  const head = tables.slice(0, end < 0 ? tables.length : end);
  const skip = body[0] === 0xff && body[1] === 0xd8 ? 2 : 0;
  return Uint8Array.from([...head, ...body.subarray(skip)]);
}

/**
 * Decodes one JPEG strip or tile. `UTIF.js` always asks for RGB, which turns a grey JPEG into three
 * times the bytes, so this asks for the samples the file says it has.
 */
function decodeJpeg(
  info: TiffInfo,
  tags: Tags,
  data: Uint8Array,
  at: number,
  length: number,
  target: Uint8Array,
  width: number,
  rows: number,
  needed: number
): void {
  const jpeg = jpegBytes(tags.t347, data, at, length);
  // checked before decoding: a few bytes can claim a picture of gigabytes, and one of another width would be drawn askew
  const size = jpegSize(jpeg);
  if (size?.width !== width || size.height < 1 || size.height > rows) throw damaged('jpeg size');
  const parser = new lib.JpegDecoder();
  try {
    parser.parse(jpeg);
    const decoded = parser.getData({
      width: parser.width,
      height: parser.height,
      forceRGB: info.samples === 3,
      isSourcePDF: false,
    });
    if (decoded.length !== parser.width * parser.height * info.samples) throw damaged('size');
    // fewer rows than the strip has would leave a black band
    if (decoded.length < needed) throw damaged('jpeg rows');
    target.set(decoded.subarray(0, target.length));
  } catch (error) {
    throw error instanceof PhotoError ? error : damaged('jpeg');
  }
}

/** One strip or tile, unpacked into `target` (with room for all its rows, so that a padded last strip fits). */
function unpack(
  info: TiffInfo,
  ifd: object,
  data: Uint8Array,
  index: number,
  target: Uint8Array,
  width: number,
  rows: number,
  needed: number
): void {
  const at = info.offsets[index] ?? 0;
  const length = info.counts[index] ?? target.length;
  if (info.compression === 7) {
    decodeJpeg(info, ifd as Tags, data, at, length, target, width, rows, needed);
    return;
  }
  if (DEFLATE.has(info.compression)) {
    const plain = new Uint8Array(target.length);
    inflateInto(plain, data.subarray(at, at + length), needed);
    // as uncompressed data it only gets the byte order and the predictor undone
    lib.decode._decompress(ifd, [], plain, 0, plain.length, 1, target, 0, 1, width, rows);
    return;
  }
  lib.decode._decompress(ifd, [], data, at, length, info.compression, target, 0, 1, width, rows);
}

/** The rows of the picture as stored, one after the other, each `rowBytes` long. */
export function readRows(info: TiffInfo, ifd: object, data: Uint8Array): Uint8Array {
  const rowSize = rowBytes(info, info.width);
  const out = new Uint8Array(info.height * rowSize);
  const n = chunkCount(info);
  if (info.tileWidth > 0) {
    const across = Math.ceil(info.width / info.tileWidth);
    const tileRow = rowBytes(info, info.tileWidth);
    const tile = new Uint8Array(info.tileHeight * tileRow);
    for (let index = 0; index < n; index++) {
      tile.fill(0);
      unpack(info, ifd, data, index, tile, info.tileWidth, info.tileHeight, tile.length);
      const left = ((index % across) * info.tileWidth * (info.bits[0] ?? 1) * info.samples) / 8;
      const top = Math.floor(index / across) * info.tileHeight;
      const rows = Math.min(info.tileHeight, info.height - top);
      const bytes = Math.min(tileRow, rowSize - left);
      for (let y = 0; y < rows; y++) {
        out.set(tile.subarray(y * tileRow, y * tileRow + bytes), (top + y) * rowSize + left);
      }
    }
    return out;
  }
  const strip = new Uint8Array(info.rowsPerStrip * rowSize);
  for (let index = 0; index < n; index++) {
    strip.fill(0);
    const top = index * info.rowsPerStrip;
    const rows = Math.min(info.rowsPerStrip, info.height - top);
    unpack(info, ifd, data, index, strip, info.width, info.rowsPerStrip, rows * rowSize);
    out.set(strip.subarray(0, rows * rowSize), top * rowSize);
  }
  return out;
}

/** The pixel at `i` of grey data of 1 bit. */
const bit = (rows: Uint8Array, rowSize: number, x: number, y: number): number =>
  ((rows[y * rowSize + (x >> 3)] ?? 0) >> (7 - (x & 7))) & 1;

/** Writes the colour of one pixel to `out`, opaque unless it says otherwise. Called for every pixel, so it makes no objects. */
type Painter = (x: number, y: number, out: Uint8ClampedArray, at: number) => void;

function greyPainter(info: TiffInfo, rows: Uint8Array, rowSize: number): Painter {
  const bits = info.bits[0] ?? 8;
  const wide = bits === 16 ? 2 : 1;
  const invert = info.photometric === 0;
  return (x, y, out, at) => {
    const raw =
      bits === 1 ? bit(rows, rowSize, x, y) * 255 : (rows[y * rowSize + x * wide + wide - 1] ?? 0);
    out.fill(invert ? 255 - raw : raw, at, at + 3);
  };
}

function painter(
  info: TiffInfo,
  palette: number[] | undefined,
  rows: Uint8Array,
  rowSize: number
): Painter {
  const { samples } = info;
  const wide = info.bits[0] === 16 ? 2 : 1;
  switch (info.photometric) {
    case 0:
    case 1:
      return greyPainter(info, rows, rowSize);
    case 3:
      return (x, y, out, at) => {
        const index = rows[y * rowSize + x] ?? 0;
        for (let k = 0; k < 3; k++) out[at + k] = (palette?.[k * 256 + index] ?? 0) >> 8;
      };
    case 5:
      return (x, y, out, at) => {
        const base = y * rowSize + x * samples;
        const keep = 255 - (rows[base + 3] ?? 0);
        // the array rounds to the nearest
        for (let k = 0; k < 3; k++) out[at + k] = ((255 - (rows[base + k] ?? 0)) * keep) / 255;
      };
    default:
      return (x, y, out, at) => {
        // the high byte of a 16-bit sample is the second one
        const base = y * rowSize + x * samples * wide + wide - 1;
        for (let k = 0; k < samples; k++) out[at + k] = rows[base + k * wide] ?? 0;
      };
  }
}

/** The picture as RGBA, 8 bits per channel, from the rows as stored. */
export function toRgba(info: TiffInfo, ifd: object, rows: Uint8Array): Uint8ClampedArray {
  const palette = (ifd as Tags).t320;
  if (info.photometric === 3 && (palette?.length ?? 0) < 768) throw damaged('no palette');
  const paint = painter(info, palette, rows, rowBytes(info, info.width));
  const out = new Uint8ClampedArray(info.width * info.height * 4);
  let at = 0;
  for (let y = 0; y < info.height; y++) {
    for (let x = 0; x < info.width; x++) {
      out[at + 3] = 255;
      paint(x, y, out, at);
      at += 4;
    }
  }
  return out;
}
