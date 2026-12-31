/** A stand-in for three's `WebGLRenderer`, which needs a graphics card that the test browser does not have. */
export class FakeRenderer {
  /** Set to make the next renderer fail, as it does where WebGL is missing. */
  static failing = false;
  /** Every renderer made since the last reset. */
  static made: FakeRenderer[] = [];

  readonly domElement = document.createElement('canvas');
  readonly rendered: number[] = [];
  readonly sizes: number[][] = [];
  disposed = false;
  contextLost = false;
  pixelRatio = 0;
  clear: unknown[] = [];

  constructor() {
    if (FakeRenderer.failing) throw new Error('Error creating WebGL context.');
    FakeRenderer.made.push(this);
  }

  static reset(): void {
    FakeRenderer.failing = false;
    FakeRenderer.made = [];
  }

  setPixelRatio(ratio: number): void {
    this.pixelRatio = ratio;
  }

  setClearColor(...args: unknown[]): void {
    this.clear = args;
  }

  setSize(width: number, height: number): void {
    this.sizes.push([width, height]);
  }

  render(): void {
    this.rendered.push(this.rendered.length + 1);
  }

  dispose(): void {
    this.disposed = true;
  }

  forceContextLoss(): void {
    this.contextLost = true;
  }
}
