/** Longest text a visitor can type into the font preview. */
export const MAX_SAMPLE_CHARS = 200;

export const ALPHABET_UPPER = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
export const ALPHABET_LOWER = 'abcdefghijklmnopqrstuvwxyz';
export const DIGITS = '0123456789';
export const PUNCTUATION = '! ? . , : ; \' " ( ) [ ] { } < > / \\ | - _ + = * & ^ % $ # @ ~ `';
export const SENTENCE = 'The quick brown fox jumps over the lazy dog.';
/** The sizes of the sample sentence, in pixels. */
export const SAMPLE_SIZES: readonly number[] = [12, 16, 24, 36, 48, 72];

/** The default text of the box where a visitor types their own. */
export const DEFAULT_TEXT = 'Sphinx of black quartz, judge my vow.';

export type FontFailure = 'unsupported' | 'damaged';

export class FontError extends Error {
  constructor(
    readonly code: FontFailure,
    message: string = code
  ) {
    super(message);
  }
}

/** What to tell a visitor whose browser would not take the font, as the end of "Preview not available: ...". */
export function fontReason(code: FontFailure): string {
  return code === 'unsupported'
    ? 'this browser cannot show fonts from a file.'
    : 'the browser could not read this font, so it is damaged or not a font it supports.';
}

/** A family name nobody else uses, so that the font cannot take the place of one the page has. */
export function randomFamily(): string {
  const bytes = new Uint8Array(12);
  globalThis.crypto.getRandomValues(bytes);
  return `flow-preview-${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

/** The text a visitor typed, cut to the limit without splitting a surrogate pair. */
export function limitSample(text: string): string {
  if (text.length <= MAX_SAMPLE_CHARS) return text;
  const last = text.charCodeAt(MAX_SAMPLE_CHARS - 1);
  const keep = last >= 0xd800 && last <= 0xdbff ? MAX_SAMPLE_CHARS - 1 : MAX_SAMPLE_CHARS;
  return text.slice(0, keep);
}

/** The loaded font and how to let go of it. */
export interface LoadedFont {
  readonly family: string;
  readonly release: () => void;
}

/**
 * Gives the bytes to the browser as a font under `family` and waits until it is loaded. Rejects
 * with a `FontError` when the browser has no font loading or does not accept the data. The font is
 * only added to the page once it has loaded, and `release` removes it again.
 */
export async function loadFont(bytes: Uint8Array, family: string): Promise<LoadedFont> {
  if (typeof FontFace !== 'function' || !('fonts' in document)) {
    throw new FontError('unsupported', 'no FontFace');
  }
  const face = new FontFace(family, bytes as BufferSource);
  try {
    await face.load();
  } catch {
    throw new FontError('damaged', 'the browser rejected the font');
  }
  document.fonts.add(face);
  return {
    family,
    release: () => {
      document.fonts.delete(face);
    },
  };
}
