/** Upload options sent as `Max-Days` and `Max-Downloads` headers. */

export const MAX_DAYS = 36500;
export const MAX_DOWNLOADS = 1_000_000;

export interface UploadLimits {
  maxDays?: number;
  maxDownloads?: number;
}

export interface LimitsInput {
  days: string;
  downloads: string;
}

export interface LimitsErrors {
  days?: string;
  downloads?: string;
}

function check(raw: string, max: number, noun: string): string | undefined {
  const v = raw.trim();
  // Only a truly empty field means "no limit"; spaces alone are a mistake.
  if (raw === '') return undefined;
  if (!/^\d+$/.test(v) || Number(v) < 1 || Number(v) > max) {
    return `${noun} must be a whole number from 1 to ${max.toLocaleString('en-US')}, or empty for no limit.`;
  }
  return undefined;
}

/** The server silently ignores values that are not whole numbers, so reject them here instead. */
export function validateLimits(input: LimitsInput): LimitsErrors {
  return {
    days: check(input.days, MAX_DAYS, 'Days'),
    downloads: check(input.downloads, MAX_DOWNLOADS, 'Maximum downloads'),
  };
}

export function hasErrors(errors: LimitsErrors): boolean {
  return errors.days !== undefined || errors.downloads !== undefined;
}

/** Numbers for valid, non-empty fields. Call only after `validateLimits` found no errors. */
export function toLimits(input: LimitsInput): UploadLimits {
  const days = input.days.trim();
  const downloads = input.downloads.trim();
  return {
    ...(days && { maxDays: Number(days) }),
    ...(downloads && { maxDownloads: Number(downloads) }),
  };
}

/** Short text for the upload list. */
export function describeLimits(limits: UploadLimits): string {
  const parts: string[] = [];
  if (limits.maxDays !== undefined) {
    parts.push(`expires after ${limits.maxDays} ${limits.maxDays === 1 ? 'day' : 'days'}`);
  }
  if (limits.maxDownloads !== undefined) {
    parts.push(
      `up to ${limits.maxDownloads} ${limits.maxDownloads === 1 ? 'download' : 'downloads'}`
    );
  }
  if (parts.length === 0) return 'No expiry or download limit set';
  const text = parts.join(', ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}
