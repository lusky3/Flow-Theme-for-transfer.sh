/**
 * Passwords for transfer.sh's server-side encryption (`X-Encrypt-Password` on
 * upload, `X-Decrypt-Password` on download). The password lives only in
 * component state and request headers: never in a URL, storage or the console.
 */

/** The `#encrypted` hint added to links copied from the theme. A display aid only: treat it as untrusted. */
export const ENCRYPTED_HINT = 'encrypted';

export const MAX_PASSWORD_CHARS = 256;

/** Encrypted files are held in memory to decrypt them, so only decrypt up to this size (ASCII-armoured size). */
export const MAX_DECRYPT_BYTES = 50 * 1024 * 1024;

const PGP_HEADER = '-----BEGIN PGP MESSAGE-----';

// C0 controls and DEL cannot be sent in a header value.
// oxlint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

/** An error message for a password that cannot be sent as is, or undefined when it can. */
export function validatePassword(password: string): string | undefined {
  if (password.length === 0) return 'Enter a password.';
  if (password.length > MAX_PASSWORD_CHARS) {
    return `The password can have at most ${MAX_PASSWORD_CHARS} characters.`;
  }
  if (CONTROL.test(password)) {
    return 'The password cannot contain control characters such as tab or line breaks.';
  }
  if (LONE_SURROGATE.test(password)) return 'The password contains an invalid character.';
  if (/^[ \t]|[ \t]$/.test(password)) {
    return 'The password cannot start or end with a space, because HTTP removes it.';
  }
  return undefined;
}

/**
 * The password as UTF-8 bytes, one per character (a "byte string"). Browsers
 * send such a header value byte for byte, so the server sees the same bytes
 * as `curl -H "X-Decrypt-Password: ..."` with the same text, and
 * `setRequestHeader` does not throw above U+00FF.
 */
export function toHeaderValue(password: string): string {
  let out = '';
  for (const byte of new TextEncoder().encode(password)) out += String.fromCodePoint(byte);
  return out;
}

export function isPgpArmor(text: string): boolean {
  return text.trimStart().startsWith(PGP_HEADER);
}

/** The URL hint for a file uploaded with a password. */
export function withEncryptedHint(url: string): string {
  return url.includes('#') ? url : `${url}#${ENCRYPTED_HINT}`;
}

export function hasEncryptedHint(hash: string): boolean {
  return (
    hash.startsWith('#') &&
    hash.length === ENCRYPTED_HINT.length + 1 &&
    hash.endsWith(ENCRYPTED_HINT)
  );
}

/** Quote a value for a POSIX shell. */
export function shellQuote(value: string): string {
  return `'${value.replaceAll("'", String.raw`'\''`)}'`;
}

/** The curl command that downloads and decrypts the file. The password is a placeholder, never the real one. */
export function curlCommand(url: string, filename: string): string {
  const name = filename.split('/').pop()?.replace(/^-+/, '') || 'file';
  return `curl -H "X-Decrypt-Password: $PASSWORD" -o ${shellQuote(name)} ${shellQuote(url)}`;
}
