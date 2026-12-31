import { ModelError, type ModelFailure } from './model/errors';
import type { MeshFormat, MeshReply } from './model/codec';
import { runInWorker } from './officeRun';

function startWorker(format: MeshFormat): Worker {
  return format === 'stl'
    ? new Worker(new URL('../workers/stl.worker.ts', import.meta.url))
    : new Worker(new URL('../workers/obj.worker.ts', import.meta.url));
}

/**
 * Reads an STL or OBJ file in a Web Worker (see `runInWorker`): it is stopped when it answers, when
 * it fails, after 20 seconds, and when `signal` is aborted (the viewer is gone). The triangles come
 * back without being copied.
 */
export function readMeshInWorker(format: MeshFormat, bytes: Uint8Array, signal: AbortSignal) {
  return runInWorker<MeshReply>(
    () => startWorker(format),
    bytes,
    signal,
    (code) => new ModelError(code as ModelFailure, 'not read')
  );
}
