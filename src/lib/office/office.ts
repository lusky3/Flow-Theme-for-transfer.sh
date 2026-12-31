/** The most data a file may unpack to, counted while it is unpacked. */
export const MAX_UNPACKED_BYTES = 50 * 1024 * 1024;
/** The worker is stopped after this long. */
export const OFFICE_TIMEOUT_MS = 20_000;
/** Most files in a package. */
export const MAX_PARTS = 5000;
/** About how many characters of a Word document are put on the page. */
export const MAX_DOC_CHARS = 300_000;
/** Most elements of a Word document that are put on the page, whatever the text. */
export const MAX_DOC_ELEMENTS = 20_000;
/**
 * Most XML elements of a Word document that are read. Reading takes time for each, and a small file can
 * hold millions, so the rest of a larger one is left out before anything reads it.
 */
export const MAX_DOC_XML_ELEMENTS = 200_000;
/** Most pictures of a Word document that are shown, and the most bytes of them together. */
export const MAX_DOC_IMAGES = 50;
export const MAX_IMAGE_BYTES = 6 * 1024 * 1024;
export const MAX_SHEET_ROWS = 1000;
export const MAX_SHEET_COLUMNS = 100;
/** Most sheets read from a workbook. */
export const MAX_SHEETS = 100;

export type OfficeFailure =
  | 'damaged'
  | 'password'
  | 'macros'
  | 'wrong-type'
  | 'doctype'
  | 'too-large'
  | 'timeout'
  | 'unsupported'
  | 'unavailable';

export class OfficeError extends Error {
  constructor(
    readonly code: OfficeFailure,
    message: string = code
  ) {
    super(message);
  }
}

export type OfficeFormat = 'word' | 'sheet';

const REASONS = new Map<OfficeFailure, string>([
  ['password', 'the file is protected with a password.'],
  ['macros', 'the file can hold macros, which are never opened here.'],
  ['doctype', 'the file has a document type declaration, which is refused.'],
  ['too-large', 'the file unpacks to more data than is shown here.'],
  ['timeout', 'showing this file took too long.'],
  ['unsupported', 'this browser cannot show this kind of file.'],
  ['unavailable', 'the file viewer could not be loaded.'],
]);

/** What to tell a visitor who cannot see the file, as the end of "Preview not available: ...". */
export function officeReason(code: OfficeFailure, format: OfficeFormat): string {
  const name = format === 'word' ? 'a Word (.docx)' : 'an Excel (.xlsx)';
  if (code === 'wrong-type') return `the file is not ${name} document.`;
  return REASONS.get(code) ?? `the file is damaged or is not ${name} document.`;
}

/** The first bytes of an old-style Office file, which is also how a password protected one starts. */
const CFB_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

/** True when the file is a compound file: a password protected Office file, or a `.doc` or `.xls`. */
export function isCompoundFile(bytes: Uint8Array): boolean {
  return CFB_MAGIC.every((byte, i) => bytes.at(i) === byte);
}

/** The reason a failure carries, or `damaged` for an error of any other kind. */
export const failureCode = (error: unknown): OfficeFailure =>
  error instanceof OfficeError ? error.code : 'damaged';
