import { decodeZipName } from './names';
import { memorySource } from './rangeSource';
import {
  ArchiveEncryptedError,
  ArchiveFormatError,
  ArchiveLimitError,
  DEFAULT_LIMITS,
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

const LOCAL_SIG = 0x04034b50;
const LOCAL_SIZE = 30;
const MARKER = 0xffffffff;

/** What the central directory says about one file: where its data is and how it is packed. */
interface Member {
  readonly name: string;
  readonly method: number;
  readonly flags: number;
  readonly packedSize: number;
  readonly offset: number;
}

/** The record of the central directory at `at`, and where the next one starts. */
function memberAt(directory: Uint8Array, at: number): { member: Member; next: number } {
  const parsed = parseEntry(directory, at, true);
  const data = view(directory);
  const packedSize = data.getUint32(at + 20, true);
  const offset = data.getUint32(at + 42, true);
  if (packedSize === MARKER || offset === MARKER) {
    throw new ArchiveFormatError('a ZIP64 file is not supported here.');
  }
  const member: Member = {
    name: parsed.entry?.name ?? '',
    method: data.getUint16(at + 10, true),
    flags: data.getUint16(at + 8, true),
    packedSize,
    offset,
  };
  return { member, next: parsed.next };
}

/** The packed bytes of a member, found through its local header. */
function packedBytes(bytes: Uint8Array, member: Member): Uint8Array {
  const data = view(bytes);
  if (
    member.offset + LOCAL_SIZE > bytes.length ||
    data.getUint32(member.offset, true) !== LOCAL_SIG
  ) {
    throw new ArchiveFormatError('a file in the ZIP is damaged.');
  }
  const start =
    member.offset +
    LOCAL_SIZE +
    data.getUint16(member.offset + 26, true) +
    data.getUint16(member.offset + 28, true);
  if (start + member.packedSize > bytes.length) {
    throw new ArchiveFormatError('a file in the ZIP is cut short.');
  }
  return bytes.subarray(start, start + member.packedSize);
}

/** Joins the pieces into one array. */
function join(chunks: readonly Uint8Array[], length: number): Uint8Array {
  const out = new Uint8Array(length);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

/** Bytes of packed data given to the decompressor at a time. At the best ratio of deflate, 1,032 to 1, this is 16 MB out. */
const FEED_PIECE = 16 * 1024;

/**
 * A file that unpacks to less than this is always read to its end. It is small so that a workbook of
 * a hundred sheets, each of which stops after its first rows, stays within what may be unpacked.
 */
const READ_WHOLE_BELOW = 256 * 1024;

/** What `inflate` gives: the data, and whether it is all of the file. */
interface Inflated {
  readonly data: Uint8Array;
  readonly complete: boolean;
}

/**
 * Inflates raw deflate data, counting what comes out. It stops with a limit error as soon as the
 * count passes `budget`, whatever the headers of the file claim, so that a compression bomb is
 * never expanded. When `stop` says there is enough after a piece, the rest is left packed.
 */
async function inflate(
  packed: Uint8Array,
  budget: number,
  stop: ((piece: Uint8Array) => boolean) | null
): Promise<Inflated> {
  // fed in small pieces, one when the decompressor asks, so that a browser that gives all it has
  // unpacked at once still gives it in pieces that can be counted, and a file that stops early is not all fed
  let fed = 0;
  const source = new ReadableStream<Uint8Array>({
    pull(controller) {
      controller.enqueue(packed.subarray(fed, fed + FEED_PIECE));
      fed += FEED_PIECE;
      if (fed >= packed.length) controller.close();
    },
  });
  const stream = source.pipeThrough(
    new DecompressionStream('deflate-raw') as unknown as ReadableWritablePair<
      Uint8Array,
      Uint8Array
    >
  );
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  let complete = true;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > budget) {
        await reader.cancel();
        throw new ArchiveLimitError('the file unpacks to more data than is read here.');
      }
      chunks.push(value);
      // a file that unpacks to a few hundred kilobytes is read whole, so that what is counted in it is exact
      if (stop?.(value) && length >= READ_WHOLE_BELOW) {
        complete = false;
        await reader.cancel();
        break;
      }
    }
  } catch (error) {
    if (error instanceof ArchiveLimitError) throw error;
    throw new ArchiveFormatError('a file in the ZIP is damaged.', { cause: error });
  }
  return { data: join(chunks, length), complete };
}

