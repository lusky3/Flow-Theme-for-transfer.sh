import { decodeZipName } from './names';
import {
  ArchiveFormatError,
  ArchiveLimitError,
  formatDate,
  type ArchiveEntry,
  type ArchiveLimits,
  type ArchiveListing,
  type ByteSource,
} from './types';

const EOCD_SIG = 0x06054b50;
const EOCD_SIZE = 22;
const MAX_COMMENT = 0xffff;
const LOCATOR_SIG = 0x07064b50;
const LOCATOR_SIZE = 20;
const EOCD64_SIG = 0x06064b50;
const EOCD64_SIZE = 56;
const ENTRY_SIG = 0x02014b50;
const ENTRY_SIZE = 46;
const TWO_32 = 0x1_0000_0000;
const MAX_SIZE = Number.MAX_SAFE_INTEGER;

/** How the end of the file is read: the comment, the end record and the ZIP64 locator in one request. */
const TAIL_BYTES = EOCD_SIZE + MAX_COMMENT + LOCATOR_SIZE;

function view(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

/** A 64 bit number, or null when it is too large to be a size here. */
function u64(data: DataView, at: number): number | null {
  const high = data.getUint32(at + 4, true);
  return high > 0x1f_ffff ? null : high * TWO_32 + data.getUint32(at, true);
}

interface Directory {
  readonly offset: number;
  readonly size: number;
  /** Where the record after the directory starts in the file: the ZIP64 end record, or the end record. */
  readonly end: number;
}

/** The last place an end-of-directory record can start: scanning back, skipping text that only looks like one. */
function findEndRecord(tail: Uint8Array): number {
  const data = view(tail);
  for (let at = tail.length - EOCD_SIZE; at >= 0; at--) {
    if (data.getUint32(at, true) === EOCD_SIG) {
      const comment = data.getUint16(at + 20, true);
      if (at + EOCD_SIZE + comment <= tail.length) return at;
    }
  }
  throw new ArchiveFormatError('this is not a ZIP archive, or it is cut short.');
}

interface Tail {
  readonly bytes: Uint8Array;
  /** Where `bytes` starts in the file. */
  readonly start: number;
}

interface Zip64Record {
  readonly data: DataView;
  /** Where the record is in the file. */
  readonly at: number;
}

/** `size` bytes of the file at `offset`, from the tail when they are in it, or with one more small request. */
async function readAt(
  source: ByteSource,
  tail: Tail,
  offset: number,
  size: number
): Promise<Uint8Array> {
  if (offset < 0 || offset + size > source.size) return new Uint8Array(0);
  return offset >= tail.start
    ? tail.bytes.subarray(offset - tail.start, offset - tail.start + size)
    : source.read(offset, offset + size);
}

/** True when `bytes` start with the ZIP64 end record. */
function isZip64Record(bytes: Uint8Array): boolean {
  return bytes.length >= EOCD64_SIZE && view(bytes).getUint32(0, true) === EOCD64_SIG;
}

/**
 * The ZIP64 end record: where the locator says, or, for a file with data in front of the archive
 * (which moves every stated offset), where it must be to end right before the locator.
 */
async function readZip64(source: ByteSource, tail: Tail, locatorAt: number): Promise<Zip64Record> {
  const offset = u64(view(tail.bytes), locatorAt + 8);
  const stated =
    offset === null ? new Uint8Array(0) : await readAt(source, tail, offset, EOCD64_SIZE);
  if (offset !== null && isZip64Record(stated)) return { data: view(stated), at: offset };
  const before = tail.start + locatorAt - EOCD64_SIZE;
  const found = await readAt(source, tail, before, EOCD64_SIZE);
  if (!isZip64Record(found)) throw new ArchiveFormatError('the ZIP64 end record is damaged.');
  return { data: view(found), at: before };
}

/** True when a field of the end record holds the marker that says its real value is in the ZIP64 record. */
function usesZip64(data: DataView, at: number): boolean {
  return (
    data.getUint32(at + 12, true) === 0xffffffff ||
    data.getUint32(at + 16, true) === 0xffffffff ||
    data.getUint16(at + 10, true) === 0xffff
  );
}

/** Where the central directory is, from the end record and, for ZIP64, its extra record. */
async function locateDirectory(source: ByteSource, tail: Tail): Promise<Directory> {
  const at = findEndRecord(tail.bytes);
  const data = view(tail.bytes);
  const size32 = data.getUint32(at + 12, true);
  const offset32 = data.getUint32(at + 16, true);
  const hasLocator = at >= LOCATOR_SIZE && data.getUint32(at - LOCATOR_SIZE, true) === LOCATOR_SIG;
  if (!hasLocator) {
    if (usesZip64(data, at)) throw new ArchiveFormatError('the ZIP64 locator is missing.');
    return { offset: offset32, size: size32, end: tail.start + at };
  }
  const record = await readZip64(source, tail, at - LOCATOR_SIZE);
  const size = u64(record.data, 40);
  const offset = u64(record.data, 48);
  if (size === null || offset === null) {
    throw new ArchiveFormatError('the central directory is outside the file.');
  }
  return { offset, size, end: record.at };
}

/** The first value of the ZIP64 extra field (id 1): the uncompressed size, when its 32 bit field was the marker. */
function zip64Size(extra: Uint8Array): number | null {
  const data = view(extra);
  for (let at = 0; at + 4 <= extra.length;) {
    const length = data.getUint16(at + 2, true);
    if (data.getUint16(at, true) === 1) {
      return length >= 8 && at + 12 <= extra.length ? u64(data, at + 4) : null;
    }
    at += 4 + length;
  }
  return null;
}

/** The uncompressed size of an entry: the 32 bit field, or the ZIP64 value when that is the marker. */
function entrySize(data: DataView, at: number, extra: Uint8Array): number | null {
  const size = data.getUint32(at + 24, true);
  return size === 0xffffffff ? zip64Size(extra) : size;
}

function dosDate(data: DataView, at: number): string | null {
  const time = data.getUint16(at + 12, true);
  const date = data.getUint16(at + 14, true);
  return formatDate(1980 + (date >> 9), (date >> 5) & 15, date & 31, time >> 11, (time >> 5) & 63);
}

function entryKind(name: string): ArchiveEntry['kind'] {
  return name.endsWith('/') || name.endsWith('\\') ? 'directory' : 'file';
}

interface Parsed {
  readonly entry: ArchiveEntry | null;
  readonly size: number;
  readonly next: number;
}

/** One record of the central directory at `at`. `keep` false skips decoding when the list is full. */
function parseEntry(directory: Uint8Array, at: number, keep: boolean): Parsed {
  const data = view(directory);
  if (at + ENTRY_SIZE > directory.length || data.getUint32(at, true) !== ENTRY_SIG) {
    throw new ArchiveFormatError('the central directory is damaged.');
  }
  const flags = data.getUint16(at + 8, true);
  const method = data.getUint16(at + 10, true);
  const nameLength = data.getUint16(at + 28, true);
  const extraLength = data.getUint16(at + 30, true);
  const commentLength = data.getUint16(at + 32, true);
  const nameAt = at + ENTRY_SIZE;
  const next = nameAt + nameLength + extraLength + commentLength;
  if (next > directory.length) throw new ArchiveFormatError('the central directory is cut short.');
  const extra = directory.subarray(nameAt + nameLength, nameAt + nameLength + extraLength);
  const size = entrySize(data, at, extra);
  if (!keep) return { entry: null, size: size ?? 0, next };
  const name = decodeZipName(
    directory.subarray(nameAt, nameAt + nameLength),
    (flags & 0x800) !== 0
  );
  const entry: ArchiveEntry = {
    name,
    size,
    date: dosDate(data, at),
    kind: entryKind(name),
    // bit 0: the old password scheme, bit 6: strong encryption, method 99: AES
    encrypted: (flags & 0x41) !== 0 || method === 99,
  };
  return { entry, size: size ?? 0, next };
}

/** Walks the central directory: the first `maxEntries` entries are kept, all of them are counted. */
function parseDirectory(directory: Uint8Array, maxEntries: number): ArchiveListing {
  const entries: ArchiveEntry[] = [];
  let count = 0;
  let totalSize = 0;
  for (let at = 0; at < directory.length;) {
    const parsed = parseEntry(directory, at, entries.length < maxEntries);
    if (parsed.entry) entries.push(parsed.entry);
    count += 1;
    totalSize = Math.min(MAX_SIZE, totalSize + parsed.size);
    at = parsed.next;
  }
  return { format: 'zip', entries, count, totalSize, incomplete: false };
}

/** True when the bytes start with the signature of a central directory entry. */
function startsDirectory(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && view(bytes).getUint32(0, true) === ENTRY_SIG;
}

/** The directory bytes at `offset`, or null when they are not there (outside the file, or not a directory). */
async function directoryAt(
  source: ByteSource,
  tail: Tail,
  offset: number,
  size: number
): Promise<Uint8Array | null> {
  const bytes = await readAt(source, tail, offset, size);
  return bytes.length === size && startsDirectory(bytes) ? bytes : null;
}

/** The central directory, from where it is stated, or, with data in front of the archive, right before the end record. */
async function readDirectory(
  source: ByteSource,
  tail: Tail,
  where: Directory,
  limits: ArchiveLimits
): Promise<Uint8Array> {
  if (where.size > limits.maxDirectoryBytes) {
    throw new ArchiveLimitError('the list of files in this ZIP is too large to read here.');
  }
  if (where.size === 0 && where.offset <= source.size) return new Uint8Array(0);
  const found =
    (await directoryAt(source, tail, where.offset, where.size)) ??
    (await directoryAt(source, tail, where.end - where.size, where.size));
  if (found) return found;
  const outside = where.offset + where.size > source.size;
  throw new ArchiveFormatError(
    outside ? 'the central directory is outside the file.' : 'the central directory is damaged.'
  );
}

/**
 * Lists a ZIP from its central directory: the end of the file first (a few kilobytes), then the
 * directory itself, so a very large archive needs only a few small reads. Nothing is unpacked and no
 * size in the file is trusted for anything but display: every read is bounded by the file size and by
 * `limits`.
 */
export async function listZip(source: ByteSource, limits: ArchiveLimits): Promise<ArchiveListing> {
  const length = Math.min(source.size, TAIL_BYTES);
  if (length < EOCD_SIZE) throw new ArchiveFormatError('this is not a ZIP archive.');
  const start = source.size - length;
  const tail: Tail = { bytes: await source.read(start, source.size), start };
  if (tail.bytes.length < length) throw new ArchiveFormatError('the end of the file is missing.');
  const where = await locateDirectory(source, tail);
  const directory = await readDirectory(source, tail, where, limits);
  return parseDirectory(directory, limits.maxEntries);
}
