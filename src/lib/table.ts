/** A table read from delimited text, cut to what the page shows. */
export interface TableData {
  /** The rows kept, each cut to at most `MAX_COLUMNS` cells. */
  readonly rows: readonly (readonly string[])[];
  /** Rows in the file, including the ones that are not kept. */
  readonly totalRows: number;
  /** Cells in the widest row of the file. */
  readonly totalColumns: number;
  readonly delimiter: string;
}

export const MAX_ROWS = 1000;
export const MAX_COLUMNS = 100;

const DELIMITERS = [',', ';', '\t'];
/** How many rows decide the separator. */
const SAMPLE_ROWS = 20;
const QUOTE = '"';

type FieldEnd = 'delimiter' | 'row';

/** The text read one field and one row at a time. */
class Records {
  private at = 0;

  constructor(
    private readonly text: string,
    private readonly delimiter: string
  ) {}

  get done(): boolean {
    return this.at >= this.text.length;
  }

  /** The next row, or null when a quoted field never ends. */
  next(): string[] | null {
    const row: string[] = [];
    for (;;) {
      const field = this.field();
      if (!field) return null;
      row.push(field.value);
      if (field.end === 'row') return row;
    }
  }

  private field(): { value: string; end: FieldEnd } | null {
    const value = this.text[this.at] === QUOTE ? this.quoted() : this.plain();
    return value === null ? null : { value, end: this.finish() };
  }

  /** What comes after a field: the separator, a line break or the end of the text. */
  private finish(): FieldEnd {
    const char = this.text[this.at];
    if (char === this.delimiter) {
      this.at += 1;
      return 'delimiter';
    }
    if (char === '\r' && this.text[this.at + 1] === '\n') this.at += 1;
    if (char !== undefined) this.at += 1;
    return 'row';
  }

  private plain(): string {
    const start = this.at;
    while (this.at < this.text.length && !this.isBreak(this.text[this.at])) this.at += 1;
    return this.text.slice(start, this.at);
  }

  private isBreak(char: string): boolean {
    return char === this.delimiter || char === '\n' || char === '\r';
  }

  /** A field in quotes: a doubled quote is one quote, and a line break stays in the text. */
  private quoted(): string | null {
    let value = '';
    let from = this.at + 1;
    for (;;) {
      const close = this.text.indexOf(QUOTE, from);
      if (close === -1) return null;
      value += this.text.slice(from, close);
      if (this.text[close + 1] !== QUOTE) {
        this.at = close + 1;
        // anything between the closing quote and the separator is kept as it is
        return value + this.plain();
      }
      value += QUOTE;
      from = close + 2;
    }
  }
}

/** The widths of the first rows, or null when a quote never ends. */
function sampleWidths(text: string, delimiter: string): number[] | null {
  const records = new Records(text, delimiter);
  const widths: number[] = [];
  while (!records.done && widths.length < SAMPLE_ROWS) {
    const row = records.next();
    if (!row) return null;
    if (row.length > 1 || row[0] !== '') widths.push(row.length);
  }
  return widths;
}

/** How well a separator explains the first rows: the share of rows with the most common width, then that width. */
function score(widths: readonly number[]): number {
  const counts = new Map<number, number>();
  for (const width of widths) counts.set(width, (counts.get(width) ?? 0) + 1);
  let best = 0;
  for (const [width, count] of counts) {
    if (width > 1) best = Math.max(best, (count / widths.length) * 1000 + width);
  }
  return best;
}

/** The separator that splits the first rows into the same number of cells, `preferred` when none does. */
export function detectDelimiter(text: string, preferred: string): string {
  const order = [preferred, ...DELIMITERS.filter((d) => d !== preferred)];
  let chosen = preferred;
  let top = 0;
  for (const delimiter of order) {
    const widths = sampleWidths(text, delimiter);
    const value = widths ? score(widths) : 0;
    if (value > top) {
      top = value;
      chosen = delimiter;
    }
  }
  return chosen;
}

interface Collected {
  readonly rows: string[][];
  readonly totalRows: number;
  readonly totalColumns: number;
}

/** Every row of the text, keeping the first ones; null when a quote never ends. */
function collect(records: Records): Collected | null {
  const rows: string[][] = [];
  let totalRows = 0;
  let totalColumns = 0;
  while (!records.done) {
    const row = records.next();
    if (!row) return null;
    if (row.length === 1 && row[0] === '') continue;
    totalRows += 1;
    totalColumns = Math.max(totalColumns, row.length);
    if (rows.length < MAX_ROWS) rows.push(row.slice(0, MAX_COLUMNS));
  }
  return { rows, totalRows, totalColumns };
}

/**
 * Reads CSV, semicolon or tab separated text (quoted fields, doubled quotes, line breaks in quotes,
 * CRLF, a byte order mark). Only the first `MAX_ROWS` rows and `MAX_COLUMNS` columns are kept, the
 * rest is counted. Returns null when the text is not a table: it is empty, or a quote never ends.
 */
export function parseTable(input: string, preferred = ','): TableData | null {
  const text = input.startsWith('\uFEFF') ? input.slice(1) : input;
  const delimiter = detectDelimiter(text, preferred);
  const found = collect(new Records(text, delimiter));
  return found && found.totalRows > 0 ? { ...found, delimiter } : null;
}

/** A cell cut to `max` characters (not in the middle of a surrogate pair), with an ellipsis when it was cut. */
export function shorten(cell: string, max: number): string {
  if (cell.length <= max) return cell;
  let end = max;
  const last = cell.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end -= 1;
  return `${cell.slice(0, end)}…`;
}
