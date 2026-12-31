import { builtinDateKind, dateKindOfFormat, formatSerial, type DateKind } from './dates';
import { MAX_SHEETS, MAX_SHEET_COLUMNS, MAX_SHEET_ROWS } from './office';
import { decodeEscapes, tokens, xmlText, type XmlToken } from './xml';

export interface SheetData {
  readonly name: string;
  /** At most `MAX_SHEET_ROWS` rows of at most `MAX_SHEET_COLUMNS` cells; the first row is the header. */
  readonly rows: readonly (readonly string[])[];
  /** Rows and columns the sheet has, including those that are not kept. */
  readonly totalRows: number;
  readonly totalColumns: number;
}

export interface Workbook {
  readonly sheets: readonly SheetData[];
  /** Sheets after the first `MAX_SHEETS`, which are not read. */
  readonly skippedSheets: number;
}

type Parts = ReadonlyMap<string, Uint8Array>;

/** What is needed from the rest of the workbook to read a cell. */
interface Context {
  readonly strings: readonly string[];
  /** For each cell format (by index): the kind of date it shows, or null. */
  readonly dateKinds: readonly (DateKind | null)[];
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

/** Text of the `<t>` elements of a string item, leaving out the phonetic guides. */
function* texts(stream: Iterable<XmlToken>, itemName: string): Generator<string> {
  let item = '';
  let depth = 0;
  let phonetic = 0;
  let inText = false;
  for (const token of stream) {
    if (token.type === 'open') {
      if (token.name === itemName && depth++ === 0) item = '';
      else if (token.name === 'rPh') phonetic++;
      else if (token.name === 't' && depth > 0 && phonetic === 0) inText = true;
    } else if (token.type === 'close') {
      if (token.name === 't') inText = false;
      else if (token.name === 'rPh') phonetic--;
      else if (token.name === itemName && --depth === 0) yield decodeEscapes(item);
    } else if (inText) item += token.text;
  }
}

function readStrings(parts: Parts, path: string): string[] {
  const xml = partText(parts, path);
  return xml ? [...texts(tokens(xml), 'si')] : [];
}

/** The kind of date each cell format shows, in the order of the `cellXfs` list. */
function readDateKinds(parts: Parts): (DateKind | null)[] {
  const xml = partText(parts, 'xl/styles.xml');
  if (!xml) return [];
  const custom = new Map<number, DateKind | null>();
  const kinds: (DateKind | null)[] = [];
  let inXfs = false;
  for (const token of tokens(xml)) {
    if (token.type === 'open' && token.name === 'numFmt') {
      custom.set(
        Number(token.attrs.get('numFmtId')),
        dateKindOfFormat(token.attrs.get('formatCode') ?? '')
      );
    } else if (token.type === 'open' && token.name === 'cellXfs') inXfs = true;
    else if (token.type === 'close' && token.name === 'cellXfs') inXfs = false;
    else if (token.type === 'open' && token.name === 'xf' && inXfs) {
      const id = Number(token.attrs.get('numFmtId'));
      kinds.push(custom.get(id) ?? builtinDateKind(id));
    }
  }
  return kinds;
}

interface SheetRef {
  readonly name: string;
  readonly relationship: string;
}

/** The names of the sheets, in order, and whether dates count from 1904. */
function readWorkbookXml(xml: string): { refs: SheetRef[]; is1904: boolean } {
  const refs: SheetRef[] = [];
  let is1904 = false;
  for (const token of tokens(xml)) {
    if (token.type !== 'open') continue;
    if (token.name === 'workbookPr')
      is1904 = ['1', 'true'].includes(token.attrs.get('date1904') ?? '');
    if (token.name === 'sheet') {
      refs.push({ name: token.attrs.get('name') ?? '', relationship: token.attrs.get('id') ?? '' });
    }
  }
  return { refs, is1904 };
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

/** Where the sheets and the shared strings are, from the relationships of the workbook. Remote targets are ignored. */
function readRelationships(xml: string | null): Relationships {
  const sheets = new Map<string, string>();
  let strings = 'xl/sharedStrings.xml';
  for (const token of xml ? tokens(xml) : []) {
    if (token.type !== 'open' || token.name !== 'Relationship') continue;
    const target = token.attrs.get('Target') ?? '';
    const type = token.attrs.get('Type') ?? '';
    if (token.attrs.get('TargetMode') === 'External' || !target) continue;
    if (type.endsWith('/worksheet')) sheets.set(token.attrs.get('Id') ?? '', resolveTarget(target));
    else if (type.endsWith('/sharedStrings')) strings = resolveTarget(target);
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
  type: string;
  style: number;
  value: string;
  inline: string;
}

/** The text a finished cell shows. */
function cellText(cell: Cell, context: Context): string {
  switch (cell.type) {
    case 's':
      return context.strings[Number.parseInt(cell.value, 10)] ?? '';
    case 'inlineStr':
      return decodeEscapes(cell.inline);
    case 'b':
      return cell.value.trim() === '1' ? 'TRUE' : 'FALSE';
    case 'str':
    case 'e':
    case 'd':
      return decodeEscapes(cell.value);
    default: {
      const kind = context.dateKinds[cell.style] ?? null;
      const date =
        kind && NUMBER.test(cell.value.trim())
          ? formatSerial(Number(cell.value), kind, context.is1904)
          : null;
      return date ?? plainNumber(cell.value);
    }
  }
}

/** Reads the cells of one sheet as far as the limits allow, and counts the rest. */
class SheetReader {
  readonly rows: string[][] = [];
  totalColumns = 0;
  lastRow = 0;
  private row: string[] = [];
  private column = -1;
  private cell: Cell | null = null;
  private field: 'v' | 't' | null = null;
  private inInline = false;
  full = false;

  constructor(private readonly context: Context) {}

  feed(token: XmlToken): void {
    if (token.type === 'open') this.open(token);
    else if (token.type === 'close') this.close(token.name);
    else if (this.cell && this.field === 'v') this.cell.value += token.text;
    else if (this.cell && this.field === 't') this.cell.inline += token.text;
  }

  private open(token: Extract<XmlToken, { type: 'open' }>): void {
    const { name, attrs } = token;
    if (name === 'row') this.startRow(attrs.get('r'));
    else if (name === 'c') this.startCell(attrs);
    else if (name === 'v' && this.cell) this.field = 'v';
    else if (name === 'is') this.inInline = true;
    else if (name === 't' && this.inInline) this.field = 't';
    else if (name === 'dimension') this.dimension(attrs.get('ref') ?? '');
  }

  private dimension(ref: string): void {
    const end = ref.split(':').pop() ?? '';
    this.totalColumns = Math.max(this.totalColumns, columnOf(end) + 1);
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
    };
  }

  private close(name: string): void {
    if (name === 'v' || name === 't') this.field = null;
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
    const text = cellText(cell, this.context);
    if (text === '') return;
    while (this.row.length < this.column) this.row.push('');
    this.row[this.column] = text;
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

/** The merged ranges after the cell data, as `[firstColumn, firstRow, lastColumn, lastRow]` from 0. */
function mergedRanges(xml: string): number[][] {
  const start = xml.indexOf('mergeCells');
  const ranges: number[][] = [];
  if (start === -1) return ranges;
  for (const token of tokens(xml, xml.lastIndexOf('<', start))) {
    if (token.type === 'close' && token.name === 'mergeCells') break;
    if (token.type !== 'open' || token.name !== 'mergeCell') continue;
    const [from = '', to = from] = (token.attrs.get('ref') ?? '').split(':');
    ranges.push([columnOf(from), rowOf(from) - 1, columnOf(to), rowOf(to) - 1]);
  }
  return ranges;
}

/** Empties the cells a merged range covers except its first, as the sheet shows them. */
function clearMerged(rows: string[][], ranges: readonly number[][]): void {
  for (const [column, row, lastColumn, lastRow] of ranges) {
    for (let r = Math.max(0, row); r <= Math.min(lastRow, rows.length - 1); r++) {
      for (let c = Math.max(0, column); c <= Math.min(lastColumn, rows[r].length - 1); c++) {
        if (r !== row || c !== column) rows[r][c] = '';
      }
    }
  }
}

/** One sheet: the first rows and columns, and how many there are in all. */
export function readSheet(xml: string, name: string, context: Context): SheetData {
  const reader = new SheetReader(context);
  for (const token of tokens(xml)) {
    reader.feed(token);
    if (reader.full) break;
  }
  const rows = reader.rows.slice(0, MAX_SHEET_ROWS);
  clearMerged(rows, mergedRanges(xml));
  while (rows.length > 0 && rows[rows.length - 1].every((cell) => cell === '')) rows.pop();
  const totalRows = reader.full
    ? Math.max(countRows(xml), reader.lastRow)
    : Math.max(rows.length, reader.lastRow);
  return { name, rows, totalRows, totalColumns: reader.totalColumns };
}

/** The sheets of an `.xlsx` file, read from its unpacked parts. */
export function readWorkbook(parts: Parts): Workbook {
  const workbook = partText(parts, 'xl/workbook.xml') ?? '';
  const { refs, is1904 } = readWorkbookXml(workbook);
  const relationships = readRelationships(partText(parts, 'xl/_rels/workbook.xml.rels'));
  const context: Context = {
    strings: readStrings(parts, relationships.strings),
    dateKinds: readDateKinds(parts),
    is1904,
  };
  const sheets: SheetData[] = [];
  for (const ref of refs.slice(0, MAX_SHEETS)) {
    const xml = partText(parts, relationships.sheets.get(ref.relationship) ?? '');
    if (xml !== null) sheets.push(readSheet(xml, ref.name, context));
  }
  return { sheets, skippedSheets: Math.max(0, refs.length - MAX_SHEETS) };
}
