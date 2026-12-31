import { describe, expect, it } from 'vitest';
import { ModelError } from './errors';
import { parseObj } from './obj';

const text = (source: string) => new TextEncoder().encode(source);
const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (error) {
    return error instanceof ModelError ? error.code : 'other';
  }
  return 'none';
};

const SQUARE = 'v 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\n';

describe('parseObj', () => {
  it('reads vertices and triangles', () => {
    const mesh = parseObj(text(`${SQUARE}f 1 2 3\n`));
    expect(mesh.triangles).toBe(1);
    expect([...mesh.positions]).toEqual([0, 0, 0, 1, 0, 0, 1, 1, 0]);
  });

  it('splits a face with more than three corners into a fan', () => {
    const mesh = parseObj(text(`${SQUARE}f 1 2 3 4\n`));
    expect(mesh.triangles).toBe(2);
    expect(Array.from(mesh.positions.slice(9))).toEqual([0, 0, 0, 1, 1, 0, 0, 1, 0]);
  });

  it('reads corners with texture and normal numbers, and negative numbers', () => {
    const mesh = parseObj(text(`${SQUARE}vt 0 0\nvn 0 0 1\nf 1/1/1 2//1 3/1\nf -4 -3 -2\r\n`));
    expect(mesh.triangles).toBe(2);
    expect(Array.from(mesh.positions.slice(9))).toEqual([0, 0, 0, 1, 0, 0, 1, 1, 0]);
  });

  it('ignores everything else, and never names a file', () => {
    const mesh = parseObj(
      text(
        `# comment\nmtllib http://evil.example/x.mtl\nusemtl red\no part\ng group\ns off\nvp 0 0\nl 1 2\n${SQUARE}f 1 2 3\n`
      )
    );
    expect(mesh.triangles).toBe(1);
  });

  it('refuses a face that uses a vertex that does not exist', () => {
    expect(code(() => parseObj(text(`${SQUARE}f 1 2 9\n`)))).toBe('damaged');
    expect(code(() => parseObj(text(`${SQUARE}f 0 1 2\n`)))).toBe('damaged');
    expect(code(() => parseObj(text(`${SQUARE}f -9 1 2\n`)))).toBe('damaged');
    expect(code(() => parseObj(text(`${SQUARE}f a b c\n`)))).toBe('damaged');
  });

  it('refuses a vertex that is not three numbers, and a face with fewer than three corners', () => {
    expect(code(() => parseObj(text('v 1 2\nv 1 2 3\nv 1 2 3\nf 1 2 3\n')))).toBe('damaged');
    expect(code(() => parseObj(text('v 1 2 x\nf 1 1 1\n')))).toBe('damaged');
    expect(code(() => parseObj(text(`${SQUARE}f 1 2\n`)))).toBe('damaged');
  });

  it('refuses a file with no faces', () => {
    expect(code(() => parseObj(text(SQUARE)))).toBe('empty');
    expect(code(() => parseObj(text('')))).toBe('empty');
  });

  it('refuses more than 2,000,000 triangles, even from one face', () => {
    const corners = Array.from({ length: 2_000_003 }, () => '1').join(' ');
    expect(code(() => parseObj(text(`${SQUARE}f ${corners}\n`)))).toBe('too-large');
  });

  it('counts the triangles of many faces and stops at the limit', () => {
    const faces = 'f 1 2 3\n'.repeat(2_000_001);
    expect(code(() => parseObj(text(`${SQUARE}${faces}`)))).toBe('too-large');
  });
});
