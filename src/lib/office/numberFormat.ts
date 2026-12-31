import { builtinDateKind, dateKindOfFormat, formatSerial, type DateKind } from './dates';

/** What a cell format shows a number as, when it is not a plain number: a date or time, or a percentage. */
export type CellFormat = DateKind | { readonly percent: number };

/** Built-in formats 9 (`0%`) and 10 (`0.00%`). */
const BUILTIN_PERCENT = new Map<number, number>([
  [9, 0],
  [10, 2],
]);

export function builtinFormat(id: number): CellFormat | null {
  const decimals = BUILTIN_PERCENT.get(id);
  return decimals === undefined ? builtinDateKind(id) : { percent: decimals };
}

/** The decimals of a percentage format: the digits after the point, before the `%`. Null when it is not a percentage. */
function percentDecimals(code: string): number | null {
  const first = code
    .replaceAll(/"[^"]*"/g, '')
    .replaceAll(/\\./g, '')
    .replaceAll(/\[[^\]]*\]/g, '')
    .split(';')[0];
  if (!first.includes('%')) return null;
  return /\.([0#?]*)/.exec(first)?.[1].length ?? 0;
}

/** What a custom number format code shows, or null when it shows a plain number. */
export function formatOfCode(code: string): CellFormat | null {
  const kind = dateKindOfFormat(code);
  if (kind) return kind;
  const decimals = percentDecimals(code);
  return decimals === null ? null : { percent: decimals };
}

/** A number as a percentage: 0.155 with one decimal is `15.5%`. Null for a number that is not finite. */
function percentText(value: number, decimals: number): string | null {
  if (!Number.isFinite(value)) return null;
  // 15 digits first, so that 0.155 * 100 does not become 15.500000000000002
  const percent = Number((value * 100).toPrecision(15));
  return `${percent.toFixed(Math.min(decimals, 20))}%`;
}

/** The text of a number in a format, or null when the format cannot show it (the number is then shown as it is). */
export function formatNumber(value: number, format: CellFormat, is1904: boolean): string | null {
  return typeof format === 'string'
    ? formatSerial(value, format, is1904)
    : percentText(value, format.percent);
}
