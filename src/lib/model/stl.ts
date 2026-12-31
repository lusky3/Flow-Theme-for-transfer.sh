import { MAX_TRIANGLES, ModelError } from './errors';
import { FloatList, MAX_POSITIONS, finishMesh, type MeshData } from './mesh';

const COUNT_AT = 80;
const RECORD = 50;
const FIRST = 84;

/**
 * A binary STL: the triangle count in the header is only believed when that many triangles fit in
 * the file (bytes left over after the last one are ignored), and is checked against the limit
 * before anything is made.
 */
function parseBinary(bytes: Uint8Array, count: number): MeshData {
  if (count > MAX_TRIANGLES) throw new ModelError('too-large', 'too many triangles');
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const positions = new Float32Array(count * 9);
  for (let i = 0; i < count; i++) {
    // 12 bytes of normal, nine floats of corners, two bytes of attributes
    const from = FIRST + i * RECORD + 12;
    for (let j = 0; j < 9; j++) positions[i * 9 + j] = data.getFloat32(from + j * 4, true);
  }
  return finishMesh(positions);
}

const VERTEX = /vertex\s+(\S+)\s+(\S+)\s+(\S+)/g;

/** A text STL: the corners are the `vertex` lines, three to a triangle. */
function parseAscii(bytes: Uint8Array): MeshData {
  const text = new TextDecoder('latin1').decode(bytes);
  const list = new FloatList(MAX_POSITIONS);
  for (const match of text.matchAll(VERTEX)) {
    list.push(Number(match[1]), Number(match[2]), Number(match[3]));
  }
  return finishMesh(list.toArray());
}

/** True when the start of the file is how a text STL begins. */
function looksLikeText(bytes: Uint8Array): boolean {
  const start = new TextDecoder('latin1').decode(bytes.subarray(0, 1024));
  return /^\s*solid/i.test(start) && /facet|vertex|endsolid/i.test(start);
}

/**
 * The triangles of an STL file, binary or text. A file that starts with `solid` may still be
 * binary (many writers put the word in the header), so the size decides first: a file of exactly
 * the size is binary, and one with bytes to spare is binary unless it is text.
 */
export function parseStl(bytes: Uint8Array): MeshData {
  if (bytes.length >= FIRST) {
    const count = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(
      COUNT_AT,
      true
    );
    const fits = count > 0 && FIRST + count * RECORD <= bytes.length;
    const exact = FIRST + count * RECORD === bytes.length;
    // a text file can begin with bytes that read as a count, so only an exact size settles it there
    if (exact || (fits && !looksLikeText(bytes))) return parseBinary(bytes, count);
  }
  if (looksLikeText(bytes)) return parseAscii(bytes);
  throw new ModelError('damaged', 'not an STL file, or cut short');
}
