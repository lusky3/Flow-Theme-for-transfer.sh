/** What a photo file is, read from its first bytes and never from its name. */
export type PhotoFormat = 'heic' | 'tiff';

export interface PhotoKind {
  /** `heic` or `tiff` when this code can decode it itself, `other` for any other picture a browser may show. */
  readonly format: PhotoFormat | 'other';
  /** The type to give the browser, so that it picks its decoder from the data. */
  readonly mime: string;
}

export interface PhotoHeader {
  readonly width: number;
  readonly height: number;
  /** The EXIF orientation (1 to 8) a TIFF stores, 1 when it stores none. */
  readonly orientation: number;
  /** Pages (TIFF) in the file, 1 for any other. */
  readonly pages: number;
}

export const MAX_PHOTO_PIXELS = 50_000_000;
export const MAX_PHOTO_PIXELS_PHONE = 25_000_000;
/** The longest side of a decoded photo as shown; larger ones are reduced to save memory. */
export const SHOWN_SIDE = 4096;
export const SHOWN_SIDE_PHONE = 2048;
/** The worker is stopped after this long. */
export const DECODE_TIMEOUT_MS = 20_000;

const MAX_PAGES = 10_000;
const HEIC_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'hevm', 'hevs']);
const GENERIC_BRANDS = new Set(['mif1', 'msf1']);
const AVIF_BRANDS = new Set(['avif', 'avis']);

const ascii = (bytes: Uint8Array, at: number, length: number): string =>
  String.fromCodePoint(...bytes.subarray(at, at + length));

/** The brands of an ISO media file: the major brand and the compatible ones that fit in the first box. */
function brandsOf(bytes: Uint8Array): string[] {
  if (bytes.length < 12 || ascii(bytes, 4, 4) !== 'ftyp') return [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const end = Math.min(bytes.length, Math.max(16, view.getUint32(0)));
  const brands = [ascii(bytes, 8, 4)];
  for (let at = 16; at + 4 <= end; at += 4) brands.push(ascii(bytes, at, 4));
  return brands;
}

function isoKind(bytes: Uint8Array): PhotoKind | null {
  const brands = brandsOf(bytes);
  if (brands.some((brand) => AVIF_BRANDS.has(brand)))
    return { format: 'other', mime: 'image/avif' };
  if (brands.some((brand) => HEIC_BRANDS.has(brand))) return { format: 'heic', mime: 'image/heic' };
  if (brands.some((brand) => GENERIC_BRANDS.has(brand)))
    return { format: 'heic', mime: 'image/heif' };
  return null;
}

const MAGIC: ReadonlyArray<readonly [readonly number[], string]> = [
  [[0x89, 0x50, 0x4e, 0x47], 'image/png'],
  [[0xff, 0xd8, 0xff], 'image/jpeg'],
  [[0x47, 0x49, 0x46, 0x38], 'image/gif'],
  [[0x42, 0x4d], 'image/bmp'],
];

function otherKind(bytes: Uint8Array): PhotoKind | null {
  const found = MAGIC.find(([magic]) => magic.every((byte, i) => bytes[i] === byte));
  if (found) return { format: 'other', mime: found[1] };
  const riff = bytes.length >= 12 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP';
  return riff ? { format: 'other', mime: 'image/webp' } : null;
}

const TIFF_LITTLE = [0x49, 0x49, 0x2a, 0];
const TIFF_BIG = [0x4d, 0x4d, 0, 0x2a];

const startsWith = (bytes: Uint8Array, magic: readonly number[]): boolean =>
  magic.every((byte, i) => bytes[i] === byte);

/** A TIFF with 64-bit offsets. No browser and no code here reads it, but it is not damaged. */
export function isBigTiff(bytes: Uint8Array): boolean {
  return startsWith(bytes, [0x49, 0x49, 0x2b, 0]) || startsWith(bytes, [0x4d, 0x4d, 0, 0x2b]);
}

function isTiff(bytes: Uint8Array): boolean {
  return bytes.length >= 8 && (startsWith(bytes, TIFF_LITTLE) || startsWith(bytes, TIFF_BIG));
}

/** The kind of picture, or null when the first bytes are none that a browser or this code can show. */
export function sniffPhoto(bytes: Uint8Array): PhotoKind | null {
  if (isTiff(bytes)) return { format: 'tiff', mime: 'image/tiff' };
  return isoKind(bytes) ?? otherKind(bytes);
}

/** A cursor over bytes that answers 0 for anything outside them, so that a short file cannot throw. */
export class Reader {
  private readonly view: DataView;

  constructor(
    bytes: Uint8Array,
    readonly little = false
  ) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  }

  get length(): number {
    return this.view.byteLength;
  }

  u8(at: number): number {
    return at >= 0 && at < this.length ? this.view.getUint8(at) : 0;
  }

  u16(at: number): number {
    return at >= 0 && at + 2 <= this.length ? this.view.getUint16(at, this.little) : 0;
  }

  u32(at: number): number {
    return at >= 0 && at + 4 <= this.length ? this.view.getUint32(at, this.little) : 0;
  }
}

