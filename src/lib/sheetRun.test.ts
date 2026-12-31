import { afterEach, describe, expect, it, vi } from 'vitest';
import { readInWorker } from './sheetRun';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('readInWorker', () => {
  it('starts the Excel worker from a file next to the page, not from another site', () => {
    const urls: string[] = [];
    class Spy extends EventTarget {
      constructor(url: URL) {
        super();
        urls.push(String(url));
      }
      postMessage() {}
      terminate() {}
    }
    vi.stubGlobal('Worker', Spy);
    void readInWorker(new Uint8Array(1), new AbortController().signal).catch(() => undefined);
    expect(urls[0]).toMatch(/\/workers\/sheet\.worker\.ts/);
  });
});
