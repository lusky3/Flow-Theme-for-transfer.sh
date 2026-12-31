import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ModelError } from './model/errors';
import { readMeshInWorker } from './modelRun';

class FakeWorker extends EventTarget {
  static urls: string[] = [];
  terminated = false;
  constructor(url: URL) {
    super();
    FakeWorker.urls.push(String(url));
    workers.push(this);
  }
  postMessage() {}
  terminate() {
    this.terminated = true;
  }
  say(data: unknown) {
    this.dispatchEvent(new MessageEvent('message', { data }));
  }
}

const workers: FakeWorker[] = [];

beforeEach(() => {
  workers.length = 0;
  FakeWorker.urls = [];
  vi.stubGlobal('Worker', FakeWorker);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('readMeshInWorker', () => {
  it('starts the STL worker for an STL and the OBJ worker for an OBJ', () => {
    const controller = new AbortController();
    void readMeshInWorker('stl', new Uint8Array(1), controller.signal).catch(() => {});
    void readMeshInWorker('obj', new Uint8Array(1), controller.signal).catch(() => {});
    expect(FakeWorker.urls[0]).toMatch(/stl\.worker/);
    expect(FakeWorker.urls[1]).toMatch(/obj\.worker/);
    controller.abort();
  });

  it('answers with the model, and stops the worker', async () => {
    const pending = readMeshInWorker('stl', new Uint8Array(1), new AbortController().signal);
    workers[0].say({ ok: true, triangles: 1 });
    await expect(pending).resolves.toMatchObject({ triangles: 1 });
    expect(workers[0].terminated).toBe(true);
  });

  it('fails with the reason the worker gives, as a model error', async () => {
    const pending = readMeshInWorker('obj', new Uint8Array(1), new AbortController().signal);
    workers[0].say({ ok: false, code: 'too-large' });
    const error = await pending.catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ModelError);
    expect(error).toMatchObject({ code: 'too-large' });
  });

  it('stops the worker when the viewer closes', async () => {
    const controller = new AbortController();
    const pending = readMeshInWorker('stl', new Uint8Array(1), controller.signal);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(workers[0].terminated).toBe(true);
  });
});