interface IfdEntries {
  readonly values: ReadonlyMap<number, number>;
  readonly next: number;
}

/** The SHORT and LONG values of one TIFF directory, by tag, and where the next directory is. */
function readIfd(reader: Reader, at: number): IfdEntries | null {
  if (at < 8 || at + 2 > reader.length) return null;
  const count = reader.u16(at);
  const values = new Map<number, number>();
  for (let i = 0; i < count; i++) {
    const entry = at + 2 + i * 12;
    const type = reader.u16(entry + 2);
    if (type === 3) values.set(reader.u16(entry), reader.u16(entry + 8));
    else if (type === 4) values.set(reader.u16(entry), reader.u32(entry + 8));
  }
  return { values, next: reader.u32(at + 2 + count * 12) };
}

/** The number of directories in the chain that starts after the first one, a loop or a cut ending it. */
function countPages(reader: Reader, first: IfdEntries, start: number): number {
  const seen = new Set<number>([start]);
  let pages = 1;
  let next = first.next;
  while (next !== 0 && !seen.has(next) && pages < MAX_PAGES) {
    seen.add(next);
    const ifd = readIfd(reader, next);
    if (!ifd) break;
    pages++;
    next = ifd.next;
  }
  return pages;
}

/** The stored orientation, 1 when there is none or it is not one of the eight. */
function orientationOf(values: ReadonlyMap<number, number>): number {
  const turn = values.get(274) ?? 1;
  return turn >= 1 && turn <= 8 ? turn : 1;
}

/** The size, orientation and number of pages of a TIFF, from its directories only. */
export function readTiffHeader(bytes: Uint8Array): PhotoHeader | null {
  if (!isTiff(bytes)) return null;
  const reader = new Reader(bytes, bytes[0] === 0x49);
  const start = reader.u32(4);
  const first = readIfd(reader, start);
  if (!first) return null;
  const width = first.values.get(256) ?? 0;
  const height = first.values.get(257) ?? 0;
  if (width === 0 || height === 0) return null;
  const pages = countPages(reader, first, start);
  return { width, height, orientation: orientationOf(first.values), pages };
}

interface Box {
  readonly type: string;
  readonly body: number;
  readonly end: number;
}

/** The boxes between two offsets of an ISO media file. A box that does not fit ends the list. */
function boxesIn(bytes: Uint8Array, reader: Reader, start: number, end: number): Box[] {
  const found: Box[] = [];
  for (let at = start; at + 8 <= end && found.length < 10_000;) {
    const size = reader.u32(at);
    const large = size === 1;
    const length = size === 0 ? end - at : large ? reader.u32(at + 12) : size;
    const header = large ? 16 : 8;
    if (length < header || at + length > end) break;
    found.push({ type: ascii(bytes, at + 4, 4), body: at + header, end: at + length });
    at += length;
  }
  return found;
}

/** The box of a type, among the boxes between two offsets. */
function childOf(bytes: Uint8Array, reader: Reader, parent: Box, type: string, skip = 0) {
  return boxesIn(bytes, reader, parent.body + skip, parent.end).find((box) => box.type === type);
}

/** The properties of one item, as indices into the property list (1 based). */
function associationsAt(reader: Reader, at: number, count: number, wide: boolean): number[] {
  const step = wide ? 2 : 1;
  return Array.from({ length: count }, (_, j) => {
    const value = wide ? reader.u16(at + j * step) & 0x7fff : reader.u8(at + j * step) & 0x7f;
    return value;
  });
}

/** The properties each item has, from an `ipma` box. */
function associationsOf(reader: Reader, ipma: Box, itemId: number): number[] {
  const idSize = reader.u8(ipma.body) >= 1 ? 4 : 2;
  const wide = (reader.u8(ipma.body + 3) & 1) === 1;
  let at = ipma.body + 8;
  for (let i = reader.u32(ipma.body + 4); i > 0 && at < ipma.end; i--) {
    const id = idSize === 4 ? reader.u32(at) : reader.u16(at);
    const count = reader.u8(at + idSize);
    at += idSize + 1;
    if (id === itemId) return associationsAt(reader, at, count, wide);
    at += count * (wide ? 2 : 1);
  }
  return [];
}

