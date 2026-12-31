import { builtinFormat, formatNumber, formatOfCode, type CellFormat } from './numberFormat';
import { MAX_SHEETS, MAX_SHEET_COLUMNS, MAX_SHEET_ROWS } from './office';
import { moveFormula } from './sharedFormula';
import { decodeEntities, decodeEscapes, tokens, xmlText, type XmlToken } from './xml';

export interface SheetData {
  readonly name: string;
  /** At most `MAX_SHEET_ROWS` rows of at most `MAX_SHEET_COLUMNS` cells; the first row is the header. */
  readonly rows: readonly (readonly string[])[];
  /** Rows and columns the sheet has, including those that are not kept. */
  readonly totalRows: number;
  /** True when `totalRows` is only a lower bound: the rest of a large sheet was not read and it does not say its size. */
  readonly rowsAtLeast: boolean;
  readonly totalColumns: number;
}

export interface Workbook {
  readonly sheets: readonly SheetData[];
  /** Sheets after the first `MAX_SHEETS`, which are not read. */
  readonly skippedSheets: number;
  /** Sheets the workbook hides (`hidden` or `veryHidden`), which are left out. */
  readonly hiddenSheets: number;
}

type Parts = ReadonlyMap<string, Uint8Array>;

/** What is needed from the rest of the workbook to read a cell. */
interface Context {
  readonly strings: readonly string[];
  /** For each cell format (by index): the date, time or percentage it shows, or null for a plain number. */
  readonly formats: readonly (CellFormat | null)[];
  readonly is1904: boolean;
}

/** Letters of a cell reference as a column number, from 0: `A` is 0, `AA` is 26. */
export function columnOf(ref: string): number {
  let column = 0;
  for (const char of ref) {
    const code = char.toUpperCase().codePointAt(0) ?? 0;
    if (code < 65 || code > 90) break;
    column = column * 26 + (code - 64);
  }
  return column - 1;
}

const rowOf = (ref: string): number => Number.parseInt(ref.replace(/^[A-Za-z]+/, ''), 10);

function partText(parts: Parts, name: string): string | null {
  const data = parts.get(name);
  return data ? xmlText(data) : null;
}

const ITEM = /<(?:\w+:)?si(?:\s[^>/]*)?>([\s\S]*?)<\/(?:\w+:)?si>|<(?:\w+:)?si\s*\/>/g;
const PHONETIC = /<(?:\w+:)?rPh\b[\s\S]*?<\/(?:\w+:)?rPh>/g;
const TEXT = /<(?:\w+:)?t(?:\s[^>/]*)?>([\s\S]*?)<\/(?:\w+:)?t>/g;

/** The text of one string item: its `<t>` elements, leaving out the phonetic guides. */
function itemText(item: string): string {
  let text = '';
  for (const part of item.replaceAll(PHONETIC, '').matchAll(TEXT)) text += decodeEntities(part[1]);
  return decodeEscapes(text);
}

function readStrings(parts: Parts, path: string): string[] {
  const xml = partText(parts, path);
  return xml ? Array.from(xml.matchAll(ITEM), (item) => itemText(item[1] ?? '')) : [];
}

/** The custom number formats of the styles part, by number, as what each shows. */
function readNumberFormats(xml: string): Map<number, CellFormat | null> {
  const formats = new Map<number, CellFormat | null>();
  for (const token of tokens(xml)) {
    if (token.type === 'open' && token.name === 'numFmt') {
      const code = token.attrs.get('formatCode') ?? '';
      formats.set(Number(token.attrs.get('numFmtId')), formatOfCode(code));
    }
  }
  return formats;
}

/** The number format of each cell format, in the order of the `cellXfs` list. */
function readFormatIds(xml: string): number[] {
  const ids: number[] = [];
  let inList = false;
  for (const token of tokens(xml)) {
    if (token.type === 'text') continue;
    if (token.name === 'cellXfs') inList = token.type === 'open';
    else if (inList && token.type === 'open' && token.name === 'xf') {
      ids.push(Number(token.attrs.get('numFmtId')));
    }
  }
  return ids;
}

/** What each cell format shows, in the order of the `cellXfs` list. */
function readCellFormats(parts: Parts): (CellFormat | null)[] {
  const xml = partText(parts, 'xl/styles.xml');
  if (!xml) return [];
  const custom = readNumberFormats(xml);
  return readFormatIds(xml).map((id) => custom.get(id) ?? builtinFormat(id));
}

interface SheetRef {
  readonly name: string;
  readonly relationship: string;
  /** True for a sheet that Excel does not show as a tab (`hidden`, `veryHidden`). */
  readonly hidden: boolean;
}

