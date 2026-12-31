import { useEffect, useState } from 'react';
import { failureCode, officeReason, type OfficeFormat } from '../lib/office/office';
import type { readInWorker } from '../lib/sheetRun';
import type { convertInWorker } from '../lib/wordRun';

export type OfficeRun<R> =
  | { readonly status: 'working' }
  | { readonly status: 'ready'; readonly result: R }
  | { readonly status: 'failed'; readonly reason: string };

/** The two functions that read a file in a worker. One of them is passed, and never changes between renders. */
export type OfficeRunner = typeof convertInWorker | typeof readInWorker;

/** What a runner gives when the file was read. */
export type OfficeResult<F extends OfficeRunner> = Awaited<ReturnType<F>>;

function failure(error: unknown, format: OfficeFormat): OfficeRun<never> {
  return { status: 'failed', reason: officeReason(failureCode(error), format) };
}

/**
 * Starts `run` for the bytes and gives its result. The worker behind it is stopped when the bytes
 * change and when the viewer goes away, and nothing is shown for a run that was stopped.
 */
export function useOfficeRun<F extends OfficeRunner>(
  bytes: Uint8Array,
  format: OfficeFormat,
  run: F
): OfficeRun<OfficeResult<F>> {
  type R = OfficeResult<F>;
  const [done, setDone] = useState<{ bytes: Uint8Array; state: OfficeRun<R> } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const settle = (state: OfficeRun<R>) => {
      if (!controller.signal.aborted) setDone({ bytes, state });
    };
    run(bytes, controller.signal).then(
      (result) => {
        settle({ status: 'ready', result: result as R });
      },
      (error: unknown) => {
        settle(failure(error, format));
      }
    );
    return () => {
      controller.abort();
    };
  }, [bytes, format, run]);
  return done?.bytes === bytes ? done.state : { status: 'working' };
}
