export type DateKind = 'date' | 'time' | 'datetime';

/** The number formats Excel has built in that show a date or a time, by number. */
const BUILTIN = new Map<number, DateKind>([
  ...[
    14, 15, 16, 17, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 50, 51, 52, 53, 54, 55, 56, 57, 58,
  ].map((id): [number, DateKind] => [id, 'date']),
  ...[18, 19, 20, 21, 45, 46, 47].map((id): [number, DateKind] => [id, 'time']),
  [22, 'datetime'],
]);

export const builtinDateKind = (id: number): DateKind | null => BUILTIN.get(id) ?? null;

/** The first section of a format code, without quoted text, escaped characters, colours and padding. */
function bareFormat(code: string): string {
  const first = code.replaceAll(/"[^"]*"/g, '').split(';')[0];
  return first
    .replaceAll(/\\./g, '')
    .replaceAll(/\[(?:h+|m+|s+)\]/gi, (elapsed) => elapsed.slice(1, 2))
    .replaceAll(/\[[^\]]*\]/g, '')
    .replaceAll(/[_*].?/g, '');
}

/** What a custom number format code shows, or null when it shows a plain number. */
export function dateKindOfFormat(code: string): DateKind | null {
  const bare = bareFormat(code).toLowerCase();
  const time = /[hs]/.test(bare);
  const date = /[yd]/.test(bare) || (bare.includes('m') && !time);
  if (date && time) return 'datetime';
  if (date) return 'date';
  return time ? 'time' : null;
}

const DAY_MS = 86_400_000;
const LAST_DAY = 2_958_465;
const two = (n: number) => String(n).padStart(2, '0');

/** The calendar day `days` after the start of a date system, as `YYYY-MM-DD`. */
function dayText(days: number, is1904: boolean): string {
  // 1900 counts a 29 February that did not exist: day 60. Days before it are one off.
  if (!is1904 && days === 0) return '1900-01-00';
  if (!is1904 && days === 60) return '1900-02-29';
  const start = is1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, days < 60 ? 31 : 30);
  const date = new Date(start + days * DAY_MS);
  return `${String(date.getUTCFullYear()).padStart(4, '0')}-${two(date.getUTCMonth() + 1)}-${two(date.getUTCDate())}`;
}

function timeText(seconds: number): string {
  return `${two(Math.floor(seconds / 3600))}:${two(Math.floor((seconds % 3600) / 60))}:${two(seconds % 60)}`;
}

/**
 * A date serial as text: `YYYY-MM-DD`, `HH:MM:SS`, or both. The serial counts days from 1900 (with
 * Excel's invented 29 February 1900) or, when `is1904` is set, from 1 January 1904. Returns null
 * for a number that is not a date.
 */
export function formatSerial(serial: number, kind: DateKind, is1904: boolean): string | null {
  if (!Number.isFinite(serial) || serial < 0 || serial > LAST_DAY + 1) return null;
  const total = Math.round(serial * 86_400);
  const days = Math.floor(total / 86_400);
  if (days > LAST_DAY) return null;
  const clock = timeText(total - days * 86_400);
  if (kind === 'time') return clock;
  const day = dayText(days, is1904);
  return kind === 'date' ? day : `${day} ${clock}`;
}
