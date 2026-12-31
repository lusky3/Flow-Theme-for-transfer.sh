import { useEffect, useState } from 'react';
import { failureCode, officeReason, type OfficeFormat } from '../lib/office/office';

export type OfficeRun<R> =
  | { readonly status: 'working' }
  | { readonly status: 'ready'; readonly result: R }
  | { readonly status: 'failed'; readonly reason: string };

/** `run` must not change between renders: a module level function. */
type Runner<R> = (bytes: Uint8Array, signal: AbortSignal) => Promise<R>;

function failure(error: unknown, format: OfficeFormat): OfficeRun<never> {
  return { status: 'failed', reason: officeReason(failureCode(error), format) };
}

/**
 * Starts `run` for the bytes and gives its result. The worker behind it is stopped when the bytes
 * change and when the viewer goes away, and nothing is shown for a run that was stopped.
 */
export function useOfficeRun<R>(
  bytes: Uint8Array,
  format: OfficeFormat,
  run: Runner<R>
): OfficeRun<R> {
  const [done, setDone] = useState<{ bytes: Uint8Array; state: OfficeRun<R> } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const settle = (state: OfficeRun<R>) => {
      if (!controller.signal.aborted) setDone({ bytes, state });
    };
    run(bytes, controller.signal).then(
      (result) => {
        settle({ status: 'ready', result });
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