/** One member unpacked, with at most `budget` bytes. */
async function unpackMember(
  bytes: Uint8Array,
  member: Member,
  budget: number,
  stop: ((piece: Uint8Array) => boolean) | null
): Promise<Inflated> {
  if ((member.flags & 0x41) !== 0 || member.method === 99) {
    throw new ArchiveEncryptedError('the ZIP is encrypted.');
  }
  const packed = packedBytes(bytes, member);
  if (packed.length === 0) return { data: packed, complete: true };
  if (member.method === 0) {
    if (packed.length > budget) {
      throw new ArchiveLimitError('the file unpacks to more data than is read here.');
    }
    return { data: packed, complete: true };
  }
  if (member.method !== 8) throw new ArchiveFormatError('the ZIP uses a packing that is not read.');
  return inflate(packed, budget, stop);
}

export interface UnzipLimits {
  /** The most bytes all files together may unpack to, counted while unpacking. */
  readonly maxTotalBytes: number;
  readonly maxEntries: number;
}

export interface UnzipOptions {
  /** True for a file that is unpacked. Any other is not unpacked at all, and `skipped` is told its name. */
  readonly wanted?: (name: string) => boolean;
  readonly skipped?: (name: string) => void;
  /**
   * For a file that need not be read to its end: a function that is given each piece as it comes
   * out and says when there is enough. The rest of the file is then left packed.
   */
  readonly stopper?: (name: string) => ((piece: Uint8Array) => boolean) | null;
}

/** False for a file that is not unpacked; its name is then given to `skipped`. */
function isWanted(name: string, options: UnzipOptions): boolean {
  const wanted = options.wanted?.(name) ?? true;
  if (!wanted) options.skipped?.(name);
  return wanted;
}

/**
 * Unpacks the files of a ZIP that is in memory and hands each to `visit`, which may throw to stop.
 * `complete` is false for a file that was read only in part (see `stopper`). Names are as stored;
 * folders are skipped. The total of what is unpacked is counted as the data comes out of the
 * decompressor and is never taken from the sizes in the file.
 */
export async function unzip(
  bytes: Uint8Array,
  limits: UnzipLimits,
  visit: (name: string, data: Uint8Array, complete: boolean) => void,
  options: UnzipOptions = {}
): Promise<void> {
  const source = memorySource(bytes);
  const length = Math.min(bytes.length, TAIL_BYTES);
  if (length < EOCD_SIZE) throw new ArchiveFormatError('this is not a ZIP archive.');
  const start = bytes.length - length;
  const tail: Tail = { bytes: bytes.subarray(start), start };
  const where = await locateDirectory(source, tail);
  const directory = await readDirectory(source, tail, where, {
    ...DEFAULT_LIMITS,
    maxEntries: limits.maxEntries,
  });
  let remaining = limits.maxTotalBytes;
  let count = 0;
  for (let at = 0; at < directory.length;) {
    const { member, next } = memberAt(directory, at);
    at = next;
    if (++count > limits.maxEntries) throw new ArchiveLimitError('the ZIP has too many files.');
    if (entryKind(member.name) === 'directory') continue;
    if (!isWanted(member.name, options)) continue;
    const stop = options.stopper?.(member.name) ?? null;
    const { data, complete } = await unpackMember(bytes, member, remaining, stop);
    remaining -= data.length;
    visit(member.name, data, complete);
  }
}
