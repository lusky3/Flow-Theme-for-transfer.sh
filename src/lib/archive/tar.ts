import { ByteReader, StreamLimitError } from './reader';
import {
  ArchiveFormatError,
  NetworkError,
  dateFromUnix,
  type ArchiveEntry,
  type ArchiveLimits,
  type ArchiveListing,
} from './types';

const BLOCK = 512;
/** Extended headers and long names are short; anything bigger is not a real archive. */
const MAX_META_BYTES = 1024 * 1024;
const MAX_SIZE = Number.MAX_SAFE_INTEGER;

const text = new TextDecoder('utf-8');

function field(block: Uint8Array, from: number, length: number): Uint8Array {
  const bytes = block.subarray(from, from + length);
  const end = bytes.indexOf(0);
  return end === -1 ? bytes : bytes.subarray(0, end);
}

/** A number written in octal, or in base 256 (a leading byte with the top bit set). */
function readNumber(block: Uint8Array, from: number, length: number): number | null {
  const bytes = block.subarray(from, from + length);
  if ((bytes[0] & 0x80) !== 0) {
    if (bytes[0] === 0xff) return null;
    let value = bytes[0] & 0x7f;
    for (const byte of bytes.subarray(1)) {
      value = Math.min(MAX_SIZE, value * 256 + byte);
    }
    return value;
  }
  const digits = text.decode(field(block, from, length)).trim();
  if (digits === '') return 0;
  return [...digits].every((c) => c >= '0' && c <= '7') ? Number.parseInt(digits, 8) : null;
}

/** The sum of the header bytes with the checksum field counted as spaces. */
function checksum(block: Uint8Array): number {
  let sum = 0;
  for (const [i, byte] of block.entries()) sum += i >= 148 && i < 156 ? 0x20 : byte;
  return sum;
}

/** True when the 512 bytes are a tar header: the stored checksum is the sum of the bytes. */
export function isTarHeader(block: Uint8Array): boolean {
  return block.length >= BLOCK && readNumber(block, 148, 8) === checksum(block);
}

function isZero(block: Uint8Array): boolean {
  return block.every((byte) => byte === 0);
}

/** `key=value` records of a PAX extended header, each one `<length> key=value\n`. */
function parsePax(data: Uint8Array): Map<string, string> {
  const records = new Map<string, string>();
  let at = 0;
  while (at < data.length) {
    const space = data.indexOf(0x20, at);
    const length =
      space === -1 ? Number.NaN : Number.parseInt(text.decode(data.subarray(at, space)), 10);
    if (!(length > space - at) || at + length > data.length) break;
    const record = text.decode(data.subarray(space + 1, at + length - 1));
    const equals = record.indexOf('=');
    if (equals > 0) records.set(record.slice(0, equals), record.slice(equals + 1));
    at += length;
  }
  return records;
}

/** What an extended header or a GNU long name says about the entry that follows it. */
interface Overrides {
  path?: string;
  size?: number;
  mtime?: number;
}

function withPax(overrides: Overrides, pax: Map<string, string>): Overrides {
  const next = { ...overrides };
  const path = pax.get('path');
  if (path !== undefined) next.path = path;
  const size = Number.parseInt(pax.get('size') ?? '', 10);
  if (Number.isFinite(size) && size >= 0) next.size = size;
  const mtime = Number.parseFloat(pax.get('mtime') ?? '');
  if (Number.isFinite(mtime)) next.mtime = mtime;
  return next;
}

const TYPE_KINDS = new Map<string, ArchiveEntry['kind']>([
  ['0', 'file'],
  ['\0', 'file'],
  ['7', 'file'],
  ['5', 'directory'],
  ['1', 'link'],
  ['2', 'link'],
]);

function entryKind(type: string, name: string): ArchiveEntry['kind'] {
  const kind = TYPE_KINDS.get(type) ?? 'other';
  return kind === 'file' && name.endsWith('/') ? 'directory' : kind;
}

/** Types that carry no data, whatever the size field says (a hard link names a file, it does not hold it). */
/** Headers that describe the next entry instead of being one: extended (`x`, `g`), GNU long name and link name. */
const META_TYPES = new Set(['x', 'g', 'L', 'K']);

const NO_DATA_TYPES = new Set(['1', '2', '3', '4', '5', '6']);

interface Header {
  readonly type: string;
  readonly name: string;
  readonly size: number;
  readonly mtime: number | null;
}

/** A ustar header names its file in two parts; a GNU one (magic `ustar  `) has no prefix. */
function headerName(block: Uint8Array): string {
  const name = text.decode(field(block, 0, 100));
  const ustar = text.decode(block.subarray(257, 263)) === 'ustar\0';
  const prefix = ustar ? text.decode(field(block, 345, 155)) : '';
  return prefix === '' ? name : `${prefix}/${name}`;
}

function parseHeader(block: Uint8Array): Header | null {
  const size = readNumber(block, 124, 12);
  if (size === null) return null;
  return {
    type: String.fromCodePoint(block[156]),
    name: headerName(block),
    size,
    mtime: readNumber(block, 136, 12),
  };
}

/** The list being built: the first entries are kept, all of them are counted. */
class Collector {
  readonly entries: ArchiveEntry[] = [];
  count = 0;
  totalSize = 0;

  constructor(private readonly maxEntries: number) {}

  get full(): boolean {
    return this.count >= this.maxEntries;
  }

