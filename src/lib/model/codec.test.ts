import { describe, expect, it } from 'vitest';
import { binaryStl, cubeTriangles } from '../../test/modelFiles';
import { readMesh, transferables } from './codec';

const text = (s: string) => new TextEncoder().encode(s);

describe('readMesh', () => {
  it('reads an STL and an OBJ', () => {
    const stl = readMesh(binaryStl(cubeTriangles()), 'stl');
    expect(stl).toMatchObject({ ok: true, triangles: 12 });
    const obj = readMesh(text('v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n'), 'obj');
    expect(obj).toMatchObject({ ok: true, triangles: 1 });
  });

  it('says why a file cannot be read, and never throws', () => {
    expect(readMesh(new Uint8Array(3), 'stl')).toEqual({ ok: false, code: 'damaged' });
    expect(readMesh(text('v 0 0 0\n'), 'obj')).toEqual({ ok: false, code: 'empty' });
    const broken = readMesh(binaryStl(cubeTriangles()), 'obj');
    expect(broken.ok).toBe(false);
  });
});

describe('transferables', () => {
  it('hands over the numbers of a model, and nothing for a failure', () => {
    const reply = readMesh(binaryStl(cubeTriangles()), 'stl');
    if (!reply.ok) throw new Error('not read');
    expect(transferables(reply)).toEqual([reply.positions.buffer, reply.normals.buffer]);
    expect(transferables({ ok: false, code: 'damaged' })).toEqual([]);
  });
});
