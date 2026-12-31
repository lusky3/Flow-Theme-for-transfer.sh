import { describe, expect, it } from 'vitest';
import { asciiStl, binaryStl, cubeTriangles } from '../../test/modelFiles';
import { ModelError } from './errors';
import { parseStl } from './stl';

const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (error) {
    return error instanceof ModelError ? error.code : 'other';
  }
  return 'none';
};

describe('parseStl', () => {
  it('reads a binary STL: triangles, normals and the box', () => {
    const mesh = parseStl(binaryStl(cubeTriangles()));
    expect(mesh.triangles).toBe(12);
    expect(mesh.positions).toHaveLength(12 * 9);
    expect(mesh.min).toEqual([-1, -1, -1]);
    expect(mesh.max).toEqual([1, 1, 1]);
    expect(mesh.normals).toHaveLength(12 * 9);
  });

  it('reads a text STL and gets the same triangles', () => {
    const text = parseStl(asciiStl(cubeTriangles()));
    const binary = parseStl(binaryStl(cubeTriangles()));
    expect(text.triangles).toBe(12);
    expect([...text.positions]).toEqual([...binary.positions]);
  });

  it('reads a binary STL whose header starts with "solid"', () => {
    const file = binaryStl(cubeTriangles());
    file.set(new TextEncoder().encode('solid exported by a program with facet in its header'));
    expect(parseStl(file).triangles).toBe(12);
  });

  it('does not believe the count in the header', () => {
    // says four billion triangles in a file of 684 bytes
    expect(code(() => parseStl(binaryStl(cubeTriangles(), 4_000_000_000)))).toBe('damaged');
    // says one more than it has
    expect(code(() => parseStl(binaryStl(cubeTriangles(), 13)))).toBe('damaged');
    // says one fewer: the triangles it names fit, and the rest is left over
    expect(parseStl(binaryStl(cubeTriangles(), 11)).triangles).toBe(11);
  });

  it('reads a binary STL that has extra bytes after the last triangle', () => {
    for (const extra of [1, 2, 50, 1000]) {
      const file = binaryStl(cubeTriangles());
      const longer = new Uint8Array(file.length + extra);
      longer.set(file);
      expect(parseStl(longer).triangles).toBe(12);
    }
    // a text STL is still text
    const text = asciiStl(cubeTriangles());
    expect(parseStl(text).triangles).toBe(12);
  });

  it('refuses a count over the limit in a long file before it makes anything', () => {
    const file = new Uint8Array(84 + 2_000_001 * 50 + 2);
    new DataView(file.buffer).setUint32(80, 2_000_001, true);
    expect(code(() => parseStl(file))).toBe('too-large');
  });

  it('refuses more than 2,000,000 triangles before it makes anything', () => {
    const count = 2_000_001;
    const file = new Uint8Array(84 + count * 50);
    new DataView(file.buffer).setUint32(80, count, true);
    expect(code(() => parseStl(file))).toBe('too-large');
  });

  it('refuses damaged files', () => {
    expect(code(() => parseStl(new Uint8Array(0)))).toBe('damaged');
    expect(code(() => parseStl(new Uint8Array(200)))).toBe('damaged');
    expect(code(() => parseStl(binaryStl(cubeTriangles()).subarray(0, 300)))).toBe('damaged');
    expect(
      code(() => parseStl(new TextEncoder().encode('just some text, not a model at all'.repeat(5))))
    ).toBe('damaged');
    // a corner that is not a number
    const nan = binaryStl(cubeTriangles());
    new DataView(nan.buffer).setFloat32(96, Number.NaN, true);
    expect(code(() => parseStl(nan))).toBe('damaged');
    // a text file whose vertices are not a whole number of triangles
    const cut = new TextEncoder().encode(
      'solid x\nfacet normal 0 0 0\nvertex 0 0 0\nvertex 1 0 0\nendfacet\nendsolid x\n'.repeat(1)
    );
    expect(code(() => parseStl(cut))).toBe('damaged');
    expect(
      code(() =>
        parseStl(
          new TextEncoder().encode('solid x\nfacet\nvertex a b c\nvertex 1 2 3\nvertex 3 4 5\n')
        )
      )
    ).toBe('damaged');
  });

  it('refuses a model with no triangles', () => {
    expect(code(() => parseStl(binaryStl([])))).toBe('empty');
    expect(code(() => parseStl(new TextEncoder().encode('solid empty\nendsolid empty\n')))).toBe(
      'empty'
    );
  });
});
