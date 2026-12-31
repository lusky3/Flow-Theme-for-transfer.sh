/** One name in an archive, as the archive declares it. Nothing here was checked against the data. */
export interface ArchiveEntry {
  readonly name: string;
  /** Uncompressed size as declared, or null when the archive does not say. */
  readonly size: number | null;
  /** `YYYY-MM-DD HH:mm`, as stored (ZIP keeps the local time of the machine that made it, TAR and gzip the visitor's local time), or null. */
  readonly date: string | null;
  readonly kind: 'file' | 'directory' | 'link' | 'other';
  readonly encrypted: boolean;
}

export type ArchiveFormat = 'zip' | 'tar' | 'gzip';

export interface ArchiveListing {
  readonly format: ArchiveFormat;
  /** The first entries, at most `maxEntries`. */
  readonly entries: readonly ArchiveEntry[];
  /** Entries in the archive that were counted (all of them unless `incomplete`). */
  readonly count: number;
  /** Sum of the declared sizes of the counted entries. */
  readonly totalSize: number;
  /** True when reading stopped early: a limit was reached or the data ends early. */
  readonly incomplete: boolean;
  /** Why the list is incomplete, for the page to say. */
  readonly note?: string;
}

/** What may be read, so that a hostile archive cannot use up the page. */
export interface ArchiveLimits {
  readonly maxEntries: number;
  /** ZIP: the largest central directory that is read. */
  readonly maxDirectoryBytes: number;
  /** TAR: the most decompressed bytes that are read. */
  readonly maxStreamBytes: number;
  /** TAR: the most bytes that are received from the server (before any decompression). */
  readonly maxDownloadBytes: number;
  /** Milliseconds for the whole listing. */
  readonly timeoutMs: number;
}

export const DEFAULT_LIMITS: ArchiveLimits = {
  maxEntries: 5000,
  maxDirectoryBytes: 10 * 1024 * 1024,
  maxStreamBytes: 100 * 1024 * 1024,
  maxDownloadBytes: 25 * 1024 * 1024,
  timeoutMs: 30_000,
};

/** The file is not the archive it claims to be, or is damaged beyond listing. */
export class ArchiveFormatError extends Error {}

/** An entry is encrypted, so it cannot be read without a password. */
export class ArchiveEncryptedError extends ArchiveFormatError {}

/** A limit was reached before anything useful could be listed. */
export class ArchiveLimitError extends Error {}

/** The connection failed while the file was being read: not a fault of the file. */
export class NetworkError extends Error {}

/** The server answered with a status that is not a success. */
export class HttpStatusError extends Error {
  constructor(readonly status: number) {
    super(`HTTP ${status}`);
  }
}

/** Reads an archive, and stops when the signal it is given aborts. */
export type ListTask = (signal: AbortSignal) => Promise<ArchiveListing>;

/** Random access to the bytes of a file: `end` is exclusive. */
export interface ByteSource {
  readonly size: number;
  read: (start: number, end: number) => Promise<Uint8Array>;
}

/** Two digits. */
const two = (n: number) => String(n).padStart(2, '0');

/** `YYYY-MM-DD HH:mm`, or null when a part is out of range. */
export function formatDate(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number
): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) return null;
  return `${year}-${two(month)}-${two(day)} ${two(hour)}:${two(minute)}`;
}

/**
 * The date of a Unix time in seconds, in the visitor's local time zone as archive programs show it
 * (ZIP stores local time already), or null when it is not a usable time.
 */
export function dateFromUnix(seconds: number): string | null {
  if (!Number.isFinite(seconds) || seconds < 0 || seconds > 253_402_300_799) return null;
  const d = new Date(seconds * 1000);
  return formatDate(d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes());
}
