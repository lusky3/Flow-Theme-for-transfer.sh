import { PhotoError, Reader } from './photo';

/** What the tags of the first directory of a TIFF say about how its pixels are stored. */
export interface TiffInfo {
  readonly width: number;
  readonly height: number;
  readonly compression: number;
  readonly planar: number;
  readonly photometric: number;
  readonly bits: readonly number[];
  readonly samples: number;
  readonly sampleFormat: readonly number[];
  readonly extraSamples: readonly number[];
  readonly predictor: number;
  readonly fillOrder: number;
  readonly rowsPerStrip: number;
  readonly tileWidth: number;
  readonly tileHeight: number;
  readonly offsets: readonly number[];
  readonly counts: readonly number[];
  /** The colours of a palette picture, and the tables its JPEG strips share. */
  readonly palette: readonly number[];
  readonly jpegTables: readonly number[];
  readonly littleEndian: boolean;
}

const MAX_CHUNKS = 1_000_000;
/** The most pixels of one tile, unless the picture itself is larger: a tile is unpacked whole. */
const MAX_TILE_PIXELS = 4096 * 4096;
const SIZES = new Map([
  [1, 1],
  [3, 2],
  [4, 4],
  // bytes without a meaning of their own, such as the JPEG tables
  [7, 1],
]);
/** The tags that are used. Only these are read, and each once, so a directory of thousands of large tags costs nothing. */
const USED_TAGS = new Set([
  256, 257, 258, 259, 262, 266, 273, 277, 278, 279, 284, 317, 320, 322, 323, 324, 325, 338, 339,
  347,
]);

/** The values of the tags of a directory that are used. A tag whose values lie outside the file is left out. */
function readTags(reader: Reader, at: number): Map<number, number[]> {
  const tags = new Map<number, number[]>();
  const count = reader.u16(at);
  for (let i = 0; i < count; i++) {
    const entry = at + 2 + i * 12;
    const tag = reader.u16(entry);
    if (!USED_TAGS.has(tag) || tags.has(tag)) continue;
    const type = reader.u16(entry + 2);
    const n = reader.u32(entry + 4);
    const size = SIZES.get(type);
    if (!size || n > MAX_CHUNKS * 4) continue;
    const start = size * n <= 4 ? entry + 8 : reader.u32(entry + 8);
    if (start + size * n > reader.length) continue;
    const values: number[] = [];
    for (let j = 0; j < n; j++) {
      const place = start + j * size;
      values.push(
        size === 1 ? reader.u8(place) : size === 2 ? reader.u16(place) : reader.u32(place)
      );
    }
    tags.set(tag, values);
  }
  return tags;
}

/**
 * The storage tags of the first picture of a TIFF, or null when it has no readable directory. The
 * directories after it are never followed, so a chain that loops cannot hang the page.
 */
export function readTiffInfo(bytes: Uint8Array): TiffInfo | null {
  if (bytes.length < 8) return null;
  const reader = new Reader(bytes, bytes[0] === 0x49);
  const at = reader.u32(4);
  if (at < 8 || at + 2 > reader.length) return null;
  const tags = readTags(reader, at);
  const one = (tag: number, fallback: number) => tags.get(tag)?.[0] ?? fallback;
  const width = one(256, 0);
  const height = one(257, 0);
  if (width === 0 || height === 0) return null;
  const tiled = tags.has(322);
  const samples = one(277, 1);
  const bits = tags.get(258) ?? [1];
  return {
    width,
    height,
    compression: one(259, 1),
    planar: one(284, 1),
    photometric: one(262, -1),
    bits: bits.length === 1 ? Array.from({ length: samples }, () => bits[0] ?? 1) : bits,
    samples,
    sampleFormat: tags.get(339) ?? [],
    extraSamples: tags.get(338) ?? [],
    predictor: one(317, 1),
    fillOrder: one(266, 1),
    rowsPerStrip: Math.min(height, one(278, height)),
    tileWidth: one(322, 0),
    tileHeight: one(323, 0),
    offsets: tags.get(tiled ? 324 : 273) ?? [],
    counts: tags.get(tiled ? 325 : 279) ?? [],
    palette: tags.get(320) ?? [],
    jpegTables: tags.get(347) ?? [],
    littleEndian: bytes[0] === 0x49,
  };
}

const COMPRESSIONS: Record<number, string> = {
  2: 'CCITT Huffman',
  3: 'CCITT Group 3',
  6: 'old-style JPEG',
  34712: 'JPEG 2000',
  34925: 'LZMA',
  34676: 'LogLuv',
  50000: 'zstd',
  50001: 'WebP',
};

const PHOTOMETRICS: Record<number, string> = {
  4: 'a transparency mask',
  6: 'YCbCr colours without JPEG',
  8: 'CIE L*a*b* colours',
  9: 'CIE L*a*b* colours',
  10: 'CIE L*a*b* colours',
  32803: 'raw camera data',
  34892: 'linear raw data',
};