/** The `ispe` box among the properties of an item, as a width and a height. */
function sizeOfItem(reader: Reader, properties: Box[], indices: number[]): PhotoHeader | null {
  const ispe = indices.map((index) => properties[index - 1]).find((box) => box?.type === 'ispe');
  if (!ispe) return null;
  const width = reader.u32(ispe.body + 4);
  const height = reader.u32(ispe.body + 8);
  return width > 0 && height > 0 ? { width, height, orientation: 1, pages: 1 } : null;
}

/** The size of the primary image of a HEIC or HEIF file, from its `ispe` box, read without decoding. */
export function readHeicHeader(bytes: Uint8Array): PhotoHeader | null {
  const reader = new Reader(bytes);
  const meta = boxesIn(bytes, reader, 0, bytes.length).find((box) => box.type === 'meta');
  if (!meta) return null;
  const pitm = childOf(bytes, reader, meta, 'pitm', 4);
  const iprp = childOf(bytes, reader, meta, 'iprp', 4);
  const ipco = iprp && childOf(bytes, reader, iprp, 'ipco');
  const ipma = iprp && childOf(bytes, reader, iprp, 'ipma');
  if (!pitm || !ipco || !ipma) return null;
  const id = reader.u8(pitm.body) === 0 ? reader.u16(pitm.body + 4) : reader.u32(pitm.body + 4);
  const properties = boxesIn(bytes, reader, ipco.body, ipco.end);
  return sizeOfItem(reader, properties, associationsOf(reader, ipma, id));
}

/** The pixel limit of this device. */
export const pixelLimit = (phone: boolean): number =>
  phone ? MAX_PHOTO_PIXELS_PHONE : MAX_PHOTO_PIXELS;

/** The longest side the decoded photo is shown at on this device. */
export const shownSide = (phone: boolean): number => (phone ? SHOWN_SIDE_PHONE : SHOWN_SIDE);

/** Megapixels, for a message. */
export const megapixels = (pixels: number): string =>
  (pixels / 1_000_000).toLocaleString('en-US', { maximumFractionDigits: 1 });

/** How much to reduce a picture so that its longest side fits, 1 when it already does. */
export function reduction(width: number, height: number, maxSide: number): number {
  return Math.min(1, maxSide / Math.max(width, height));
}

export interface Oriented {
  /** The six values for `setTransform` of a canvas, for a picture of the given size. */
  readonly matrix: readonly [number, number, number, number, number, number];
  readonly width: number;
  readonly height: number;
}

/** The turn or flip that EXIF orientation 1 to 8 asks for, as a canvas transform and the size it gives. */
export function orientation(code: number, width: number, height: number): Oriented {
  switch (code) {
    case 2:
      return { matrix: [-1, 0, 0, 1, width, 0], width, height };
    case 3:
      return { matrix: [-1, 0, 0, -1, width, height], width, height };
    case 4:
      return { matrix: [1, 0, 0, -1, 0, height], width, height };
    case 5:
      return { matrix: [0, 1, 1, 0, 0, 0], width: height, height: width };
    case 6:
      return { matrix: [0, 1, -1, 0, height, 0], width: height, height: width };
    case 7:
      return { matrix: [0, -1, -1, 0, height, width], width: height, height: width };
    case 8:
      return { matrix: [0, -1, 1, 0, 0, width], width: height, height: width };
    default:
      return { matrix: [1, 0, 0, 1, 0, 0], width, height };
  }
}

export type PhotoFailure =
  'damaged' | 'too-large' | 'unsupported' | 'unsupported-kind' | 'timeout' | 'unavailable';

export class PhotoError extends Error {
  constructor(
    readonly code: PhotoFailure,
    message: string,
    /** The size of a picture that is too large, in pixels. */
    readonly pixels = 0,
    /** For `unsupported-kind`: what is unsupported about the file, such as `zstd compression`. */
    readonly detail = ''
  ) {
    super(message);
  }
}

/** Thrown by the worker when `libheif.js` or `libheif.wasm` could not be fetched: the viewer, not the browser or the photo, is at fault. */
export class HeifLoadError extends Error {}

/** What to tell a visitor who cannot see the photo, as the end of "Preview not available: ...". */
export function failureReason(code: PhotoFailure, pixels = 0, phone = false, detail = ''): string {
  switch (code) {
    case 'unsupported-kind':
      return `this kind of TIFF (${detail}) cannot be shown here.`;
    case 'too-large':
      return `this photo has ${megapixels(pixels)} megapixels, and ${megapixels(pixelLimit(phone))} is the most that is shown here.`;
    case 'timeout':
      return 'showing this photo took too long.';
    case 'unavailable':
      return 'the photo viewer could not be loaded.';
    case 'unsupported':
      return 'this browser cannot show this kind of photo.';
    default:
      return 'the file is damaged or is not a HEIC or TIFF photo.';
  }
}
