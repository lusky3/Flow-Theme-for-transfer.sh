import { unzip, type UnzipOptions } from '../archive/zip';
import { ArchiveEncryptedError, ArchiveLimitError } from '../archive/types';
import {
  MAX_PARTS,
  MAX_UNPACKED_BYTES,
  OfficeError,
  isCompoundFile,
  type OfficeFormat,
} from './office';
import { hasDoctype, xmlText } from './xml';

/** The part every file of a kind must have. */
const MAIN_PARTS = new Map<OfficeFormat, string>([
  ['word', 'word/document.xml'],
  ['sheet', 'xl/workbook.xml'],
]);

const XML_NAME = /\.(?:xml|rels|vml)$/i;
const CONTENT_TYPES = '[Content_Types].xml';

/** A ZIP starts with a local file header, or, when it is empty, with its end record. */
function isZip(bytes: Uint8Array): boolean {
  return bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 3 || bytes[2] === 5);
}

/** True when the browser can unpack raw deflate data, which every current one can. */
function canInflate(): boolean {
  try {
    return typeof DecompressionStream === 'function' && !!new DecompressionStream('deflate-raw');
  } catch {
    return false;
  }
}

function failureOf(error: unknown): OfficeError {
  if (error instanceof OfficeError) return error;
  if (error instanceof ArchiveLimitError) return new OfficeError('too-large');
  if (error instanceof ArchiveEncryptedError) return new OfficeError('password');
  return new OfficeError('damaged');
}

/** What a name alone says: a VBA project means macros, whether or not the file is read. */
function checkName(name: string): void {
  if (/(?:^|\/)vbaProject\.bin$/i.test(name)) throw new OfficeError('macros');
}

/** What one file of the package that is read must pass: no document type declaration, no macros. */
function check(name: string, data: Uint8Array): void {
  checkName(name);
  if (XML_NAME.test(name) && hasDoctype(data)) throw new OfficeError('doctype');
  if (name === CONTENT_TYPES && /macroEnabled/i.test(xmlText(data))) {
    throw new OfficeError('macros');
  }
}

/** True for a name that is looked up as written, without folders that climb or start from the root. */
const isPlainName = (name: string): boolean =>
  !name.startsWith('/') && !name.split('/').includes('..');

/** Files that need not be read to their end, such as a sheet of which only the first rows are shown. */
export interface PartialRead {
  /** For a file read only in part: tells when there is enough (see `UnzipOptions.stopper`). */
  readonly stopper?: UnzipOptions['stopper'];
  /** Gets the name of each file that was read only in part. */
  readonly cut?: Set<string>;
}

/**
 * Unpacks a Word or Excel file into memory, one file at a time and with a count of everything that
 * comes out (never the sizes the file states), before anything reads it. Only the files `keep`
 * accepts (and the content types) are unpacked, and each is checked for a document type declaration. It refuses a file that is
 * not a ZIP (a password protected one is a compound file), has macros, declares a document type,
 * or is not of the kind that was asked for. Every file whose name `keep` accepts is returned.
 */
export async function openPackage(
  bytes: Uint8Array,
  format: OfficeFormat,
  keep: (name: string) => boolean,
  partial: PartialRead = {}
): Promise<Map<string, Uint8Array>> {
  if (isCompoundFile(bytes)) throw new OfficeError('password');
  if (!isZip(bytes)) throw new OfficeError('damaged');
  if (!canInflate()) throw new OfficeError('unsupported');
  const parts = new Map<string, Uint8Array>();
  try {
    await unzip(
      bytes,
      { maxTotalBytes: MAX_UNPACKED_BYTES, maxEntries: MAX_PARTS },
      (name, data, complete) => {
        check(name, data);
        if (!isPlainName(name) || !keep(name)) return;
        parts.set(name, data);
        if (!complete) partial.cut?.add(name);
      },
      {
        // a file that is not kept is not unpacked (a picture can be most of a package), except
        // the one that says whether the package can hold macros
        wanted: (name) => keep(name) || name === CONTENT_TYPES,
        skipped: checkName,
        stopper: partial.stopper,
      }
    );
  } catch (error) {
    throw failureOf(error);
  }
  if (!parts.has(MAIN_PARTS.get(format) ?? '')) throw new OfficeError('wrong-type');
  return parts;
}

/** One header of a stored file: a local one, or, with `offset`, its record in the central directory. */
function header(name: Uint8Array, data: Uint8Array, offset: number | null): Uint8Array {
  const central = offset !== null;
  const out = new Uint8Array((central ? 46 : 30) + name.length);
  const view = new DataView(out.buffer);
  const at = central ? 2 : 0;
  view.setUint32(0, central ? 0x02014b50 : 0x04034b50, true);
  if (central) view.setUint16(4, 20, true);
  view.setUint16(4 + at, 20, true);
  view.setUint16(6 + at, 0x800, true);
  view.setUint32(18 + at, data.length, true);
  view.setUint32(22 + at, data.length, true);
  view.setUint16(26 + at, name.length, true);
  if (central) view.setUint32(42, offset, true);
  out.set(name, central ? 46 : 30);
  return out;
}

/** The end record of a ZIP of `count` files whose directory is `size` bytes long and starts at `offset`. */
function endRecord(count: number, size: number, offset: number): Uint8Array {
  const end = new Uint8Array(22);
  const view = new DataView(end.buffer);
  view.setUint32(0, 0x06054b50, true);
  view.setUint16(8, count, true);
  view.setUint16(10, count, true);
  view.setUint32(12, size, true);
  view.setUint32(16, offset, true);
  return end;
}

/**
 * A new ZIP of the files that were checked, stored without packing (and without checksums,
 * which the reader that follows does not ask for). The reader that follows
 * is given this one, not the original, so that it cannot see a file or a directory that the check
 * did not (a ZIP can be read in more than one way).
 */
export function storeZip(parts: ReadonlyMap<string, Uint8Array>): Uint8Array {
  const encoder = new TextEncoder();
  const body: Uint8Array[] = [];
  const directory: Uint8Array[] = [];
  let offset = 0;
  for (const [name, data] of parts) {
    const nameBytes = encoder.encode(name);
    const local = header(nameBytes, data, null);
    directory.push(header(nameBytes, data, offset));
    body.push(local, data);
    offset += local.length + data.length;
  }
  const size = directory.reduce((sum, entry) => sum + entry.length, 0);
  return concat([...body, ...directory, endRecord(parts.size, size, offset)]);
}

function concat(chunks: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}