/** The compressions that are decoded and checked against libtiff (see e2e/photos-tiff.e2e.mjs). */
const SHOWN_COMPRESSIONS = new Set([1, 4, 5, 7, 8, 32773, 32946]);

/** What cannot be shown about the pixel layout, or null when it is a layout that is decoded and checked. */
function layoutProblem(info: TiffInfo): string | null {
  const bits = info.bits[0] ?? 0;
  if (info.bits.some((each) => each !== bits)) return 'samples of different sizes';
  const rgbLike = info.photometric === 2 && (info.samples === 3 || info.samples === 4);
  const checks: Record<number, boolean> = {
    0: info.samples === 1 && (bits === 1 || bits === 8),
    1: info.samples === 1 && (bits === 1 || bits === 8 || bits === 16),
    2: rgbLike && (bits === 8 || bits === 16),
    3: info.samples === 1 && bits === 8,
    5: info.samples === 4 && bits === 8,
    6: info.samples === 3 && bits === 8 && info.compression === 7,
  };
  if (checks[info.photometric]) return null;
  const named = PHOTOMETRICS[info.photometric];
  if (named) return named;
  const colours = ['grey', 'grey', 'RGB', 'palette', '', 'CMYK'][info.photometric];
  return colours
    ? `${bits}-bit ${colours} with ${info.samples} samples`
    : 'an unknown colour model';
}

/** True when a tile is far larger than the picture, so that a tiny file would ask for a lot of memory. */
function hasHugeTiles(info: TiffInfo): boolean {
  // the sides of a tile are multiples of 16
  const picture = (info.width + 15) * (info.height + 15);
  return info.tileWidth * info.tileHeight > Math.max(MAX_TILE_PIXELS, picture);
}

/** What cannot be shown, in the words after "this kind of TIFF (", or null when it is a kind that is shown correctly. */
export function unsupportedDetail(info: TiffInfo): string | null {
  if (!SHOWN_COMPRESSIONS.has(info.compression)) {
    return `${COMPRESSIONS[info.compression] ?? `compression ${info.compression}`} compression`;
  }
  if (info.planar !== 1) return 'separate colour planes';
  if (info.fillOrder !== 1) return 'reversed bit order';
  const format = info.sampleFormat.find((each) => each !== 1);
  if (format !== undefined) return format === 3 ? 'floating point samples' : 'signed samples';
  if (info.photometric === 2 && info.samples === 4 && info.extraSamples[0] !== 2) {
    return info.extraSamples[0] === 1 ? 'premultiplied transparency' : 'an unnamed extra channel';
  }
  const problem = layoutProblem(info);
  if (problem) return problem;
  if (hasHugeTiles(info)) return 'very large tiles';
  const bits = info.bits[0] ?? 0;
  if (info.compression === 4 && (bits !== 1 || info.samples !== 1)) return 'CCITT on colour';
  if (info.compression === 7 && (bits !== 8 || info.samples === 4)) return 'this kind of JPEG';
  if (info.predictor === 2 && bits !== 8 && bits !== 16) return 'this predictor';
  if (info.predictor !== 1 && info.predictor !== 2) return 'a floating point predictor';
  return null;
}

/** How many strips or tiles the picture has. */
export function chunkCount(info: TiffInfo): number {
  if (info.tileWidth > 0 && info.tileHeight > 0) {
    return Math.ceil(info.width / info.tileWidth) * Math.ceil(info.height / info.tileHeight);
  }
  return Math.ceil(info.height / Math.max(1, info.rowsPerStrip));
}

/** The bytes of one row of a strip, or of one row of a tile. */
export function rowBytes(info: TiffInfo, pixels: number): number {
  return Math.ceil((pixels * (info.bits[0] ?? 1) * info.samples) / 8);
}

/** The bytes an uncompressed strip or tile needs: all its rows, the last strip's shorter ones apart. */
function plainSize(info: TiffInfo, index: number): number {
  if (info.tileWidth > 0) return info.tileHeight * rowBytes(info, info.tileWidth);
  const rows = Math.min(info.rowsPerStrip, info.height - index * info.rowsPerStrip);
  return rows * rowBytes(info, info.width);
}

/** Throws unless every strip or tile is in the file; a TIFF that stops short is damaged. */
export function checkComplete(info: TiffInfo, length: number): void {
  const n = chunkCount(info);
  const incomplete = new PhotoError('damaged', 'the strips or tiles are not all in the file');
  if (n === 0 || n > MAX_CHUNKS || info.offsets.length < n) throw incomplete;
  if ((info.tileWidth === 0) !== (info.tileHeight === 0)) throw incomplete;
  for (let i = 0; i < n; i++) {
    const at = info.offsets[i] ?? 0;
    const size = info.compression === 1 ? plainSize(info, i) : (info.counts[i] ?? 0);
    if (at < 8 || size < 1 || at + size > length) throw incomplete;
  }
}

/** The error to throw for a kind that is not shown, or null. */
export function unsupportedError(info: TiffInfo): PhotoError | null {
  const detail = unsupportedDetail(info);
  return detail ? new PhotoError('unsupported-kind', detail, 0, detail) : null;
}
