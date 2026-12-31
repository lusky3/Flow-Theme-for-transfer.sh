import {
  Box3,
  BufferAttribute,
  BufferGeometry,
  DirectionalLight,
  DoubleSide,
  HemisphereLight,
  Material,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  PerspectiveCamera,
  Scene,
  Sphere,
  Texture,
  Vector3,
  WebGLRenderer,
} from 'three';
import { ModelError } from './errors';
import type { MeshData } from './mesh';
import { cameraOffset, homeView, rotated, zoomed, type OrbitView } from './orbit';

/** The field of view of the camera, in degrees. */
const FOV = 40;
/** A turn of the whole width of the picture is this many radians. */
const TURN_PER_WIDTH = Math.PI * 2;

/**
 * Pixels that one picture may ask of the graphics card, counting every part on top of every other.
 * Parts that lie over each other are slow to draw because each one paints the pixels it covers again,
 * not because of how many there are: measured on a software renderer in Chromium, a part that covers
 * the picture costs about as much as ten that are spread out. A pixel of a part costs about 90
 * nanoseconds there, so this is under a second when the parts cover the picture many times over.
 */
const FILL_BUDGET = 8_000_000;
/** The picture is never drawn with fewer pixels than this fraction of its size, in each direction. */
const LEAST_RATIO = 0.04;

/**
 * How many pixels to draw for each pixel on screen: the ratio of the display (at most 2), lowered
 * when the parts would cover the picture so many times that it would take long to draw at that size,
 * as thousands of parts that lie over each other do. `fill` is the sum of the screen area of the
 * parts. A model whose parts add up to a few pictures is drawn in full.
 */
export function renderRatio(deviceRatio: number, fill: number): number {
  const wanted = Math.min(2, deviceRatio || 1);
  const affordable = Math.sqrt(FILL_BUDGET / Math.max(1, fill));
  return Math.max(LEAST_RATIO, Math.min(wanted, affordable));
}

/** The sphere around each part of a model, in the scene: its centre and its radius, four numbers a part. */
export function partSpheres(model: Object3D): Float32Array {
  const found: number[] = [];
  const sphere = new Sphere();
  model.updateWorldMatrix(true, true);
  model.traverse((child) => {
    if (!(child instanceof Mesh)) return;
    const geometry = child.geometry as BufferGeometry;
    if (!geometry.boundingSphere) geometry.computeBoundingSphere();
    if (!geometry.boundingSphere) return;
    sphere.copy(geometry.boundingSphere).applyMatrix4(child.matrixWorld);
    found.push(sphere.center.x, sphere.center.y, sphere.center.z, sphere.radius);
  });
  return Float32Array.from(found);
}

export interface SceneHooks {
  /** The browser took the 3D graphics away (many tabs, a driver reset). */
  readonly onLost: () => void;
}

/** What is known about the model once it is on screen. */
export interface ModelInfo {
  readonly size: readonly [number, number, number];
}

/** The model of an STL or OBJ file, in a neutral grey that shows its shape. */
export function meshObject(mesh: MeshData): Mesh {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(mesh.positions, 3));
  geometry.setAttribute('normal', new BufferAttribute(mesh.normals, 3));
  const material = new MeshStandardMaterial({
    color: 0xb9bec7,
    roughness: 0.65,
    metalness: 0.05,
    side: DoubleSide,
  });
  return new Mesh(geometry, material);
}

function isTexture(value: unknown): value is Texture {
  return value instanceof Texture;
}

function disposeMaterial(material: Material): void {
  for (const value of Object.values(material)) {
    if (!isTexture(value)) continue;
    // a picture that was decoded by the browser holds memory until it is closed
    (value.source.data as { close?: () => void } | null)?.close?.();
    value.dispose();
  }
  material.dispose();
}

/** Frees the geometry, materials and textures of everything under `root`. */
export function disposeObject(root: Object3D): void {
  root.traverse((child) => {
    if (!(child instanceof Mesh)) return;
    (child.geometry as BufferGeometry).dispose();
    const materials = Array.isArray(child.material) ? child.material : [child.material];
    for (const material of materials as Material[]) disposeMaterial(material);
  });
}

/**
 * The picture of one model: a WebGL canvas in `host`, lit with neutral light, turned and zoomed from
 * code. It draws only when asked to (`requestRender`), never in a loop, and `dispose` frees
 * everything on the graphics card.
 */
export class ModelScene {
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(FOV, 1, 0.1, 100);
  private readonly center = new Vector3();
  private view: OrbitView = homeView(1);
  private fit = 1;
  private ratio = Math.min(2, globalThis.devicePixelRatio || 1);
  /** Where each part is and how far it reaches, four numbers each: its sphere in the scene. */
  private spheres: Float32Array = new Float32Array(0);
  private model: Object3D | null = null;
  private frame = 0;
  private done = false;
  private readonly resizer: () => void;
  private readonly stopObserving: () => void;
  private readonly lost: (event: Event) => void;

