import { runInWorker } from './officeRun';
import type { SheetReply } from './office/sheetCodec';

/** Reads an `.xlsx` in a Web Worker (see `runInWorker`). */
export function readInWorker(bytes: Uint8Array, signal: AbortSignal) {
  return runInWorker<SheetReply>(
    () => new Worker(new URL('../workers/sheet.worker.ts', import.meta.url)),
    bytes,
    signal
  );
}