/** The names of the sheets, in order, and whether dates count from 1904. */
function readWorkbookXml(xml: string): { refs: SheetRef[]; is1904: boolean } {
  const refs: SheetRef[] = [];
  let is1904 = false;
  for (const token of tokens(xml)) {
    if (token.type !== 'open') continue;
    if (token.name === 'workbookPr')
      is1904 = ['1', 'true'].includes(token.attrs.get('date1904') ?? '');
    if (token.name === 'sheet') refs.push(sheetRef(token.attrs));
  }
  return { refs, is1904 };
}

function sheetRef(attrs: ReadonlyMap<string, string>): SheetRef {
  return {
    name: attrs.get('name') ?? '',
    relationship: attrs.get('id') ?? '',
    hidden: ['hidden', 'veryHidden'].includes(attrs.get('state') ?? ''),
  };
}

/** The path of a part inside the package, from the `Target` of a relationship in `xl/`. */
export function resolveTarget(target: string): string {
  if (target.startsWith('/')) return target.slice(1);
  const path: string[] = ['xl'];
  for (const segment of target.split('/')) {
    if (segment === '..') path.pop();
    else if (segment !== '.') path.push(segment);
  }
  return path.join('/');
}

interface Relationships {
  readonly sheets: ReadonlyMap<string, string>;
  readonly strings: string;
}

/** The path of the part a relationship points at inside the package, or null for a remote or empty target. */
function localTarget(attrs: ReadonlyMap<string, string>): string | null {
  const target = attrs.get('Target') ?? '';
  return attrs.get('TargetMode') === 'External' || !target ? null : resolveTarget(target);
}

/** The part a relationship points at, with the kind of part it is: a sheet or the shared strings. */
function relationshipOf(attrs: ReadonlyMap<string, string>) {
  const path = localTarget(attrs);
  const type = attrs.get('Type') ?? '';
  if (path && type.endsWith('/worksheet'))
    return { kind: 'sheet', id: attrs.get('Id') ?? '', path };
  return path && type.endsWith('/sharedStrings') ? { kind: 'strings', id: '', path } : null;
}

/** Where the sheets and the shared strings are, from the relationships of the workbook. Remote targets are ignored. */
function readRelationships(xml: string | null): Relationships {
  const sheets = new Map<string, string>();
  let strings = 'xl/sharedStrings.xml';
  for (const token of xml ? tokens(xml) : []) {
    const found =
      token.type === 'open' && token.name === 'Relationship' ? relationshipOf(token.attrs) : null;
    if (found?.kind === 'sheet') sheets.set(found.id, found.path);
    else if (found) strings = found.path;
  }
  return { sheets, strings };
}

const NUMBER = /^-?\d+(?:\.\d+)?(?:[eE][-+]?\d+)?$/;

/** A number as Excel's General format shows it: at most 15 significant digits. */
function plainNumber(text: string): string {
  const value = text.trim();
  return NUMBER.test(value) ? String(Number(Number(value).toPrecision(15))) : value;
}

interface Cell {
  /** The text of a formula, which is shown when the file stores no result for it. */
  formula: string;
  /** The `si` of a shared formula (`<f t="shared" si="0">`), which the cells that share it name. */
  shared: string | null;
  type: string;
  style: number;
  value: string;
  inline: string;
}

/** Cell types whose text is the stored value as it is. */
const STORED_TEXT = new Set(['str', 'e', 'd']);

/** The text of a number: a date, time or percentage when its format is one, or the number as Excel shows it. */
function numberText(cell: Cell, context: Context): string {
  const format = context.formats.at(cell.style) ?? null;
  const isNumber = NUMBER.test(cell.value.trim());
  const shown =
    format && isNumber ? formatNumber(Number(cell.value), format, context.is1904) : null;
  return shown ?? plainNumber(cell.value);
}

/** The text a finished cell shows. A formula with no stored result shows the formula. */
function cellText(cell: Cell, context: Context, formula: string): string {
  const shown = storedText(cell, context);
  // a formula that Excel saved with the text "" has the type `str`: that empty result is a real one
  const noResult = shown === '' && cell.type !== 'str' && formula.trim() !== '';
  return noResult ? formula : shown;
}

function storedText(cell: Cell, context: Context): string {
  if (cell.type === 's') return context.strings.at(Number.parseInt(cell.value, 10)) ?? '';
  if (cell.type === 'inlineStr') return decodeEscapes(cell.inline);
  if (cell.type === 'b') return cell.value.trim() === '1' ? 'TRUE' : 'FALSE';
  return STORED_TEXT.has(cell.type) ? decodeEscapes(cell.value) : numberText(cell, context);
}