  constructor(
    private readonly host: HTMLElement,
    private readonly hooks: SceneHooks
  ) {
    try {
      this.renderer = new WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      throw new ModelError('no-webgl', 'no WebGL');
    }
    this.renderer.setPixelRatio(this.ratio);
    this.renderer.setClearColor(0x000000, 0);
    const canvas = this.renderer.domElement;
    canvas.setAttribute('aria-hidden', 'true');
    canvas.style.cssText = 'display:block;width:100%;height:100%;touch-action:pan-y';
    host.append(canvas);
    this.lost = (event) => {
      event.preventDefault();
      this.hooks.onLost();
    };
    canvas.addEventListener('webglcontextlost', this.lost);
    this.scene.add(new HemisphereLight(0xffffff, 0x8a8f99, 1.4));
    const key = new DirectionalLight(0xffffff, 1.8);
    key.position.set(1, 1.5, 2);
    // the light travels with the camera, so the side you look at is always lit
    this.camera.add(key);
    this.scene.add(this.camera);
    this.resizer = () => {
      this.resize();
    };
    this.stopObserving = this.observe();
    this.resize();
  }

  private observe(): () => void {
    if (typeof ResizeObserver === 'function') {
      const observer = new ResizeObserver(this.resizer);
      observer.observe(this.host);
      return () => {
        observer.disconnect();
      };
    }
    globalThis.addEventListener('resize', this.resizer);
    return () => {
      globalThis.removeEventListener('resize', this.resizer);
    };
  }

  /** Puts a model on screen, fitted to the view, and says how big it is. */
  show(model: Object3D): ModelInfo {
    this.model = model;
    this.scene.add(model);
    this.spheres = partSpheres(model);
    const box = new Box3().setFromObject(model);
    const size = box.getSize(new Vector3());
    box.getCenter(this.center);
    const radius = Math.max(box.getBoundingSphere(new Sphere()).radius, 1e-6);
    this.fit = radius / Math.sin((FOV * Math.PI) / 360);
    this.camera.near = this.fit / 100;
    this.camera.far = this.fit * 20;
    this.view = homeView(this.fit);
    this.place();
    return { size: [size.x, size.y, size.z] };
  }

  private place(): void {
    const [x, y, z] = cameraOffset(this.view);
    this.camera.position.set(this.center.x + x, this.center.y + y, this.center.z + z);
    this.camera.lookAt(this.center);
    this.camera.updateProjectionMatrix();
    this.adjustRatio();
    this.requestRender();
  }

  /**
   * Sets how many pixels are drawn for each on screen, from how much of the picture the parts cover
   * as seen from the camera now: a sphere that is near covers the picture, and a far one a dot.
   */
  private adjustRatio(): void {
    const width = Math.max(1, this.host.clientWidth);
    const height = Math.max(1, this.host.clientHeight);
    const area = width * height;
    // how many pixels one unit of radius spans, at a distance of one unit
    const scale = height / 2 / Math.tan((FOV * Math.PI) / 360);
    const camera = this.camera.position;
    let fill = 0;
    for (let i = 0; i + 3 < this.spheres.length; i += 4) {
      const distance = Math.hypot(
        this.spheres[i] - camera.x,
        this.spheres[i + 1] - camera.y,
        this.spheres[i + 2] - camera.z
      );
      const radius = (this.spheres[i + 3] * scale) / Math.max(distance, this.spheres[i + 3], 1e-9);
      fill += Math.min(area, Math.PI * radius * radius);
    }
    const next = renderRatio(globalThis.devicePixelRatio, fill);
    if (Math.abs(next - this.ratio) < 0.02) return;
    this.ratio = next;
    this.renderer.setPixelRatio(next);
  }

  /** Turns the model by pixels dragged across and down the picture. */
  rotatePixels(dx: number, dy: number): void {
    const height = Math.max(1, this.host.clientHeight);
    const width = Math.max(1, this.host.clientWidth);
    // moving the pointer to the right turns the model to the right, so the camera goes the other way
    this.rotateBy((-dx / width) * TURN_PER_WIDTH, (-dy / height) * Math.PI);
  }

  rotateBy(dTheta: number, dPhi: number): void {
    this.view = rotated(this.view, dTheta, dPhi);
    this.place();
  }

  zoomBy(factor: number): void {
    this.view = zoomed(this.view, factor, this.fit);
    this.place();
  }

  reset(): void {
    this.view = homeView(this.fit);
    this.place();
  }

  private resize(): void {
    if (this.done) return;
    const width = Math.max(1, this.host.clientWidth);
    const height = Math.max(1, this.host.clientHeight);
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.adjustRatio();
    this.requestRender();
  }

  /** Draws once, soon. Several requests before then are one drawing. */
  requestRender(): void {
    if (this.done || this.frame !== 0) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      if (!this.done) this.renderer.render(this.scene, this.camera);
    });
  }

  /** Stops, and frees everything of the model and of the graphics context. */
  dispose(): void {
    if (this.done) return;
    this.done = true;
    cancelAnimationFrame(this.frame);
    this.stopObserving();
    const canvas = this.renderer.domElement;
    canvas.removeEventListener('webglcontextlost', this.lost);
    if (this.model) {
      this.scene.remove(this.model);
      disposeObject(this.model);
    }
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    canvas.remove();
  }
}
