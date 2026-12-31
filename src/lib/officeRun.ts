import { OFFICE_TIMEOUT_MS, OfficeError, type OfficeFailure } from './office/office';

/** What a worker says when it could not read the file: a code the caller knows. */
type Reasons = string;

/** What a worker answers: the result, or the reason it has none. */
type Reply = { readonly ok: true } | { readonly ok: false; readonly code: Reasons };

/**
 * Runs a file through a Web Worker that unpacks and reads it. The worker is stopped when it answers,
 * when it fails, after 20 seconds, and when `signal` is aborted (the viewer is gone). The bytes are
 * copied to the worker, so the page keeps its own. A worker that cannot be started or loaded is not
 * the file's fault, and says so. `fail` makes the error for the code of a failed reply (an
 * `OfficeError` unless told otherwise).
 */
export function runInWorker<R extends Reply>(
  start: () => Worker,
  bytes: Uint8Array,
  signal: AbortSignal,
  fail: (code: string) => Error = (code) => new OfficeError(code as OfficeFailure, 'not read')
): Promise<Extract<R, { ok: true }>> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException('stopped', 'AbortError'));
      return;
    }
    let worker: Worker;
    try {
      worker = start();
    } catch {
      reject(new OfficeError('unsupported', 'no worker'));
      return;
    }
    const finish = (settle: () => void) => {
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      worker.terminate();
      settle();
    };
    const onAbort = () => {
      finish(() => {
        reject(new DOMException('stopped', 'AbortError'));
      });
    };
    const timer = setTimeout(() => {
      finish(() => {
        reject(new OfficeError('timeout', 'too slow'));
      });
    }, OFFICE_TIMEOUT_MS);
    signal.addEventListener('abort', onAbort, { once: true });
    worker.addEventListener('message', (event: MessageEvent<R>) => {
      const reply = event.data;
      finish(() => {
        if (reply.ok) resolve(reply as Extract<R, { ok: true }>);
        else reject(fail(reply.code));
      });
    });
    worker.addEventListener('error', () => {
      finish(() => {
        reject(new OfficeError('unavailable', 'the worker failed'));
      });
    });
    const copy = bytes.slice();
    worker.postMessage(copy, [copy.buffer]);
  });
}
