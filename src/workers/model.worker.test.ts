import { afterEach, describe, expect, it, vi } from 'vitest';
import { binaryStl, cubeTriangles } from '../test/modelFiles';

afterEach(() => {
  vi.resetModules();
});

const WORKERS = new Map([
  ['stl', () => import('./stl.worker')],
  ['obj', () => import('./obj.worker')],
]);

async function ask(worker: 'stl' | 'obj', data: Uint8Array) {
  const posted: Array<{ message: unknown; options: unknown }> = [];
  const scope = globalThis as unknown as Record<string, unknown>;
  const original = scope.postMessage;
  scope.postMessage = (message: unknown, options: unknown) => posted.push({ message, options });
  await WORKERS.get(worker)?.();
  globalThis.dispatchEvent(new MessageEvent('message', { data }));
  scope.postMessage = original;
  return posted;
}

describe('the STL worker', () => {
  it('answers with the triangles and hands over their memory', async () => {
    const [answer] = await ask('stl', binaryStl(cubeTriangles()));
    const reply = answer.message as { ok: boolean; positions: Float32Array; normals: Float32Array };
    expect(reply.ok).toBe(true);
    expect(answer.options).toEqual({ transfer: [reply.positions.buffer, reply.normals.buffer] });
  });

  it('answers a damaged file with the reason, and hands over nothing', async () => {
    const [answer] = await ask('stl', new Uint8Array(3));
    expect(answer.message).toEqual({ ok: false, code: 'damaged' });
    expect(answer.options).toEqual({ transfer: [] });
  });
});

describe('the OBJ worker', () => {
  it('reads an OBJ', async () => {
    const text = new TextEncoder().encode('v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n');
    // the listeners of the STL worker, loaded before, hear the message too: the OBJ one is the last
    const answer = (await ask('obj', text)).at(-1);
    expect(answer?.message).toMatchObject({ ok: true, triangles: 1 });
  });
});