/** Reads the cells of one sheet as far as the limits allow, and counts the rest. */
class SheetReader {
  readonly rows: string[][] = [];
  totalColumns = 0;
  lastRow = 0;
  /** The last row of the range the sheet says it uses, or 0. */
  dimensionRows = 0;
  /** Rows of the sheet that were kept, once it is read. */
  rowsKept = 0;
  private row: string[] = [];
  private column = -1;
  private cell: Cell | null = null;
  private field: 'v' | 't' | 'f' | null = null;
  /** The text and place of the cell that wrote each shared formula, by `si`. */
  private readonly masters = new Map<string, { text: string; row: number; column: number }>();
  private inInline = false;
  full = false;

  constructor(private readonly context: Context) {}

  feed(token: XmlToken): void {
    if (token.type === 'open') this.open(token);
    else if (token.type === 'close') this.close(token.name);
    else this.text(token.text);
  }

  private text(text: string): void {
    if (!this.cell) return;
    if (this.field === 'v') this.cell.value += text;
    else if (this.field === 't') this.cell.inline += text;
    else if (this.field === 'f') this.cell.formula += text;
  }

  private open(token: Extract<XmlToken, { type: 'open' }>): void {
    const { name, attrs } = token;
    switch (name) {
      case 'row':
        return this.startRow(attrs.get('r'));
      case 'c':
        return this.startCell(attrs);
      case 'dimension':
        return this.dimension(attrs.get('ref') ?? '');
      case 'is':
        this.inInline = true;
        return;
      default:
        this.startField(name, attrs);
    }
  }

  /** `v` holds the value of a cell, `f` its formula, and `t` inside `is` the text of an inline string. */
  private startField(name: string, attrs: ReadonlyMap<string, string>): void {
    if (name === 'v' && this.cell) this.field = 'v';
    else if (name === 'f' && this.cell) {
      this.field = 'f';
      if (attrs.get('t') === 'shared') this.cell.shared = attrs.get('si') ?? null;
    } else if (name === 't' && this.inInline) this.field = 't';
  }

  private dimension(ref: string): void {
    const end = ref.split(':').pop() ?? '';
    this.totalColumns = Math.max(this.totalColumns, columnOf(end) + 1);
    const rows = rowOf(end);
    this.dimensionRows = Number.isFinite(rows) && rows > 0 ? rows : 0;
  }

  private startRow(ref: string | undefined): void {
    const number = ref ? Number.parseInt(ref, 10) : this.lastRow + 1;
    this.lastRow = Number.isFinite(number) && number > this.lastRow ? number : this.lastRow + 1;
    this.full = this.lastRow > MAX_SHEET_ROWS;
    this.row = [];
    this.column = -1;
  }

  private startCell(attrs: ReadonlyMap<string, string>): void {
    const ref = attrs.get('r');
    this.column = ref ? columnOf(ref) : this.column + 1;
    this.cell = {
      type: attrs.get('t') ?? 'n',
      style: Number.parseInt(attrs.get('s') ?? '0', 10) || 0,
      value: '',
      inline: '',
      formula: '',
      shared: null,
    };
  }

  private close(name: string): void {
    if (name === 'v' || name === 't' || name === 'f') this.field = null;
    else if (name === 'is') this.inInline = false;
    else if (name === 'c') this.endCell();
    else if (name === 'row') this.endRow();
  }

  private endCell(): void {
    const cell = this.cell;
    this.cell = null;
    if (!cell || this.column < 0) return;
    this.totalColumns = Math.max(this.totalColumns, this.column + 1);
    if (this.column >= MAX_SHEET_COLUMNS) return;
    const text = cellText(cell, this.context, this.formulaOf(cell));
    if (text === '') return;
    while (this.row.length <= this.column) this.row.push('');
    this.row.splice(this.column, 1, text);
  }

  /**
   * The formula to show for a cell: its own, or for a cell that shares a formula the one of the cell
   * that wrote it, moved to this cell. A formula that cannot be moved correctly shows as `(formula)`.
   */
  private formulaOf(cell: Cell): string {
    const own = decodeEscapes(cell.formula.trim());
    if (cell.shared === null) return own === '' ? '' : `=${own}`;
    const here = { row: this.lastRow, column: this.column };
    if (own !== '') {
      this.masters.set(cell.shared, { text: own, ...here });
      return `=${own}`;
    }
    const master = this.masters.get(cell.shared);
    const moved =
      master && moveFormula(master.text, here.row - master.row, here.column - master.column);
    return moved ? `=${moved}` : '(formula)';
  }

  private endRow(): void {
    while (this.rows.length < this.lastRow - 1) this.rows.push([]);
    this.rows.push(this.row);
  }
}

