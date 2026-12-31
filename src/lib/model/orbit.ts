/** Where the camera is, as angles around the model and a distance from its middle. */
export interface OrbitView {
  /** Turn around the vertical axis, in radians. */
  readonly theta: number;
  /** Angle down from straight above, in radians, kept between the poles. */
  readonly phi: number;
  readonly radius: number;
}

const POLE_MARGIN = 0.05;
/** How far the camera may come in and go out, as a share of the distance that fits the model. */
export const ZOOM_IN_LIMIT = 0.1;
export const ZOOM_OUT_LIMIT = 8;
/** The view a model starts in, and that Reset returns to, for a model that fits at `radius`. */
export const homeView = (radius: number): OrbitView => ({ theta: 0.6, phi: 1.15, radius });

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** The view after turning by `dTheta` and `dPhi`. */
export function rotated(view: OrbitView, dTheta: number, dPhi: number): OrbitView {
  return {
    ...view,
    theta: view.theta + dTheta,
    phi: clamp(view.phi + dPhi, POLE_MARGIN, Math.PI - POLE_MARGIN),
  };
}

/** The view after moving the camera by `factor` of its distance (below 1 comes closer), within the limits. */
export function zoomed(view: OrbitView, factor: number, fit: number): OrbitView {
  if (!Number.isFinite(factor) || factor <= 0) return view;
  return {
    ...view,
    radius: clamp(view.radius * factor, fit * ZOOM_IN_LIMIT, fit * ZOOM_OUT_LIMIT),
  };
}

/** The camera position that looks at the middle from this view, with the vertical axis up. */
export function cameraOffset(view: OrbitView): readonly [number, number, number] {
  const flat = view.radius * Math.sin(view.phi);
  return [
    flat * Math.sin(view.theta),
    view.radius * Math.cos(view.phi),
    flat * Math.cos(view.theta),
  ];
}

/** What a key does to the view, or null for a key that is not one of them. */
export type KeyAction =
  | { readonly kind: 'rotate'; readonly dTheta: number; readonly dPhi: number }
  | { readonly kind: 'zoom'; readonly factor: number }
  | { readonly kind: 'reset' };

const STEP = Math.PI / 12;
const ZOOM_STEP = 0.8;

const KEYS = new Map<string, KeyAction>([
  ['ArrowLeft', { kind: 'rotate', dTheta: -STEP, dPhi: 0 }],
  ['ArrowRight', { kind: 'rotate', dTheta: STEP, dPhi: 0 }],
  ['ArrowUp', { kind: 'rotate', dTheta: 0, dPhi: -STEP }],
  ['ArrowDown', { kind: 'rotate', dTheta: 0, dPhi: STEP }],
  ['+', { kind: 'zoom', factor: ZOOM_STEP }],
  ['=', { kind: 'zoom', factor: ZOOM_STEP }],
  ['-', { kind: 'zoom', factor: 1 / ZOOM_STEP }],
  ['_', { kind: 'zoom', factor: 1 / ZOOM_STEP }],
  ['0', { kind: 'reset' }],
  ['Home', { kind: 'reset' }],
]);

export const keyAction = (key: string): KeyAction | null => KEYS.get(key) ?? null;
