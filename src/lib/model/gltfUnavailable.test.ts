import { describe, expect, it, vi } from 'vitest';
import { failureOf } from './errors';

describe('loadGlb when the loader cannot be fetched', () => {
  it.each([
    ['an aborted request', new TypeError('Failed to fetch dynamically imported module')],
    ['a 404', new TypeError('error loading dynamically imported module')],
  ])('is unavailable, not a damaged model, for %s', async (_name, failure) => {
    vi.resetModules();
    vi.doMock('three/addons/loaders/GLTFLoader.js', () => {
      throw failure;
    });
    const { loadGlb } = await import('./gltf');
    const error = await loadGlb(new Uint8Array(30)).catch((e: unknown) => e);
    expect(failureOf(error).code).toBe('unavailable');
    vi.doUnmock('three/addons/loaders/GLTFLoader.js');
  });

  it('keeps a parse error as damaged', async () => {
    vi.resetModules();
    const { loadGlb } = await import('./gltf');
    const error = await loadGlb(new Uint8Array(30)).catch((e: unknown) => e);
    expect(failureOf(error).code).toBe('damaged');
  });
});
