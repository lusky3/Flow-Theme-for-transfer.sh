import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DECODE_TIMEOUT_MS, PhotoError } from './photo';
import { decodeInWorker } from './photoRun';

class FakeWorker extends EventTarget {
  static all: FakeWorker[] = [];
  static failToStart = false;
  terminated = false;
  posted: { job: Record<string, unknown>; transfer: unknown[] } | null = null;
  constructor(readonly url: unknown) {
    super();
    if (FakeWorker.failToStart) throw new Error('no workers here');
    FakeWorker.all.push(this);
  }
  postMessage(job: Record<string, unknown>, transfer: unknown[]) {
    this.posted = { job, transfer };
  }
  terminate() {
    this.terminated = true;
  }
  say(data: unknown) {
    this.dispatchEvent(new MessageEvent('message', { data }));
  }
  fail() {
    this.dispatchEvent(new Event('error'));
  }
}

const bytes = new Uint8Array([1, 2, 3]);

beforeEach(() => {
  FakeWorker.all = [];
  FakeWorker.failToStart = false;
  vi.stubGlobal('Worker', FakeWorker);
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const lastWorker = () => FakeWorker.all[FakeWorker.all.length - 1];

describe('decodeInWorker', () => {
  it('sends a copy of the bytes with relative library files, and stops the worker after the answer', async () => {
    const pending = decodeInWorker('heic', bytes, new AbortController().signal);
    const worker = lastWorker();
    const job = worker.posted?.job as Record<string, string | number | Uint8Array>;
    expect(job.format).toBe('heic');
    expect(job.bytes).not.toBe(bytes);
    expect(Array.from(job.bytes as Uint8Array)).toEqual([1, 2, 3]);
    expect(worker.posted?.transfer).toHaveLength(1);
    expect(String(job.libheifUrl)).toMatch(/\/libheif\/libheif\.js$/);
    expect(String(job.wasmUrl)).toMatch(/\/libheif\/libheif\.wasm$/);
    expect(job.maxPixels).toBe(50_000_000);
    const blob = new Blob(['x']);
    worker.say({ ok: true, blob, width: 4, height: 3 });
    await expect(pending).resolves.toMatchObject({ blob, width: 4, height: 3 });
    expect(worker.terminated).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('rejects with the reason the worker gives, and stops it', async () => {
    const pending = decodeInWorker('tiff', bytes, new AbortController().signal);
    lastWorker().say({ ok: false, code: 'too-large', pixels: 9 });
    await expect(pending).rejects.toMatchObject({ code: 'too-large', pixels: 9 });
    expect(lastWorker().terminated).toBe(true);
  });

  it('stops a worker that fails or cannot start', async () => {
    const failing = decodeInWorker('tiff', bytes, new AbortController().signal);
    lastWorker().fail();
    // a script that fails to load (aborted request, 404) fires `error` too: the viewer is missing
    await expect(failing).rejects.toMatchObject({ code: 'unavailable' });
    expect(lastWorker().terminated).toBe(true);
    FakeWorker.failToStart = true;
    await expect(
      decodeInWorker('tiff', bytes, new AbortController().signal)
    ).rejects.toBeInstanceOf(PhotoError);
  });

  it('stops the worker after 20 seconds', async () => {
    const pending = decodeInWorker('heic', bytes, new AbortController().signal);
    const caught = pending.catch((error: unknown) => error);
    vi.advanceTimersByTime(DECODE_TIMEOUT_MS - 1);
    expect(lastWorker().terminated).toBe(false);
    vi.advanceTimersByTime(1);
    expect(await caught).toMatchObject({ code: 'timeout' });
    expect(lastWorker().terminated).toBe(true);
  });

  it('stops the worker when the viewer goes away', async () => {
    const controller = new AbortController();
    const caught = decodeInWorker('heic', bytes, controller.signal).catch(
      (error: unknown) => error
    );
    controller.abort();
    expect(await caught).toMatchObject({ name: 'AbortError' });
    expect(lastWorker().terminated).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not start a worker when the viewer is already gone', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(decodeInWorker('heic', bytes, controller.signal)).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(FakeWorker.all).toHaveLength(0);
  });

  it('uses the smaller limits on a phone', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    void decodeInWorker('heic', bytes, new AbortController().signal).catch(() => undefined);
    expect(lastWorker().posted?.job).toMatchObject({ maxPixels: 25_000_000, maxSide: 2048 });
  });
});
