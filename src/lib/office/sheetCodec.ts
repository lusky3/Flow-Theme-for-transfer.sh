import { MAX_SHEET_ROWS, failureCode, type OfficeFailure } from './office';
import { openPackage } from './package';
import { readWorkbook, type Workbook } from './sheet';

export type SheetReply =
  ({ readonly ok: true } & Workbook) | { readonly ok: false; readonly code: OfficeFailure };

/** What the sheet reader opens in a workbook's `xl/` folder: not pictures, charts, drawings or other things it cannot show. */
const NOT_NEEDED =
  /^xl\/(?:drawings|charts|chartsheets|media|embeddings|printerSettings|diagrams|theme|ctrlProps|activeX|externalLinks|pivotTables|pivotCache|slicers|slicerCaches|tables|comments|threadedComments|persons|customXml)\/|^xl\/worksheets\/_rels\//;

/** The parts of a workbook that are read: its XML. Pictures, charts and printer settings are not unpacked. */
const isSheetPart = (name: string): boolean =>
  name.startsWith('xl/') && /\.(?:xml|rels)$/.test(name) && !NOT_NEEDED.test(name);

const SHEET_FILE = /^xl\/worksheets\/[^/]+\.xml$/;
const ROW_OPEN = /<(?:\w+:)?row[\s>/]/g;
/** Enough to hold the start of a row element that a piece ends in the middle of. */
const OVERLAP = 32;

/**
 * For a sheet: says there is enough once the start of the row after the last one that is shown has
 * been seen, so that a sheet of a million rows is not all unpacked to show a thousand.
 */
function rowStopper(): (piece: Uint8Array) => boolean {
  const decoder = new TextDecoder('latin1');
  let seen = 0;
  let tail = '';
  return (piece) => {
    const text = tail + decoder.decode(piece);
    for (const match of text.matchAll(ROW_OPEN)) {
      if (match.index + match[0].length > tail.length) seen++;
    }
    tail = text.slice(-OVERLAP);
    // the one after the next is waited for, so that the start of the next is whole
    return seen > MAX_SHEET_ROWS + 1;
  };
}

/** Reads the sheets of an `.xlsx` file. Never throws: a failure is a reply that says what to tell the visitor. */
export async function readSheetFile(bytes: Uint8Array): Promise<SheetReply> {
  try {
    const cut = new Set<string>();
    const parts = await openPackage(bytes, 'sheet', isSheetPart, {
      stopper: (name) => (SHEET_FILE.test(name) ? rowStopper() : null),
      cut,
    });
    const workbook = readWorkbook(parts, cut);
    return { ok: true, ...workbook };
  } catch (error) {
    return { ok: false, code: failureCode(error) };
  }
}
