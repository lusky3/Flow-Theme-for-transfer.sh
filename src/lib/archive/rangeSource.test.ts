import { afterEach, describe, expect, it, vi } from 'vitest';
import { memorySource, rangeSource } from './rangeSource';
import { HttpStatusError } from './types';

const FILE = Uint8Array.from({ length: 1000 }, (_, i) => i % 256);

/** A server that answers like transfer.sh: 206 for a range inside the file, 200 with everything otherwise. */
function serve() {
  const requests: string[] = [];
  const spy = vi.spyOn(globalThis, 'fetch').mockImplementation((_url, init) => {
    const range = new Headers(init?.headers).get('Range') ?? '';
    requests.push(range);
    const match = /^bytes=(\d+)-(\d+)$/.exec(range);
    if (!match || Number(match[2]) >= FILE.length) {
      return Promise.resolve(new Response(FILE, { status: 200 }));
    }
    return Promise.resolve(
      new Response(FILE.slice(Number(match[1]), Number(match[2]) + 1), { status: 206 })
    );
  });
  return { requests, spy };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('rangeSource', () => {
  it('asks for exactly the bytes it needs, inside the file', async () => {
    const { requests } = serve();
    const source = rangeSource('/f', FILE.length, new AbortController().signal);
    expect(Array.from(await source.read(10, 14))).toEqual([10, 11, 12, 13]);
    expect(requests).toEqual(['bytes=10-13']);
    expect(source.size).toBe(1000);
  });

  it('stops a request that comes back as 200 at once, instead of reading the file', async () => {
    serve();
    let aborted = false;
    vi.spyOn(globalThis, 'fetch').mockImplementation((_url, init) => {
      init?.signal?.addEventListener('abort', () => {
        aborted = true;
      });
      return Promise.resolve(new Response(FILE, { status: 200 }));
    });
    const source = rangeSource('/f', 1000, new AbortController().signal);
    await expect(source.read(0, 100)).rejects.toThrow(/partial/);
    expect(aborted).toBe(true);
  });

  it('reports the status of a failed request', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('', { status: 404 }));
    const source = rangeSource('/f', 1000, new AbortController().signal);
    await expect(source.read(0, 10)).rejects.toMatchObject({ status: 404 });
    await expect(source.read(0, 10)).rejects.toBeInstanceOf(HttpStatusError);
  });

  it('refuses a part of another size than asked for', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(new Uint8Array(3), { status: 206 })
    );
    await expect(rangeSource('/f', 1000, new AbortController().signal).read(0, 10)).rejects.toThrow(
      /different part/
    );
  });

  it('cancels its request when the caller does', async () => {
    let seen: AbortSignal | undefined;
    vi.spyOn(globalThis, 'fetch').mockImplementation((_url, init) => {
      seen = init?.signal ?? undefined;
      return new Promise(() => undefined);
    });
    const controller = new AbortController();
    void rangeSource('/f', 1000, controller.signal).read(0, 10);
    controller.abort();
    expect(seen?.aborted).toBe(true);
  });

  it('stops a body that stalls after the headers when the caller aborts', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((_url, init) => {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          init?.signal?.addEventListener('abort', () => {
            controller.error(new DOMException('aborted', 'AbortError'));
          });
        },
      });
      return Promise.resolve(new Response(body, { status: 206 }));
    });
    const controller = new AbortController();
    const reading = rangeSource('/f', 1000, controller.signal).read(0, 10);
    setTimeout(() => {
      controller.abort();
    }, 20);
    const stuck = new Promise((_resolve, reject) =>
      setTimeout(() => {
        reject(new Error('still waiting for the body'));
      }, 500)
    );
    await expect(Promise.race([reading, stuck])).rejects.toThrow(/abort/i);
  });

  it('does not start a request when the caller has already aborted', async () => {
    let seen: AbortSignal | undefined;
    vi.spyOn(globalThis, 'fetch').mockImplementation((_url, init) => {
      seen = init?.signal ?? undefined;
      return Promise.reject(new DOMException('aborted', 'AbortError'));
    });
    const controller = new AbortController();
    controller.abort();
    await expect(rangeSource('/f', 1000, controller.signal).read(0, 10)).rejects.toThrow();
    expect(seen?.aborted).toBe(true);
  });

  it('reads memory', async () => {
    expect(Array.from(await memorySource(FILE).read(1, 3))).toEqual([1, 2]);
    expect(memorySource(FILE).size).toBe(1000);
  });
});
