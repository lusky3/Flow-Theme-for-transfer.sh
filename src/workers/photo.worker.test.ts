import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PhotoJob } from '../lib/photoCodec';

const decodePhoto = vi.fn();
vi.mock('../lib/photoCodec', () => ({ decodePhoto: (...args: unknown[]) => decodePhoto(...args) }));

type Loader = Parameters<typeof import('../lib/photoCodec').decodePhoto>[1];

const JOB = {
  libheifUrl: 'http://x/scripts/libheif/libheif.js',
  wasmUrl: 'http://x/w.wasm',
} as PhotoJob;

afterEach(() => {
  vi.unstubAllGlobals();
  decodePhoto.mockReset();
});

async function start() {
  const posted: unknown[] = [];
  const scope = globalThis as unknown as Record<string, unknown>;
  const original = scope.postMessage;
  scope.postMessage = (message: unknown) => posted.push(message);
  await import('./photo.worker');
  return {
    posted,
    handler: (event: { data: PhotoJob }) => {
      globalThis.dispatchEvent(new MessageEvent('message', { data: event.data }));
    },
    restore: () => {
      scope.postMessage = original;
    },
  };
}

describe('the photo worker', () => {
  it('answers a job with what the codec says', async () => {
    decodePhoto.mockResolvedValue({ ok: false, code: 'damaged', pixels: 0 });
    const worker = await start();
    worker.handler({ data: JOB });
    await vi.waitFor(() => {
      expect(worker.posted).toEqual([{ ok: false, code: 'damaged', pixels: 0 }]);
    });
    worker.restore();
  });

  it('loads libheif from its own file, with the WASM as bytes, only when asked', async () => {
    const scripts: string[] = [];
    vi.stubGlobal('importScripts', (url: string) => scripts.push(url));
    const wasm = new ArrayBuffer(4);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ arrayBuffer: () => Promise.resolve(wasm) }));
    const factory = vi.fn().mockResolvedValue({ ready: true });
    vi.stubGlobal('libheif', factory);
    decodePhoto.mockImplementation(async (_job: PhotoJob, load: Loader) => {
      await load(JOB);
      return { ok: true };
    });
    const worker = await start();
    expect(scripts).toEqual([]);
    worker.handler({ data: JOB });
    await vi.waitFor(() => {
      expect(factory).toHaveBeenCalledWith({ wasmBinary: wasm });
    });
    expect(scripts).toEqual([JOB.libheifUrl]);
    expect(fetch).toHaveBeenCalledWith(JOB.wasmUrl);
    worker.restore();
  });
});
