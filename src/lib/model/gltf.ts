import { LoadingManager, type Object3D } from 'three';
import { ModelError } from './errors';

/** Where the loader is sent for anything it would fetch that is not inside the file: nothing at all. */
const NOTHING = 'data:,';

/** An address that the file itself made (a picture it holds becomes a `blob:` address), and no other. */
const isOwn = (url: string): boolean => /^(?:blob|data):/i.test(url);

/**
 * Turns a GLB that `inspectGlb` accepted into the objects of its scene. The loader is loaded here, on
 * demand, so that only a GLB pays for it. Every address it could request that is not made by the file
 * itself is replaced with an empty one, as a second wall behind the check. Lights the file brings
 * are removed so the lighting stays neutral.
 */
export async function loadGlb(bytes: Uint8Array): Promise<Object3D> {
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js').catch(
    (error: unknown) => {
      // the loader's own file could not be fetched: not a fault of the model
      throw new ModelError('unavailable', 'the loader could not be loaded', String(error));
    }
  );
  const manager = new LoadingManager();
  manager.setURLModifier((url) => (isOwn(url) ? url : NOTHING));
  const gltf = await new GLTFLoader(manager).parseAsync(bytes.slice().buffer, '');
  const lights: Object3D[] = [];
  gltf.scene.traverse((child) => {
    if ('isLight' in child) lights.push(child);
  });
  for (const light of lights) light.removeFromParent();
  return gltf.scene;
}
