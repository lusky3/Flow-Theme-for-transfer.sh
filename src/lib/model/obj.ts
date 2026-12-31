import { MAX_TRIANGLES, ModelError } from './errors';
import { FloatList, MAX_POSITIONS, finishMesh, type MeshData } from './mesh';

/** Most vertices read, whatever the faces use. */
const MAX_VERTICES = 4_000_000;

/** The vertex a face corner names (`3`, `3/1`, `3//2`, `-1`), counted from 0, or a damaged-file error. */
function cornerIndex(token: string, vertices: number): number {
  const slash = token.indexOf('/');
  const number = Number.parseInt(slash === -1 ? token : token.slice(0, slash), 10);
  const index = number < 0 ? vertices + number : number - 1;
  if (!Number.isInteger(index) || index < 0 || index >= vertices) {
    throw new ModelError('damaged', 'a face uses a vertex that does not exist');
  }
  return index;
}

/** Reads the x, y and z of a `v` line. */
function vertexOf(line: string, into: FloatList): void {
  const parts = line.trim().split(/\s+/);
  const x = Number(parts[1]);
  const y = Number(parts[2]);
  const z = Number(parts[3]);
  if (parts.length < 4 || !Number.isFinite(x + y + z)) {
    throw new ModelError('damaged', 'a vertex is not three numbers');
  }
  into.push(x, y, z);
}

/** Adds the triangles of one face: a fan from its first corner. */
function faceOf(line: string, vertices: FloatList, out: FloatList, triangles: number): number {
  const corners = line.trim().split(/\s+/).slice(1);
  if (corners.length < 3) throw new ModelError('damaged', 'a face has fewer than three corners');
  const count = vertices.length / 3;
  if (triangles + corners.length - 2 > MAX_TRIANGLES) throw new ModelError('too-large');
  const first = cornerIndex(corners[0], count) * 3;
  for (let i = 1; i + 1 < corners.length; i++) {
    for (const corner of [
      first,
      cornerIndex(corners[i], count) * 3,
      cornerIndex(corners[i + 1], count) * 3,
    ]) {
      out.push(vertices.at(corner), vertices.at(corner + 1), vertices.at(corner + 2));
    }
  }
  return triangles + corners.length - 2;
}

/**
 * The triangles of an OBJ file: the `v` and `f` lines. Faces with more than three corners are split.
 * Everything else, including `mtllib` and `usemtl`, is ignored, so nothing outside the file is
 * ever named, let alone loaded.
 */
export function parseObj(bytes: Uint8Array): MeshData {
  const text = new TextDecoder('utf-8').decode(bytes);
  const vertices = new FloatList(MAX_VERTICES * 3);
  const out = new FloatList(MAX_POSITIONS);
  let triangles = 0;
  let at = 0;
  while (at < text.length) {
    let end = text.indexOf('\n', at);
    if (end === -1) end = text.length;
    const first = text.charCodeAt(at);
    const second = text.charCodeAt(at + 1);
    // `v ` and `f `, not `vt`, `vn`, `vp` or a comment
    if (first === 118 && (second === 32 || second === 9)) vertexOf(text.slice(at, end), vertices);
    else if (first === 102 && (second === 32 || second === 9)) {
      triangles = faceOf(text.slice(at, end), vertices, out, triangles);
    }
    at = end + 1;
  }
  return finishMesh(out.toArray());
}