/** The number of `<row>` elements in the sheet. */
function countRows(xml: string): number {
  return xml.match(/<(?:\w+:)?row[\s>/]/g)?.length ?? 0;
}

/** A merged range as `[firstColumn, firstRow, lastColumn, lastRow]`, from 0. */
function rangeOf(ref: string): number[] {
  const [from = '', to = from] = ref.split(':');
  return [columnOf(from), rowOf(from) - 1, columnOf(to), rowOf(to) - 1];
}

/** The merged ranges after the cell data. */
function mergedRanges(xml: string): number[][] {
  const start = xml.indexOf('mergeCells');
  const ranges: number[][] = [];
  if (start === -1) return ranges;
  for (const token of tokens(xml, xml.lastIndexOf('<', start))) {
    if (token.type === 'close' && token.name === 'mergeCells') break;
    if (token.type === 'open' && token.name === 'mergeCell') {
      ranges.push(rangeOf(token.attrs.get('ref') ?? ''));
    }
  }
  return ranges;
}

/** Empties the cells a merged range covers except its first, as the sheet shows them. */
function clearMerged(rows: readonly string[][], ranges: readonly number[][]): void {
  for (const [column, row, lastColumn, lastRow] of ranges) {
    for (let r = Math.max(0, row); r <= Math.min(lastRow, rows.length - 1); r++) {
      const cells = rows.at(r) ?? [];
      for (let c = Math.max(0, column); c <= Math.min(lastColumn, cells.length - 1); c++) {
        if (r !== row || c !== column) cells.splice(c, 1, '');
      }
    }
  }
}

/**
 * Reads the cells until the reader has enough. A sheet that was cut short on purpose always has the
 * start of its 1,001st row before the cut (see `rowStopper`), where the reader stops, so it never
 * meets the cut itself.
 */
function feedCells(reader: SheetReader, xml: string): void {
  for (const token of tokens(xml)) {
    reader.feed(token);
    if (reader.full) break;
  }
}

/** How many rows a sheet has, and whether that is only a lower bound. */
function rowCount(reader: SheetReader, xml: string, cut: boolean) {
  if (!reader.full && !cut)
    return { rows: Math.max(reader.rowsKept, reader.lastRow), atLeast: false };
  if (!cut) return { rows: Math.max(countRows(xml), reader.lastRow), atLeast: false };
  const known = reader.dimensionRows >= reader.lastRow && reader.dimensionRows > MAX_SHEET_ROWS;
  const rows = known ? reader.dimensionRows : Math.max(reader.lastRow, MAX_SHEET_ROWS + 1);
  return { rows, atLeast: !known };
}

/**
 * One sheet: the first rows and columns, and how many there are in all. `cut` says the text is
 * only the start of the sheet, as far as the first rows needed; the row count then comes from the
 * range the sheet says it uses, and without one is only a lower bound.
 */
export function readSheet(xml: string, name: string, context: Context, cut = false): SheetData {
  const reader = new SheetReader(context);
  feedCells(reader, xml);
  const rows = reader.rows.slice(0, MAX_SHEET_ROWS);
  clearMerged(rows, mergedRanges(xml));
  while (rows.at(-1)?.every((cell) => cell === '')) rows.pop();
  reader.rowsKept = rows.length;
  const count = rowCount(reader, xml, cut);
  return {
    name,
    rows,
    totalRows: count.rows,
    rowsAtLeast: count.atLeast,
    totalColumns: reader.totalColumns,
  };
}

/** The sheets of an `.xlsx` file, read from its unpacked parts. `cut` names the parts that were read only in part. */
export function readWorkbook(parts: Parts, cut: ReadonlySet<string> = new Set()): Workbook {
  const workbook = partText(parts, 'xl/workbook.xml') ?? '';
  const { refs, is1904 } = readWorkbookXml(workbook);
  const relationships = readRelationships(partText(parts, 'xl/_rels/workbook.xml.rels'));
  const context: Context = {
    strings: readStrings(parts, relationships.strings),
    formats: readCellFormats(parts),
    is1904,
  };
  const sheets: SheetData[] = [];
  const shown = refs.filter((ref) => !ref.hidden);
  for (const ref of shown.slice(0, MAX_SHEETS)) {
    const path = relationships.sheets.get(ref.relationship) ?? '';
    const xml = partText(parts, path);
    if (xml !== null) sheets.push(readSheet(xml, ref.name, context, cut.has(path)));
  }
  return {
    sheets,
    skippedSheets: Math.max(0, shown.length - MAX_SHEETS),
    hiddenSheets: refs.length - shown.length,
  };
}
