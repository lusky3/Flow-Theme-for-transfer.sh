/** A piece of a name: plain text, or a character that is not safe to show as it is. */
export interface NamePart {
  readonly text: string;
  readonly marked: boolean;
}

/**
 * Control characters, and the characters that change how text reads or hide inside it: line and
 * paragraph separators, zero width characters, and the bidirectional controls that can make
 * `exe.txt` look like `txt.exe` (right-to-left override and the others).
 */
// oxlint-disable-next-line no-control-regex
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/gu;

/** `U+202E` for a character, so that it can be seen. */
function codeLabel(char: string): string {
  const code = (char.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0');
  return `[U+${code}]`;
}

/** A name as plain text, split so that the page can show unsafe characters as marked code points. */
export function splitName(name: string): NamePart[] {
  const parts: NamePart[] = [];
  let last = 0;
  for (const match of name.matchAll(UNSAFE)) {
    if (match.index > last) parts.push({ text: name.slice(last, match.index), marked: false });
    parts.push({ text: codeLabel(match[0]), marked: true });
    last = match.index + match[0].length;
  }
  if (last < name.length || parts.length === 0) {
    parts.push({ text: name.slice(last), marked: false });
  }
  return parts;
}

/** The name with every unsafe character written out, for text that has no markup (a label). */
export function plainName(name: string): string {
  return splitName(name)
    .map((part) => part.text)
    .join('');
}

/** A path that would leave the folder it is unpacked into: absolute, `..`, or a drive letter. */
export function isUnsafePath(name: string): boolean {
  const path = name.replaceAll('\\', '/');
  return path.startsWith('/') || /^[a-z]:/i.test(path) || path.split('/').includes('..');
}

const CP437 =
  'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■ ';

/** Bytes of a ZIP name written in the original IBM PC character set, the default when no flag says UTF-8. */
export function decodeCp437(bytes: Uint8Array): string {
  let out = '';
  for (const byte of bytes)
    out += byte < 0x80 ? String.fromCodePoint(byte) : CP437.charAt(byte - 0x80);
  return out;
}

/** UTF-8 when the bytes are valid UTF-8, the old PC character set when they are not. */
export function decodeZipName(bytes: Uint8Array, utf8Flag: boolean): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return utf8Flag ? new TextDecoder().decode(bytes) : decodeCp437(bytes);
  }
}
