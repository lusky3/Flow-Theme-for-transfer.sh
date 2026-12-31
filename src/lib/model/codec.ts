import { ModelError, type ModelFailure } from './errors';
import type { MeshData } from './mesh';
import { parseObj } from './obj';
import { parseStl } from './stl';

export type MeshFormat = 'stl' | 'obj';

export type MeshReply =
  ({ readonly ok: true } & MeshData) | { readonly ok: false; readonly code: ModelFailure };

/** Reads an STL or OBJ file. Never throws: a failure is a reply that says what to tell the visitor. */
export function readMesh(bytes: Uint8Array, format: MeshFormat): MeshReply {
  try {
    const mesh = format === 'stl' ? parseStl(bytes) : parseObj(bytes);
    return { ok: true, ...mesh };
  } catch (error) {
    return { ok: false, code: error instanceof ModelError ? error.code : 'damaged' };
  }
}

/** The numbers of a reply that are handed to the page rather than copied. */
export function transferables(reply: MeshReply): ArrayBuffer[] {
  return reply.ok
    ? [reply.positions.buffer as ArrayBuffer, reply.normals.buffer as ArrayBuffer]
    : [];
}
