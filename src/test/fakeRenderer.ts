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
  /** Every ratio that was set, in order. */
  readonly ratios: number[] = [];
  clear: unknown[] = [];

  /** Milliseconds that drawing takes at a ratio: the time the clock moves on for each drawing. */
  static cost: (ratio: number) => number = () => 0;
  /** The clock `performance.now` reads in tests that time drawings. */
  static clock = 0;

  /** One context for all, so a test can give it the calls of WebGL 2. */
  static readonly gl: Record<string, unknown> = {
    readPixels: () => {},
    RGBA: 6408,
    UNSIGNED_BYTE: 5121,
  };
  readonly gl = FakeRenderer.gl;

  constructor() {
    if (FakeRenderer.failing) throw new Error('Error creating WebGL context.');
    FakeRenderer.made.push(this);
  }

  static reset(): void {
    FakeRenderer.failing = false;
    FakeRenderer.made = [];
    FakeRenderer.cost = () => 0;
    FakeRenderer.clock = 0;
  }

  getContext() {
    return this.gl;
  }

  setPixelRatio(ratio: number): void {
    this.pixelRatio = ratio;
    this.ratios.push(ratio);
  }

  setClearColor(...args: unknown[]): void {
    this.clear = args;
  }

  setSize(width: number, height: number): void {
    this.sizes.push([width, height]);
  }

  render(): void {
    this.rendered.push(this.rendered.length + 1);
    FakeRenderer.clock += FakeRenderer.cost(this.pixelRatio);
  }

  dispose(): void {
    this.disposed = true;
  }

  forceContextLoss(): void {
    this.contextLost = true;
  }
}
