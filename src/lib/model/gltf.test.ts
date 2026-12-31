import { describe, expect, it, vi } from 'vitest';
import { Mesh } from 'three';
import { cubeGlb, cubeWith } from '../../test/modelFiles';
import { loadGlb } from './gltf';

describe('loadGlb', () => {
  it('turns a GLB into the objects of its scene, with no request', async () => {
    const fetched = vi.fn();
    vi.stubGlobal('fetch', fetched);
    const scene = await loadGlb(cubeGlb());
    let meshes = 0;
    scene.traverse((child) => {
      if (child instanceof Mesh) meshes++;
    });
    expect(meshes).toBe(1);
    expect(fetched).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('takes the lights of the file out, so the light stays neutral', async () => {
    const file = cubeWith((json) => {
      json.extensions = {
        KHR_lights_punctual: { lights: [{ type: 'point', intensity: 5 }] },
      };
      json.nodes = [
        { mesh: 0, children: [1] },
        { extensions: { KHR_lights_punctual: { light: 0 } } },
      ];
    });
    const scene = await loadGlb(file);
    let lights = 0;
    scene.traverse((child) => {
      if ('isLight' in child) lights++;
    });
    expect(lights).toBe(0);
  });

  it('fails for a file the loader cannot read', async () => {
    await expect(loadGlb(new Uint8Array(30))).rejects.toThrow();
  });
});
