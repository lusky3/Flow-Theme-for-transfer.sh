import {
  Box3,
  BufferAttribute,
  BufferGeometry,
  DirectionalLight,
  DoubleSide,
  Frustum,
  HemisphereLight,
  Material,
  Matrix4,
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
 * nanoseconds there, so this is about a second or less when the parts cover the picture many times over.
 */
const FILL_BUDGET = 5_000_000;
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

/**
 * The longest a picture that stands still may take to draw, as predicted before it is drawn. A model
 * that is still is drawn larger in steps while the prediction stays under this, so that the picture
 * is sharp as soon as it can be, and no single drawing keeps the page busy for much more than a second.
 */
const STILL_BUDGET_MS = 800;
/**
 * The time the pixels of a picture may take to draw (on top of the time that does not depend on the
 * ratio), measured on the picture that stood still, for the model to be moved at that ratio. It is far below what a still picture may take because turning and zooming
 * make drawing slower than the picture that was measured (parts come near and cover the screen).
 */
const MOVING_BUDGET_MS = 25;
/** The model counts as moving until this long after the last turn or zoom. */
const IDLE_MS = 100;
/** The most the ratio grows in one step, so that a time that was measured too short cannot cause a jump. */
const MAX_GROWTH = 4;
/** During a gesture the ratio is lowered only when the estimate asks for this many times less. */
const FAR_TOO_MUCH = 4;
/** A step that would grow the ratio less than this is not worth a drawing. */
const MIN_GROWTH = 1.1;

/** How long a drawing takes at a ratio, as a fixed part and a part that grows with the pixels drawn. */
export interface DrawCost {
  /** Milliseconds that do not depend on the ratio (every part is set up however small it is drawn). */
  readonly fixed: number;
  /** Milliseconds for a ratio of one, which grow with the square of the ratio. */
  readonly pixels: number;
}

export interface Sample {
  readonly ratio: number;
  readonly ms: number;
}

/**
 * What drawing costs, from what was measured. One measurement says how long the whole drawing took
 * and is taken to grow with the pixels; two at different ratios also tell the part that does not.
 */
export function drawCost(samples: readonly Sample[]): DrawCost | null {
  const last = samples.at(-1);
  if (!last) return null;
  const before = samples.at(-2);
  if (before && last.ratio >= before.ratio * MIN_GROWTH && last.ms > before.ms) {
    const pixels = (last.ms - before.ms) / (last.ratio ** 2 - before.ratio ** 2);
    const fixed = Math.max(0, last.ms - pixels * last.ratio ** 2);
    return { fixed, pixels };
  }
  return { fixed: 0, pixels: last.ms / last.ratio ** 2 };
}

/** The largest ratio whose drawing is predicted to take no more than `ms`. */
export function ratioWithin(cost: DrawCost, ms: number): number {
  if (ms <= cost.fixed) return 0;
  return cost.pixels <= 0 ? Infinity : Math.sqrt((ms - cost.fixed) / cost.pixels);
}

/** A ratio close to what the display asks for is what it asks for: one more step would only cost time. */
const snapped = (ratio: number, wanted: number): number => (ratio >= wanted * 0.9 ? wanted : ratio);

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
  /** True from the first turn or zoom of a gesture until the model has been still for `IDLE_MS`. */
  private readonly probe = new Uint8Array(4);
  private moving = false;
  private idleTimer: ReturnType<typeof setTimeout> | undefined;
  private stepTimer: ReturnType<typeof setTimeout> | undefined;
  private pollTimer: ReturnType<typeof setTimeout> | undefined;
  /** Counts the times a settling was cancelled, so that a step that was waiting knows it is out of date. */
  private epoch = 0;
  /** What drawing at the ratios tried since the model last stood still took, newest last. */
  private samples: Sample[] = [];
  /** What drawing cost when the picture last settled, to choose a ratio for the next gesture. */
  private cost: DrawCost | null = null;
  /** The ratio the home view settled at and what it cost to draw, for the next reset. */
  private home: { readonly ratio: number; readonly cost: DrawCost } | null = null;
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
    this.settle(true);
    return { size: [size.x, size.y, size.z] };
  }

  private place(): void {
    const [x, y, z] = cameraOffset(this.view);
    this.camera.position.set(this.center.x + x, this.center.y + y, this.center.z + z);
    this.camera.lookAt(this.center);
    this.camera.updateProjectionMatrix();
  }

  /**
   * A turn, a zoom or a reset. When a gesture starts the ratio is lowered once if drawing would be
   * slow, and it stays as it is until the gesture is over, so the picture does not change size under
   * the hand. Then the picture is made sharp again (see `settle`).
   */
  private moved(reset = false): void {
    this.place();
    this.cancelSteps();
    if (reset || !this.moving) {
      this.moving = true;
      this.setRatio(reset ? this.resetRatio() : this.movingRatio());
    } else if (this.estimatedRatio() * FAR_TOO_MUCH < this.ratio) {
      // deep inside a dense model, where one drawing at this ratio could take seconds
      this.setRatio(this.movingRatio());
    }
    clearTimeout(this.idleTimer);
    // while drawing is slow the next turn arrives late, so the wait grows with the time of a drawing
    const frame = this.cost ? this.cost.fixed + this.cost.pixels * this.ratio ** 2 : 0;
    this.idleTimer = setTimeout(
      () => {
        this.idleTimer = undefined;
        this.moving = false;
        if (this.home && this.isHome() && this.ratio === this.home.ratio) {
          // a reset has drawn the picture that had settled before: there is nothing to try again
          this.cost = this.home.cost;
        } else {
          this.settle(false);
        }
      },
      IDLE_MS + 2 * frame
    );
    this.requestRender();
  }

  private cancelSteps(): void {
    clearTimeout(this.stepTimer);
    this.stepTimer = undefined;
    clearTimeout(this.pollTimer);
    this.pollTimer = undefined;
    this.epoch++;
  }

  private setRatio(next: number): void {
    if (Math.abs(next - this.ratio) < 0.01) return;
    this.ratio = next;
    this.renderer.setPixelRatio(next);
  }

  /** The ratio the display asks for, at most 2. */
  private wantedRatio(): number {
    return Math.min(2, globalThis.devicePixelRatio || 1);
  }

  /**
   * The ratio to move at: the one that was drawn still, lowered when the last measured drawing was too
   * slow for a moving picture, and when the parts on screen cover the picture so many times that
   * drawing would be slow whatever was measured.
   */
  private movingRatio(): number {
    let ratio = Math.min(this.ratio, this.estimatedRatio());
    // the part of a drawing that does not depend on the ratio cannot be saved by lowering it
    if (this.cost) {
      ratio = Math.min(ratio, ratioWithin(this.cost, this.cost.fixed + MOVING_BUDGET_MS));
    }
    return Math.max(LEAST_RATIO, ratio);
  }

  /**
   * The ratio to draw the home view at. A reset is one drawing, not a gesture that has to keep up
   * with a hand, so it may take what a picture that stands still may take: the ratio is kept when
   * the last measured drawing allows it, and the picture does not go soft and sharpen again.
   */
  private resetRatio(): number {
    // the home view was drawn before, at a ratio that was measured to be fast enough
    if (this.home) return Math.min(this.home.ratio, this.wantedRatio());
    if (!this.cost) return this.movingRatio();
    const allowed = ratioWithin(this.cost, STILL_BUDGET_MS);
    return Math.max(LEAST_RATIO, Math.min(this.ratio, this.estimatedRatio(), allowed));
  }

  /**
   * Makes the picture sharp once the model stands still: draws it, times the drawing, and draws it
   * again with more pixels for as long as the time still predicted stays within `STILL_BUDGET_MS`.
   * `first` is the first picture of a model (or after the box changed size), which starts from the
   * estimate of what the parts on screen cost, because nothing has been measured yet.
   */
  private settle(first: boolean): void {
    this.cancelSteps();
    this.samples = [];
    if (first) {
      this.home = null;
      this.setRatio(this.estimatedRatio());
    } else if (this.cost) {
      // The view changed, but what a drawing cost before is known. Zooming in can make drawing several
      // times slower, so start where an eighth of the budget is predicted, and let the steps go on.
      // The estimate knows the new view: it holds the start back when many more parts now cover the picture.
      const start = Math.min(
        this.wantedRatio(),
        this.estimatedRatio(),
        ratioWithin(this.cost, STILL_BUDGET_MS / 8)
      );
      this.setRatio(Math.max(this.ratio, snapped(start, this.wantedRatio())));
    }
    if (!this.model) {
      this.setRatio(this.wantedRatio());
      this.requestRender();
      return;
    }
    this.stepTimer = setTimeout(() => {
      this.step();
    }, 0);
  }

  /** One step of `settle`: a timed drawing, then the ratio of the next one, if there is to be one. */
  private step(): void {
    this.stepTimer = undefined;
    if (this.done || this.moving) return;
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    const epoch = this.epoch;
    void this.drawTimed(epoch).then((ms) => {
      if (ms !== null && epoch === this.epoch) this.stepDone(ms);
    });
  }

  private isHome(): boolean {
    const home = homeView(this.fit);
    const { theta, phi, radius } = this.view;
    return theta === home.theta && phi === home.phi && radius === home.radius;
  }

  private stepDone(ms: number): void {
    this.samples.push({ ratio: this.ratio, ms });
    const cost = drawCost(this.samples);
    this.cost = cost;
    const wanted = this.wantedRatio();
    if (cost && this.isHome()) this.home = { ratio: this.ratio, cost };
    if (!cost || this.ratio >= wanted - 0.01) return;
    const next = Math.min(
      wanted,
      this.ratio * MAX_GROWTH,
      Math.max(ratioWithin(cost, STILL_BUDGET_MS), this.ratio)
    );
    if (next < this.ratio * MIN_GROWTH && next < wanted - 0.01) return;
    // close enough to what the display asks for is what it asks for
    this.setRatio(snapped(next, wanted));
    this.stepTimer = setTimeout(() => {
      this.step();
    }, 0);
  }

  /**
   * Draws and says how many milliseconds the graphics card needed, or null if something else
   * happened first (`epoch` is no longer the current one). Where the browser gives a fence (WebGL 2)
   * the wait is polled, so the page is never blocked while the card works; elsewhere one pixel is
   * read back, which blocks for the time of the drawing. Drawings that were still queued are waited
   * for first, so they are not counted in this one.
   */
  private async drawTimed(epoch: number): Promise<number | null> {
    const gl = this.renderer.getContext();
    const fenced = 'fenceSync' in gl;
    if (fenced) await this.fence(gl, epoch);
    else gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, this.probe);
    if (epoch !== this.epoch || this.done) return null;
    const started = performance.now();
    this.renderer.render(this.scene, this.camera);
    if (fenced) await this.fence(gl, epoch);
    else gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, this.probe);
    return epoch === this.epoch && !this.done ? performance.now() - started : null;
  }

  /** Resolves when the graphics card has done everything that was sent to it so far. */
  private fence(gl: WebGL2RenderingContext, epoch: number): Promise<void> {
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    return new Promise((resolve) => {
      const poll = () => {
        this.pollTimer = undefined;
        const status = sync ? gl.clientWaitSync(sync, 0, 0) : gl.ALREADY_SIGNALED;
        if (status === gl.TIMEOUT_EXPIRED && epoch === this.epoch && !this.done) {
          this.pollTimer = setTimeout(poll, 2);
          return;
        }
        if (sync) gl.deleteSync(sync);
        resolve();
      };
      poll();
    });
  }

  /**
   * How many pixels it is safe to draw for each on screen when nothing has been measured: from how
   * much of the picture the parts that are in view cover from the camera now. A sphere that is near
   * covers the picture and a far one is a dot; parts off screen or behind the camera cost nothing.
   */
  private estimatedRatio(): number {
    const width = Math.max(1, this.host.clientWidth);
    const height = Math.max(1, this.host.clientHeight);
    const area = width * height;
    // how many pixels one unit of radius spans, at a distance of one unit
    const scale = height / 2 / Math.tan((FOV * Math.PI) / 360);
    this.camera.updateMatrixWorld();
    const frustum = new Frustum().setFromProjectionMatrix(
      new Matrix4().multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse)
    );
    const camera = this.camera.position;
    const sphere = new Sphere();
    let fill = 0;
    for (let i = 0; i + 3 < this.spheres.length; i += 4) {
      sphere.center.set(this.spheres[i], this.spheres[i + 1], this.spheres[i + 2]);
      sphere.radius = this.spheres[i + 3];
      if (!frustum.intersectsSphere(sphere)) continue;
      const distance = sphere.center.distanceTo(camera);
      const radius = (sphere.radius * scale) / Math.max(distance, sphere.radius, 1e-9);
      fill += Math.min(area, Math.PI * radius * radius);
    }
    return renderRatio(globalThis.devicePixelRatio, fill);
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
    this.moved();
  }

  zoomBy(factor: number): void {
    this.view = zoomed(this.view, factor, this.fit);
    this.moved();
  }

  reset(): void {
    this.view = homeView(this.fit);
    this.moved(true);
  }

  private resize(): void {
    if (this.done) return;
    const width = Math.max(1, this.host.clientWidth);
    const height = Math.max(1, this.host.clientHeight);
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.requestRender();
    // a gesture goes on at its own ratio; any other change of size starts the picture over
    if (!this.moving) this.settle(true);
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
    clearTimeout(this.idleTimer);
    this.cancelSteps();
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
