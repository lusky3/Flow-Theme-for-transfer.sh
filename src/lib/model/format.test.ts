import { describe, expect, it } from 'vitest';
import { modelFormat } from './format';

const bytes = (s: string) => new TextEncoder().encode(s);

describe('modelFormat', () => {
  it('goes by the name first', () => {
    expect(modelFormat('a.STL', new Uint8Array(0))).toBe('stl');
    expect(modelFormat('a.obj', bytes('glTF'))).toBe('obj');
    expect(modelFormat('a.b.glb', new Uint8Array(0))).toBe('glb');
  });

  it('goes by the first bytes for any other name', () => {
    expect(modelFormat('model', Uint8Array.from([0x67, 0x6c, 0x54, 0x46, 2]))).toBe('glb');
    expect(modelFormat('a.bin', bytes('solid cube'))).toBe('stl');
    expect(modelFormat('a.txt', bytes('hello'))).toBeNull();
  });
});
