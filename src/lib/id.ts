/**
 * Unique id for UI list keys. `crypto.randomUUID` only exists in secure
 * contexts, so fall back to getRandomValues and finally Math.random.
 */
let fallbackCounter = 0;

export function createId(): string {
  const c = globalThis.crypto;
  if (typeof c?.randomUUID === 'function') return c.randomUUID();
  if (typeof c?.getRandomValues === 'function') {
    const bytes = c.getRandomValues(new Uint8Array(16));
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  fallbackCounter += 1;
  return `${Date.now().toString(16)}-${fallbackCounter.toString(16)}`;
}
