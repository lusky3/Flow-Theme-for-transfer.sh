import { afterEach, describe, expect, it, vi } from 'vitest';
import { HeifLoadError } from '../lib/photo';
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
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: true, arrayBuffer: () => Promise.resolve(wasm) })
    );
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

  async function loadFailure(setup: () => void): Promise<unknown> {
    setup();
    let caught: unknown;
    decodePhoto.mockImplementation(async (_job: PhotoJob, load: Loader) => {
      try {
        await load(JOB);
      } catch (error) {
        caught = error;
      }
      return { ok: false };
    });
    const worker = await start();
    worker.handler({ data: JOB });
    await vi.waitFor(() => {
      expect(caught).toBeDefined();
    });
    worker.restore();
    return caught;
  }

  it('names a WASM request that answers with an error as a load failure', async () => {
    const caught = await loadFailure(() => {
      vi.stubGlobal('importScripts', () => undefined);
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 404 }));
    });
    expect(caught).toBeInstanceOf(HeifLoadError);
  });

  it('names a script that cannot be fetched as a load failure', async () => {
    const caught = await loadFailure(() => {
      vi.stubGlobal('importScripts', () => {
        throw new Error('network');
      });
    });
    expect(caught).toBeInstanceOf(HeifLoadError);
  });

  it('names a WASM request that fails as a load failure', async () => {
    const caught = await loadFailure(() => {
      vi.stubGlobal('importScripts', () => undefined);
      vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    });
    expect(caught).toBeInstanceOf(HeifLoadError);
  });
});

describe('the inflate library of utif2', () => {
  it('is on the worker scope when the worker script is evaluated, before utif2 is', async () => {
    Reflect.deleteProperty(globalThis, 'pako');
    vi.resetModules();
    await import('./photo.worker');
    const pako = (globalThis as unknown as { pako?: { inflateRaw?: unknown } }).pako;
    expect(typeof pako?.inflateRaw).toBe('function');
  });
});
