import { MAX_TRIANGLES, ModelError } from './errors';

/** A model as triangles that are not shared: three corners of three numbers each, and one normal per corner. */
export interface MeshData {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly triangles: number;
  /** The box around the model: smallest and largest x, y and z. */
  readonly min: readonly [number, number, number];
  readonly max: readonly [number, number, number];
}

/** A list of numbers that grows as it is filled, to at most `limit` of them. */
export class FloatList {
  private data = new Float32Array(1024);
  length = 0;

  constructor(private readonly limit: number) {}

  push(a: number, b: number, c: number): void {
    if (this.length + 3 > this.limit) throw new ModelError('too-large', 'too many numbers');
    if (this.length + 3 > this.data.length) {
      const bigger = new Float32Array(Math.min(this.limit, this.data.length * 2));
      bigger.set(this.data);
      this.data = bigger;
    }
    this.data[this.length++] = a;
    this.data[this.length++] = b;
    this.data[this.length++] = c;
  }

  at(index: number): number {
    return this.data[index];
  }

  /** The numbers so far, in an array of exactly their length. */
  toArray(): Float32Array {
    return this.data.slice(0, this.length);
  }
}

/** The number of numbers a list may hold: nine for each triangle that may be shown. */
export const MAX_POSITIONS = MAX_TRIANGLES * 9;

/**
 * Adds a flat normal to each corner, and the box around the model. `positions` holds nine numbers for
 * each triangle. A number that is not finite means the file is damaged.
 */
export function finishMesh(positions: Float32Array): MeshData {
  const triangles = positions.length / 9;
  if (!Number.isInteger(triangles)) throw new ModelError('damaged', 'cut triangle');
  if (triangles === 0) throw new ModelError('empty');
  if (triangles > MAX_TRIANGLES) throw new ModelError('too-large');
  const normals = new Float32Array(positions.length);
  const { min, max } = boundsOf(positions);
  for (let at = 0; at < positions.length; at += 9) flatNormal(positions, at, normals);
  return { positions, normals, triangles, min, max };
}

/** The box around the numbers, which must all be finite. */
function boundsOf(p: Float32Array) {
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i++) {
    const value = p[i];
    if (!Number.isFinite(value)) throw new ModelError('damaged', 'not a number');
    const axis = i % 3;
    min[axis] = Math.min(min[axis], value);
    max[axis] = Math.max(max[axis], value);
  }
  return { min, max };
}

/** Writes the normal of the triangle that starts at `at` to its three corners. */
function flatNormal(p: Float32Array, at: number, out: Float32Array): void {
  const ux = p[at + 3] - p[at];
  const uy = p[at + 4] - p[at + 1];
  const uz = p[at + 5] - p[at + 2];
  const vx = p[at + 6] - p[at];
  const vy = p[at + 7] - p[at + 1];
  const vz = p[at + 8] - p[at + 2];
  const nx = uy * vz - uz * vy;
  const ny = uz * vx - ux * vz;
  const nz = ux * vy - uy * vx;
  const length = Math.hypot(nx, ny, nz) || 1;
  for (let corner = 0; corner < 3; corner++) {
    out[at + corner * 3] = nx / length;
    out[at + corner * 3 + 1] = ny / length;
    out[at + corner * 3 + 2] = nz / length;
  }
}
