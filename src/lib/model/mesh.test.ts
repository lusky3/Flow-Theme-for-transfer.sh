import { describe, expect, it } from 'vitest';
import { ModelError } from './errors';
import { FloatList, finishMesh } from './mesh';

const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (error) {
    return error instanceof ModelError ? error.code : 'other';
  }
  return 'none';
};

describe('FloatList', () => {
  it('grows as it is filled and gives exactly what was put in', () => {
    const list = new FloatList(100_000);
    for (let i = 0; i < 2000; i++) list.push(i, i + 0.5, -i);
    expect(list.length).toBe(6000);
    expect(list.at(3)).toBe(1);
    const out = list.toArray();
    expect(out).toHaveLength(6000);
    expect(out[5999]).toBe(-1999);
  });

  it('refuses to hold more than its limit', () => {
    const list = new FloatList(6);
    list.push(1, 2, 3);
    list.push(4, 5, 6);
    expect(code(() => list.push(7, 8, 9))).toBe('too-large');
  });
});

describe('finishMesh', () => {
  const triangle = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);

  it('adds the normal of each triangle to its three corners, and the box around the model', () => {
    const mesh = finishMesh(triangle);
    expect(mesh.triangles).toBe(1);
    expect([...mesh.normals]).toEqual([0, 0, 1, 0, 0, 1, 0, 0, 1]);
    expect(mesh.min).toEqual([0, 0, 0]);
    expect(mesh.max).toEqual([1, 1, 0]);
  });

  it('gives a zero normal, not NaN, for a triangle with no area', () => {
    const mesh = finishMesh(new Float32Array(9));
    expect([...mesh.normals].every((n) => n === 0)).toBe(true);
  });

  it('refuses nothing, a cut triangle, a number that is not finite and too many triangles', () => {
    expect(code(() => finishMesh(new Float32Array(0)))).toBe('empty');
    expect(code(() => finishMesh(new Float32Array(10)))).toBe('damaged');
    expect(code(() => finishMesh(new Float32Array([...triangle.slice(0, 8), Number.NaN])))).toBe(
      'damaged'
    );
    expect(code(() => finishMesh(new Float32Array(9 * 2_000_001)))).toBe('too-large');
  });
});
