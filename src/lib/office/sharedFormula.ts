const MAX_COLUMN = 16384;
const MAX_ROW = 1_048_576;

/** A cell reference such as `A1`, `$B$2`; the groups are the column marker, column, row marker and row. */
const CELL = /(\$?)([A-Za-z]{1,3})(\$?)(\d{1,7})/y;
/** A range of whole columns (`A:C`) or of whole rows (`2:5`). */
const COLUMNS = /(\$?)([A-Za-z]{1,3}):(\$?)([A-Za-z]{1,3})(?![\w(])/y;
const ROWS = /(\$?)(\d{1,7}):(\$?)(\d{1,7})(?![\w(])/y;

function columnNumber(letters: string): number {
  let column = 0;
  for (const char of letters.toUpperCase()) column = column * 26 + (char.codePointAt(0) ?? 64) - 64;
  return column;
}

function columnLetters(column: number): string {
  let letters = '';
  for (let n = column; n > 0; n = Math.floor((n - 1) / 26)) {
    letters = String.fromCodePoint(65 + ((n - 1) % 26)) + letters;
  }
  return letters;
}

/** Skips a quoted text or a quoted sheet name or a structured reference, which hold no references to move. */
function quotedEnd(text: string, at: number): number {
  const open = text[at];
  const close = open === '[' ? ']' : open;
  let i = at + 1;
  while (i < text.length) {
    if (text[i] === close) {
      if (open === '[' || text[i + 1] !== close) return i + 1;
      i++;
    }
    i++;
  }
  return text.length;
}

function match(pattern: RegExp, text: string, at: number): RegExpExecArray | null {
  pattern.lastIndex = at;
  return pattern.exec(text);
}

/** True when the character before a reference makes it the tail of a name, as in `LOG10` or `x.A1`. */
function insideName(text: string, at: number): boolean {
  return at > 0 && /[\w.]/.test(text[at - 1] ?? '');
}

/** One part of a reference, moved when it is relative; null when the move leaves the sheet. */
function shift(fixed: string, value: number, by: number, max: number): number | null {
  const moved = fixed === '$' ? value : value + by;
  return moved >= 1 && moved <= max ? moved : null;
}

type Moved = { readonly text: string; readonly length: number } | null | undefined;

function moveCell(m: RegExpExecArray, rows: number, columns: number): Moved {
  const [whole, columnFixed = '', letters = '', rowFixed = '', digits = ''] = m;
  const column = columnNumber(letters);
  const row = Number.parseInt(digits, 10);
  // a name such as TAX2024X, or a column or row that does not exist, is not a reference
  if (column > MAX_COLUMN || row < 1 || row > MAX_ROW) return undefined;
  const nextColumn = shift(columnFixed, column, columns, MAX_COLUMN);
  const nextRow = shift(rowFixed, row, rows, MAX_ROW);
  if (nextColumn === null || nextRow === null) return null;
  return {
    text: `${columnFixed}${columnLetters(nextColumn)}${rowFixed}${nextRow}`,
    length: whole.length,
  };
}

function moveColumns(m: RegExpExecArray, columns: number): Moved {
  const [whole, firstFixed = '', first = '', secondFixed = '', second = ''] = m;
  const a = shift(firstFixed, columnNumber(first), columns, MAX_COLUMN);
  const b = shift(secondFixed, columnNumber(second), columns, MAX_COLUMN);
  if (a === null || b === null) return null;
  return {
    text: `${firstFixed}${columnLetters(a)}:${secondFixed}${columnLetters(b)}`,
    length: whole.length,
  };
}

function moveRows(m: RegExpExecArray, rows: number): Moved {
  const [whole, firstFixed = '', first = '', secondFixed = '', second = ''] = m;
  const a = shift(firstFixed, Number.parseInt(first, 10), rows, MAX_ROW);
  const b = shift(secondFixed, Number.parseInt(second, 10), rows, MAX_ROW);
  if (a === null || b === null) return null;
  return { text: `${firstFixed}${a}:${secondFixed}${b}`, length: whole.length };
}

/** The reference that starts at `at`, moved; undefined when none starts there, null when it cannot be moved. */
function moveAt(text: string, at: number, rows: number, columns: number): Moved {
  if (insideName(text, at)) return undefined;
  const whole = match(COLUMNS, text, at);
  if (whole) return moveColumns(whole, columns);
  const tall = match(ROWS, text, at);
  if (tall && !/\d/.test(text[at - 1] ?? '')) return moveRows(tall, rows);
  const cell = match(CELL, text, at);
  if (!cell || /[\w(]/.test(text[at + cell[0].length] ?? '')) return undefined;
  return moveCell(cell, rows, columns);
}

/**
 * A formula as it is in another cell: `rows` rows and `columns` columns away from where it was
 * written. Relative references move, absolute ones (`$A$1`, or `$A1` and `A$1` in the part that is
 * marked) stay, and text, sheet names and table references are left alone. Null when a moved
 * reference would leave the sheet, which Excel shows as `#REF!`.
 */
export function moveFormula(formula: string, rows: number, columns: number): string | null {
  let out = '';
  let i = 0;
  while (i < formula.length) {
    const char = formula[i] ?? '';
    if (char === '"' || char === "'" || char === '[') {
      const end = quotedEnd(formula, i);
      out += formula.slice(i, end);
      i = end;
      continue;
    }
    const moved = /[$A-Za-z0-9]/.test(char) ? moveAt(formula, i, rows, columns) : undefined;
    if (moved === null) return null;
    if (moved) {
      out += moved.text;
      i += moved.length;
    } else {
      // copy the whole word, so that the tail of a name is not read as a reference
      const word = /^[\w.$]+/.exec(formula.slice(i))?.[0] ?? char;
      out += word;
      i += word.length;
    }
  }
  return out;
}
