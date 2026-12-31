// TAR headers written by hand, for the cases that the `tar` program does not produce: other header
// types, numbers in base 256, damaged checksums.
const enc = new TextEncoder();

function put(block: Uint8Array, at: number, text: string): void {
  block.set(enc.encode(text), at);
}

export interface BlockOptions {
  name: string;
  size?: number | Uint8Array;
  type?: string;
  mtime?: number;
  magic?: string;
  prefix?: string;
  badChecksum?: boolean;
}

/** One 512 byte header with a correct checksum (unless asked not to). */
export function header(options: BlockOptions): Uint8Array {
  const {
    name,
    size = 0,
    type = '0',
    mtime = 1_700_000_000,
    magic = 'ustar\0',
    prefix = '',
  } = options;
  const block = new Uint8Array(512);
  put(block, 0, name);
  put(block, 100, '0000644\0');
  if (typeof size === 'number') put(block, 124, `${size.toString(8).padStart(11, '0')}\0`);
  else block.set(size, 124);
  put(block, 136, `${mtime.toString(8).padStart(11, '0')}\0`);
  put(block, 156, type);
  put(block, 257, magic);
  put(block, 345, prefix);
  put(block, 148, '        ');
  const sum = block.reduce((n, b) => n + b, 0) + (options.badChecksum ? 1 : 0);
  put(block, 148, `${sum.toString(8).padStart(6, '0')}\0 `);
  return block;
}

/** Data padded with zeros to a whole number of blocks. */
export function padded(data: Uint8Array | string): Uint8Array {
  const bytes = typeof data === 'string' ? enc.encode(data) : data;
  const out = new Uint8Array(Math.ceil(bytes.length / 512) * 512);
  out.set(bytes);
  return out;
}

/** A PAX record: `<length> key=value\n`, where the length counts itself. */
export function paxRecord(key: string, value: string): string {
  const body = ` ${key}=${value}\n`;
  let length = body.length + 1;
  while (String(length).length + body.length !== length)
    length = String(length).length + body.length;
  return `${length}${body}`;
}

export function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** Two zero blocks: the end of an archive. */
export const END = new Uint8Array(1024);

/** A size in base 256: the top bit of the first byte set, the number after it. */
export function base256(value: number): Uint8Array {
  const out = new Uint8Array(12);
  out[0] = 0x80;
  for (let i = 11, v = value; i > 0; i--, v = Math.floor(v / 256)) out[i] = v % 256;
  return out;
}
