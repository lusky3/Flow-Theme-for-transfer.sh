import { failureCode, type OfficeFailure } from './office';
import { openPackage } from './package';
import { readWorkbook, type Workbook } from './sheet';

export type SheetReply =
  ({ readonly ok: true } & Workbook) | { readonly ok: false; readonly code: OfficeFailure };

/** The parts of a workbook that are read: its XML. Pictures, charts and printer settings are not kept. */
const isSheetPart = (name: string): boolean =>
  name.startsWith('xl/') && /\.(?:xml|rels)$/.test(name);

/** Reads the sheets of an `.xlsx` file. Never throws: a failure is a reply that says what to tell the visitor. */
export async function readSheetFile(bytes: Uint8Array): Promise<SheetReply> {
  try {
    const parts = await openPackage(bytes, 'sheet', isSheetPart);
    const workbook = readWorkbook(parts);
    return { ok: true, ...workbook };
  } catch (error) {
    return { ok: false, code: failureCode(error) };
  }
}
