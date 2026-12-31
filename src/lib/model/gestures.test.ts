import { describe, expect, it, vi } from 'vitest';
import { attachGestures } from './gestures';

function pointer(type: string, id: number, x: number, y: number, kind = 'touch'): Event {
  const event = new MouseEvent(type, { clientX: x, clientY: y, bubbles: true });
  Object.assign(event, { pointerId: id, pointerType: kind });
  return event;
}

function setup() {
  const element = document.createElement('div');
  element.setPointerCapture = vi.fn();
  const target = { rotate: vi.fn(), zoom: vi.fn() };
  const stop = attachGestures(element, target);
  return { element, target, stop };
}

describe('attachGestures', () => {
  it('turns the model with one pointer, by what it moved', () => {
    const { element, target } = setup();
    element.dispatchEvent(pointer('pointerdown', 1, 10, 10));
    element.dispatchEvent(pointer('pointermove', 1, 25, 5));
    expect(target.rotate).toHaveBeenCalledWith(15, -5);
    element.dispatchEvent(pointer('pointerup', 1, 25, 5));
    element.dispatchEvent(pointer('pointermove', 1, 40, 5));
    expect(target.rotate).toHaveBeenCalledTimes(1);
  });

  it('captures the mouse so a drag can leave the picture', () => {
    const { element } = setup();
    element.dispatchEvent(pointer('pointerdown', 1, 0, 0, 'mouse'));
    expect(element.setPointerCapture).toHaveBeenCalledWith(1);
  });

  it('zooms with two pointers: spreading comes closer, pinching goes away', () => {
    const { element, target } = setup();
    element.dispatchEvent(pointer('pointerdown', 1, 0, 0));
    element.dispatchEvent(pointer('pointerdown', 2, 100, 0));
    element.dispatchEvent(pointer('pointermove', 2, 200, 0));
    expect(target.zoom).toHaveBeenLastCalledWith(0.5);
    element.dispatchEvent(pointer('pointermove', 2, 100, 0));
    expect(target.zoom).toHaveBeenLastCalledWith(2);
    expect(target.rotate).not.toHaveBeenCalled();
  });

  it('goes back to turning when one of two pointers is lifted, and ignores a third', () => {
    const { element, target } = setup();
    element.dispatchEvent(pointer('pointerdown', 1, 0, 0));
    element.dispatchEvent(pointer('pointerdown', 2, 100, 0));
    element.dispatchEvent(pointer('pointerdown', 3, 50, 50));
    element.dispatchEvent(pointer('pointermove', 3, 60, 60));
    expect(target.rotate).not.toHaveBeenCalled();
    expect(target.zoom).not.toHaveBeenCalled();
    element.dispatchEvent(pointer('pointercancel', 3, 60, 60));
    element.dispatchEvent(pointer('pointerup', 2, 100, 0));
    element.dispatchEvent(pointer('pointermove', 1, 5, 5));
    expect(target.rotate).toHaveBeenCalledWith(5, 5);
  });

  it('does not zoom when the two pointers are on the same spot', () => {
    const { element, target } = setup();
    element.dispatchEvent(pointer('pointerdown', 1, 10, 10));
    element.dispatchEvent(pointer('pointerdown', 2, 10, 10));
    element.dispatchEvent(pointer('pointermove', 2, 10, 10));
    expect(target.zoom).not.toHaveBeenCalled();
  });

  it('ignores a pointer it has not seen go down', () => {
    const { element, target } = setup();
    element.dispatchEvent(pointer('pointermove', 9, 5, 5));
    expect(target.rotate).not.toHaveBeenCalled();
  });

  it('zooms with the wheel and keeps the page from scrolling then', () => {
    const { element, target } = setup();
    const down = new WheelEvent('wheel', { deltaY: 100, cancelable: true });
    element.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
    expect(target.zoom.mock.calls[0][0]).toBeGreaterThan(1);
    element.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, cancelable: true }));
    expect(target.zoom.mock.calls[1][0]).toBeLessThan(1);
  });

  it('removes its listeners', () => {
    const { element, target, stop } = setup();
    stop();
    element.dispatchEvent(pointer('pointerdown', 1, 0, 0));
    element.dispatchEvent(pointer('pointermove', 1, 9, 9));
    element.dispatchEvent(new WheelEvent('wheel', { deltaY: 1 }));
    expect(target.rotate).not.toHaveBeenCalled();
    expect(target.zoom).not.toHaveBeenCalled();
  });
});
