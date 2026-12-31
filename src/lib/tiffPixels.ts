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
  target: Uint8Array
): void {
  const parser = new lib.JpegDecoder();
  try {
    parser.parse(jpegBytes(tags.t347, data, at, length));
    const decoded = parser.getData({
      width: parser.width,
      height: parser.height,
      forceRGB: info.samples === 3,
      isSourcePDF: false,
    });
    if (decoded.length !== parser.width * parser.height * info.samples) throw damaged('size');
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
  rows: number
): void {
  const at = info.offsets[index] ?? 0;
  const length = info.counts[index] ?? target.length;
  if (info.compression === 7) {
    decodeJpeg(info, ifd as Tags, data, at, length, target);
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
      unpack(info, ifd, data, index, tile, info.tileWidth, info.tileHeight);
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
    unpack(info, ifd, data, index, strip, info.width, info.rowsPerStrip);
    const top = index * info.rowsPerStrip;
    const rows = Math.min(info.rowsPerStrip, info.height - top);
    out.set(strip.subarray(0, rows * rowSize), top * rowSize);
  }
  return out;
}

/** The pixel at `i` of grey data of 1 bit. */
const bit = (rows: Uint8Array, rowSize: number, x: number, y: number): number =>
  ((rows[y * rowSize + (x >> 3)] ?? 0) >> (7 - (x & 7))) & 1;

type Painter = (rows: Uint8Array, rowSize: number, x: number, y: number) => number[];

function painter(info: TiffInfo, palette: number[] | undefined): Painter {
  const bits = info.bits[0] ?? 8;
  const wide = bits === 16 ? 2 : 1;
  const samples = info.samples;
  const sample = (rows: Uint8Array, base: number, k: number) =>
    rows[base + k * wide + (wide - 1)] ?? 0;
  switch (info.photometric) {
    case 0:
    case 1: {
      const invert = info.photometric === 0;
      return (rows, rowSize, x, y) => {
        const raw =
          bits === 1 ? bit(rows, rowSize, x, y) * 255 : sample(rows, y * rowSize + x * wide, 0);
        const value = invert ? 255 - raw : raw;
        return [value, value, value, 255];
      };
    }
    case 3:
      return (rows, rowSize, x, y) => {
        const index = rows[y * rowSize + x] ?? 0;
        const at = (k: number) => (palette?.[k * 256 + index] ?? 0) >> 8;
        return [at(0), at(1), at(2), 255];
      };
    case 5:
      return (rows, rowSize, x, y) => {
        const base = y * rowSize + x * samples;
        const keep = 255 - sample(rows, base, 3);
        const channel = (k: number) => Math.round(((255 - sample(rows, base, k)) * keep) / 255);
        return [channel(0), channel(1), channel(2), 255];
      };
    default:
      return (rows, rowSize, x, y) => {
        const base = y * rowSize + x * samples * wide;
        const alpha = samples === 4 ? sample(rows, base, 3) : 255;
        return [sample(rows, base, 0), sample(rows, base, 1), sample(rows, base, 2), alpha];
      };
  }
}

/** The picture as RGBA, 8 bits per channel, from the rows as stored. */
export function toRgba(info: TiffInfo, ifd: object, rows: Uint8Array): Uint8ClampedArray {
  const palette = (ifd as Tags).t320;
  if (info.photometric === 3 && (palette?.length ?? 0) < 768) throw damaged('no palette');
  const paint = painter(info, palette);
  const rowSize = rowBytes(info, info.width);
  const out = new Uint8ClampedArray(info.width * info.height * 4);
  for (let y = 0; y < info.height; y++) {
    for (let x = 0; x < info.width; x++) {
      out.set(paint(rows, rowSize, x, y), (y * info.width + x) * 4);
    }
  }
  return out;
}
