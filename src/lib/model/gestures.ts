/** What a gesture on the picture asks for. */
export interface GestureTarget {
  /** Turn by this many pixels across and down. */
  rotate(dx: number, dy: number): void;
  /** Come closer (below 1) or go further away by this factor. */
  zoom(factor: number): void;
}

const WHEEL_STEP = 0.0015;

/**
 * Turns pointer and wheel events on an element into rotating and zooming: one pointer drags, two
 * pointers pinch, the wheel zooms. A finger that drags up or down is left to the browser, which
 * scrolls the page (the element says `touch-action: pan-y`), so a phone can still scroll past the
 * model. Returns a function that removes the listeners.
 */
export function attachGestures(element: HTMLElement, target: GestureTarget): () => void {
  const pointers = new Map<number, { x: number; y: number }>();
  let pinch = 0;
  const spread = () => {
    const [a, b] = [...pointers.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  const down = (event: PointerEvent) => {
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (event.pointerType === 'mouse') element.setPointerCapture?.(event.pointerId);
    pinch = pointers.size === 2 ? spread() : 0;
  };
  const move = (event: PointerEvent) => {
    const last = pointers.get(event.pointerId);
    if (!last) return;
    const now = { x: event.clientX, y: event.clientY };
    pointers.set(event.pointerId, now);
    if (pointers.size === 1) {
      target.rotate(now.x - last.x, now.y - last.y);
    } else if (pointers.size === 2) {
      const next = spread();
      if (pinch > 0 && next > 0) target.zoom(pinch / next);
      pinch = next;
    }
  };
  const up = (event: PointerEvent) => {
    pointers.delete(event.pointerId);
    pinch = pointers.size === 2 ? spread() : 0;
  };
  const wheel = (event: WheelEvent) => {
    event.preventDefault();
    target.zoom(Math.exp(event.deltaY * WHEEL_STEP));
  };
  element.addEventListener('pointerdown', down);
  element.addEventListener('pointermove', move);
  element.addEventListener('pointerup', up);
  element.addEventListener('pointercancel', up);
  element.addEventListener('wheel', wheel, { passive: false });
  return () => {
    element.removeEventListener('pointerdown', down);
    element.removeEventListener('pointermove', move);
    element.removeEventListener('pointerup', up);
    element.removeEventListener('pointercancel', up);
    element.removeEventListener('wheel', wheel);
  };
}
