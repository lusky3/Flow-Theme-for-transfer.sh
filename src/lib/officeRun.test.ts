import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OFFICE_TIMEOUT_MS } from './office/office';
import { runInWorker } from './officeRun';

class FakeWorker extends EventTarget {
  terminated = false;
  posted: { data: Uint8Array; transfer: unknown[] } | null = null;
  postMessage(data: Uint8Array, transfer: unknown[]) {
    this.posted = { data, transfer };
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

type Reply = { ok: true; value: number } | { ok: false; code: 'damaged' | 'password' };

const bytes = new Uint8Array([1, 2, 3]);
let worker: FakeWorker;
let starts = 0;
const start = () => {
  starts++;
  worker = new FakeWorker();
  return worker as unknown as Worker;
};
const failing = (): Worker => {
  throw new Error('no workers here');
};
const run = (signal = new AbortController().signal) => runInWorker<Reply>(start, bytes, signal);

beforeEach(() => {
  starts = 0;
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('runInWorker', () => {
  it('sends a copy of the bytes and stops the worker after the answer', async () => {
    const pending = run();
    expect(worker.posted?.data).not.toBe(bytes);
    expect([...(worker.posted?.data ?? [])]).toEqual([1, 2, 3]);
    expect(worker.posted?.transfer).toHaveLength(1);
    expect([...bytes]).toEqual([1, 2, 3]);
    worker.say({ ok: true, value: 7 });
    await expect(pending).resolves.toEqual({ ok: true, value: 7 });
    expect(worker.terminated).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('rejects with the reason the worker gives, and stops it', async () => {
    const pending = run();
    worker.say({ ok: false, code: 'password' });
    await expect(pending).rejects.toMatchObject({ code: 'password' });
    expect(worker.terminated).toBe(true);
  });

  it('says the viewer could not be loaded when the worker fails, not that the file is bad', async () => {
    const pending = run();
    worker.fail();
    await expect(pending).rejects.toMatchObject({ code: 'unavailable' });
    expect(worker.terminated).toBe(true);
  });

  it('says the browser cannot do it when no worker can be started', async () => {
    await expect(
      runInWorker<Reply>(failing, bytes, new AbortController().signal)
    ).rejects.toMatchObject({
      code: 'unsupported',
    });
  });

  it('stops the worker after 20 seconds', async () => {
    const caught = run().catch((error: unknown) => error);
    vi.advanceTimersByTime(OFFICE_TIMEOUT_MS - 1);
    expect(worker.terminated).toBe(false);
    vi.advanceTimersByTime(1);
    expect(await caught).toMatchObject({ code: 'timeout' });
    expect(worker.terminated).toBe(true);
  });

  it('stops the worker when the viewer goes away', async () => {
    const controller = new AbortController();
    const caught = run(controller.signal).catch((error: unknown) => error);
    controller.abort();
    expect(await caught).toMatchObject({ name: 'AbortError' });
    expect(worker.terminated).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('starts no worker when the viewer is already gone', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(run(controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(starts).toBe(0);
  });
});
