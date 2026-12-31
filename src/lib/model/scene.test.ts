import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BufferAttribute,
  BufferGeometry,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  Texture,
} from 'three';
import { FakeRenderer } from '../../test/fakeRenderer';
import { binaryStl, cubeTriangles } from '../../test/modelFiles';
import { ModelError } from './errors';
import { parseStl } from './stl';
import { ModelScene, disposeObject, meshObject, renderRatio } from './scene';

vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three')>();
  const { FakeRenderer: Fake } = await import('../../test/fakeRenderer');
  return { ...actual, WebGLRenderer: Fake };
});

let host: HTMLElement;
let frames: Array<() => void>;
const scenes: ModelScene[] = [];
function make(onLost: () => void = () => {}): ModelScene {
  const scene = new ModelScene(host, { onLost });
  scenes.push(scene);
  return scene;
}
const flush = () => {
  const run = frames.splice(0);
  for (const frame of run) frame();
};

beforeEach(() => {
  FakeRenderer.reset();
  host = document.createElement('div');
  Object.defineProperty(host, 'clientWidth', { value: 400, configurable: true });
  Object.defineProperty(host, 'clientHeight', { value: 300, configurable: true });
  document.body.append(host);
  frames = [];
  vi.stubGlobal('requestAnimationFrame', (fn: () => void) => frames.push(fn));
  vi.stubGlobal('cancelAnimationFrame', () => {});
});

afterEach(() => {
  for (const scene of scenes.splice(0)) scene.dispose();
  host.remove();
  vi.unstubAllGlobals();
});

const model = () => meshObject(parseStl(binaryStl(cubeTriangles())));
const renderer = () => FakeRenderer.made[0];

describe('ModelScene', () => {
  it('puts a canvas in the page that can scroll with a finger moving up and down', () => {
    make();
    const canvas = host.querySelector('canvas');
    expect(canvas).not.toBeNull();
    expect(canvas?.style.touchAction).toBe('pan-y');
    expect(canvas).toHaveAttribute('aria-hidden', 'true');
    expect(renderer().sizes.at(-1)).toEqual([400, 300]);
    expect(renderer().clear).toEqual([0, 0]);
  });

  it('fits the model to the view and says how big it is', () => {
    const scene = make();
    const info = scene.show(model());
    expect(info.size).toEqual([2, 2, 2]);
    flush();
    expect(renderer().rendered).toHaveLength(1);
  });

  it('draws only when something changes, and once for several changes', () => {
    const scene = make();
    scene.show(model());
    flush();
    expect(frames).toHaveLength(0);
    scene.rotateBy(0.1, 0.1);
    scene.zoomBy(0.9);
    scene.rotatePixels(40, -20);
    expect(frames).toHaveLength(1);
    flush();
    expect(renderer().rendered).toHaveLength(2);
    flush();
    expect(renderer().rendered).toHaveLength(2);
  });

  it('turns right when the pointer moves right, stays above the poles, zooms within limits and resets', () => {
    const scene = make();
    scene.show(model());
    const position = () => (scene as unknown as { camera: Object3D }).camera.position.clone();
    const home = position();
    scene.rotatePixels(100, 0);
    expect(position().distanceTo(home)).toBeGreaterThan(0.1);
    scene.rotateBy(0, -100);
    expect(position().y).toBeGreaterThan(0);
    scene.zoomBy(1e-9);
    const near = position().length();
    scene.zoomBy(1e9);
    expect(position().length()).toBeGreaterThan(near * 10);
    scene.reset();
    expect(position().distanceTo(home)).toBeLessThan(1e-9);
  });

  it('draws again when the size of its box changes', () => {
    const scene = make();
    scene.show(model());
    flush();
    Object.defineProperty(host, 'clientWidth', { value: 200, configurable: true });
    globalThis.dispatchEvent(new Event('resize'));
    expect(renderer().sizes.at(-1)).toEqual([200, 300]);
    expect(frames).toHaveLength(1);
  });

  it('follows a resize observer where the browser has one, and lets it go', () => {
    const observers: Array<{
      observe: ReturnType<typeof vi.fn>;
      disconnect: ReturnType<typeof vi.fn>;
      fire: () => void;
    }> = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe = vi.fn();
        disconnect = vi.fn();
        constructor(private readonly callback: () => void) {
          observers.push({
            observe: this.observe,
            disconnect: this.disconnect,
            fire: () => this.callback(),
          });
        }
      }
    );
    const scene = make();
    expect(observers[0].observe).toHaveBeenCalledWith(host);
    const before = renderer().sizes.length;
    observers[0].fire();
    expect(renderer().sizes.length).toBe(before + 1);
    scene.dispose();
    expect(observers[0].disconnect).toHaveBeenCalled();
  });

  it('says so when the browser takes the graphics away', () => {
    const onLost = vi.fn();
    make(onLost);
    const event = new Event('webglcontextlost', { cancelable: true });
    renderer().domElement.dispatchEvent(event);
    expect(onLost).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(true);
  });

  it('fails with a reason when there is no WebGL', () => {
    FakeRenderer.failing = true;
    expect(() => make()).toThrow(ModelError);
    expect(host.querySelector('canvas')).toBeNull();
  });

  it('frees the model, the context and the canvas, and draws nothing after', () => {
    const scene = make();
    const object = model();
    const geometry = (object as Mesh).geometry as BufferGeometry;
    const disposeGeometry = vi.spyOn(geometry, 'dispose');
    const material = (object as Mesh).material as MeshStandardMaterial;
    const disposeMaterial = vi.spyOn(material, 'dispose');
    scene.show(object);
    scene.dispose();
    expect(disposeGeometry).toHaveBeenCalled();
    expect(disposeMaterial).toHaveBeenCalled();
    expect(renderer().disposed).toBe(true);
    expect(renderer().contextLost).toBe(true);
    expect(host.querySelector('canvas')).toBeNull();
    scene.rotateBy(1, 1);
    scene.requestRender();
    flush();
    expect(renderer().rendered).toHaveLength(0);
    scene.dispose();
  });

  it('disposes a scene that was never given a model', () => {
    const scene = make();
    scene.dispose();
    expect(renderer().disposed).toBe(true);
  });
});