  add(entry: ArchiveEntry): void {
    this.count += 1;
    this.totalSize = Math.min(MAX_SIZE, this.totalSize + (entry.size ?? 0));
    this.entries.push(entry);
  }

  listing(note?: string): ArchiveListing {
    return {
      format: 'tar',
      entries: this.entries,
      count: this.count,
      totalSize: this.totalSize,
      incomplete: note !== undefined,
      note,
    };
  }
}

function toEntry(header: Header, overrides: Overrides): ArchiveEntry {
  const name = overrides.path ?? header.name;
  const kind = entryKind(header.type, name);
  const size = kind === 'file' ? (overrides.size ?? header.size) : null;
  return {
    name,
    size,
    date: dateFromUnix(overrides.mtime ?? header.mtime ?? Number.NaN),
    kind,
    encrypted: false,
  };
}

/** Data of an extended header or long name, or null when the stream ended inside it. */
async function readMeta(reader: ByteReader, size: number): Promise<Uint8Array | null> {
  if (size > MAX_META_BYTES) throw new ArchiveFormatError('a header in this TAR is too large.');
  const padded = Math.ceil(size / BLOCK) * BLOCK;
  const data = await reader.take(padded);
  return data.length < padded ? null : data.subarray(0, size);
}

const STOPPED_EARLY = 'The archive ends early: it may be cut short or damaged.';

interface State {
  overrides: Overrides;
  first: boolean;
}

/** An extended header or GNU long name: what it says applies to the next entry. */
async function applyMeta(reader: ByteReader, header: Header, state: State): Promise<string | null> {
  const data = await readMeta(reader, header.size);
  if (!data) return STOPPED_EARLY;
  if (header.type === 'x') state.overrides = withPax(state.overrides, parsePax(data));
  if (header.type === 'L') {
    state.overrides = { ...state.overrides, path: text.decode(field(data, 0, data.length)) };
  }
  return null;
}

/** An entry: it is counted, then its data is skipped. */
async function addEntry(
  reader: ByteReader,
  header: Header,
  collector: Collector,
  state: State
): Promise<string | null> {
  collector.add(toEntry(header, state.overrides));
  const data = NO_DATA_TYPES.has(header.type) ? 0 : (state.overrides.size ?? header.size);
  state.overrides = {};
  const padded = Math.ceil(data / BLOCK) * BLOCK;
  return (await reader.skip(padded)) < padded ? STOPPED_EARLY : null;
}

/** Handles one block. Returns a note when reading has to stop, `true` at the end of the archive. */
async function step(
  reader: ByteReader,
  block: Uint8Array,
  collector: Collector,
  state: State
): Promise<string | true | null> {
  if (isZero(block)) return true;
  const header = isTarHeader(block) ? parseHeader(block) : null;
  if (!header) {
    if (state.first) throw new ArchiveFormatError('this is not a TAR archive.');
    return STOPPED_EARLY;
  }
  state.first = false;
  return META_TYPES.has(header.type)
    ? applyMeta(reader, header, state)
    : addEntry(reader, header, collector, state);
}

const TIME_NOTE = 'Reading took too long, so the list is incomplete.';
const LOST_NOTE = 'The connection was lost, so the list is incomplete.';
const LIMIT_NOTE = 'The archive is larger than the preview reads, so the list is incomplete.';

/**
 * Lists a TAR (already decompressed) by reading its headers in order and skipping the data, so
 * nothing but a header at a time is kept. Reading stops at the end of the archive, at
 * `limits.maxEntries` entries, or when more than `limits.maxStreamBytes` has been read, and then the
 * list says it is incomplete. Declared sizes are only used to skip; the stream decides where it ends.
 */
export async function listTar(
  reader: ByteReader,
  limits: ArchiveLimits,
  signal?: AbortSignal
): Promise<ArchiveListing> {
  const collector = new Collector(limits.maxEntries);
  const state: State = { overrides: {}, first: true };
  try {
    for (;;) {
      const done = await readNext(reader, limits, collector, state);
      if (done) return done;
    }
  } catch (error) {
    return recover(error, collector, signal);
  }
}

/** Reads one more block. Returns the finished list when reading is over, or null to go on. */
async function readNext(
  reader: ByteReader,
  limits: ArchiveLimits,
  collector: Collector,
  state: State
): Promise<ArchiveListing | null> {
  if (collector.full) {
    const first = limits.maxEntries.toLocaleString('en-US');
    return collector.listing(
      `Only the first ${first} entries are read, so the list is incomplete.`
    );
  }
  const block = await reader.take(BLOCK);
  if (block.length < BLOCK)
    return collector.listing(block.length === 0 ? undefined : STOPPED_EARLY);
  const result = await step(reader, block, collector, state);
  if (result === true) return collector.listing();
  return result === null ? null : collector.listing(result);
}

/** What a failure while reading means for the list: a limit or a time out ends it, a damaged end shortens it. */
function recover(error: unknown, collector: Collector, signal?: AbortSignal): ArchiveListing {
  if (error instanceof StreamLimitError) return collector.listing(LIMIT_NOTE);
  if (signal?.aborted && collector.count > 0) return collector.listing(TIME_NOTE);
  if (error instanceof NetworkError && collector.count > 0) return collector.listing(LOST_NOTE);
  if (error instanceof ArchiveFormatError || collector.count === 0) throw error;
  return collector.listing(STOPPED_EARLY);
}
