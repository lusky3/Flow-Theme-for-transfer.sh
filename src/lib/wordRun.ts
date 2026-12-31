import { runInWorker } from './officeRun';
import type { WordReply } from './office/wordCodec';

/** Turns a `.docx` into HTML in a Web Worker (see `runInWorker`). */
export function convertInWorker(bytes: Uint8Array, signal: AbortSignal) {
  return runInWorker<WordReply>(
    () => new Worker(new URL('../workers/word.worker.ts', import.meta.url)),
    bytes,
    signal
  );
}