describe('disposeObject', () => {
  it('frees the textures of a material and closes the pictures they hold, for every material of a mesh', () => {
    const close = vi.fn();
    const texture = new Texture();
    (texture.source as { data: unknown }).data = { close };
    const disposeTexture = vi.spyOn(texture, 'dispose');
    const first = new MeshStandardMaterial({ map: texture });
    const second = new MeshStandardMaterial();
    const mesh = new Mesh(new BufferGeometry(), [first, second]);
    const group = new Object3D();
    group.add(mesh, new Object3D());
    disposeObject(group);
    expect(close).toHaveBeenCalled();
    expect(disposeTexture).toHaveBeenCalled();
  });

  it('copes with a texture that holds no picture', () => {
    const texture = new Texture();
    (texture.source as { data: unknown }).data = null;
    const mesh = new Mesh(new BufferGeometry(), new MeshStandardMaterial({ map: texture }));
    expect(() => {
      disposeObject(mesh);
    }).not.toThrow();
  });
});

describe('renderRatio', () => {
  it('draws a model whose parts add up to a few pictures in full, at the ratio of the display up to 2', () => {
    expect(renderRatio(1, 3 * 800 * 512)).toBe(1);
    expect(renderRatio(3, 3 * 800 * 512)).toBe(2);
    expect(renderRatio(0, 800 * 512)).toBe(1);
  });

  it('draws fewer pixels as the parts cover more, but never under a twenty-fifth', () => {
    const some = renderRatio(1, 3000 * 800 * 512);
    expect(some).toBeLessThan(0.3);
    expect(renderRatio(1, 4000 * 800 * 512)).toBeLessThanOrEqual(some);
    expect(renderRatio(1, 1e15)).toBe(0.04);
  });
});

function stackedParts(count: number): Object3D {
  const root = new Object3D();
  const geometry = new BufferGeometry();
  geometry.setAttribute(
    'position',
    new BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0]), 3)
  );
  const material = new MeshStandardMaterial();
  for (let i = 0; i < count; i++) root.add(new Mesh(geometry, material));
  return root;
}

describe('a model of many parts on top of each other', () => {
  it('is drawn with fewer pixels, and one of a few parts in full', () => {
    const many = make();
    many.show(stackedParts(10_000));
    const few = make();
    few.show(stackedParts(3));
    const ratios = FakeRenderer.made.map((drawn) => drawn.pixelRatio);
    expect(ratios.at(-2)).toBeLessThan(0.4);
    expect(ratios.at(-1)).toBe(1);
  });
});
