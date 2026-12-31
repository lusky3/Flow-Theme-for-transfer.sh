import { describe, expect, it } from 'vitest';
import {
  ZOOM_IN_LIMIT,
  ZOOM_OUT_LIMIT,
  cameraOffset,
  homeView,
  keyAction,
  rotated,
  zoomed,
} from './orbit';

describe('orbit', () => {
  it('turns around, and stops short of the poles', () => {
    const home = homeView(10);
    expect(rotated(home, 0.5, 0).theta).toBeCloseTo(home.theta + 0.5);
    expect(rotated(home, 0, 100).phi).toBeLessThan(Math.PI);
    expect(rotated(home, 0, -100).phi).toBeGreaterThan(0);
  });

  it('comes closer and goes away within limits of the distance that fits the model', () => {
    const home = homeView(10);
    expect(zoomed(home, 0.5, 10).radius).toBe(5);
    expect(zoomed(home, 1e-9, 10).radius).toBeCloseTo(10 * ZOOM_IN_LIMIT);
    expect(zoomed(home, 1e9, 10).radius).toBeCloseTo(10 * ZOOM_OUT_LIMIT);
    expect(zoomed(home, Number.NaN, 10)).toBe(home);
    expect(zoomed(home, -1, 10)).toBe(home);
  });

  it('puts the camera at the distance asked, with the vertical axis up', () => {
    const [x, y, z] = cameraOffset({ theta: 0, phi: Math.PI / 2, radius: 4 });
    expect([x, y, z].map((n) => Math.round(n * 1000) / 1000)).toEqual([0, 0, 4]);
    const [ux, uy, uz] = cameraOffset(homeView(7));
    expect(Math.hypot(ux, uy, uz)).toBeCloseTo(7);
  });

  it('knows the keys that turn, zoom and reset', () => {
    expect(keyAction('ArrowLeft')).toMatchObject({ kind: 'rotate' });
    expect(keyAction('ArrowDown')).toMatchObject({ kind: 'rotate' });
    expect(keyAction('+')).toMatchObject({ kind: 'zoom', factor: 0.8 });
    expect(keyAction('-')).toMatchObject({ kind: 'zoom' });
    expect(keyAction('0')).toEqual({ kind: 'reset' });
    expect(keyAction('Home')).toEqual({ kind: 'reset' });
    expect(keyAction('a')).toBeNull();
  });
});
