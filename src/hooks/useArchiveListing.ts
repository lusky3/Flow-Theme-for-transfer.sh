import { useEffect, useRef, useState } from 'react';
import {
  ArchiveFormatError,
  ArchiveLimitError,
  HttpStatusError,
  type ArchiveListing,
} from '../lib/archive/types';
import { GONE_REASON, UNREACHABLE_REASON } from './useLoadFailure';

export type ListingState =
  | { readonly status: 'loading' }
  | { readonly status: 'ready'; readonly listing: ArchiveListing }
  | { readonly status: 'failed'; readonly reason: string };

type Settled = { run: unknown; state: ListingState };

const TIMEOUT_REASON = 'reading the archive took too long.';

/** The sentence for a failure, and whether it shows the file is gone. */
function explain(error: unknown, timedOut: boolean): { reason: string; gone: boolean } {
  if (timedOut) return { reason: TIMEOUT_REASON, gone: false };
  if (error instanceof HttpStatusError) {
    const gone = error.status === 404 || error.status === 410;
    return { reason: gone ? GONE_REASON : UNREACHABLE_REASON, gone };
  }
  if (error instanceof ArchiveFormatError || error instanceof ArchiveLimitError) {
    return { reason: error.message, gone: false };
  }
  return { reason: UNREACHABLE_REASON, gone: false };
}

/**
 * Runs `list` (which reads the archive and reports with the abort signal it is given) once per
 * identity of `list`, and says how it went. The request stops when the component unmounts, when
 * `list` changes, and after `timeoutMs`. A 404 or 410 calls `onGone` so the page can refresh its limits.
 */
export function useArchiveListing(
  list: (signal: AbortSignal) => Promise<ArchiveListing>,
  timeoutMs: number,
  onGone?: () => void
): ListingState {
  const [settled, setSettled] = useState<Settled | null>(null);
  const goneRef = useRef(onGone);
  useEffect(() => {
    goneRef.current = onGone;
  });

  useEffect(() => {
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    const settle = (state: ListingState) => {
      if (!controller.signal.aborted || timedOut) setSettled({ run: list, state });
    };
    list(controller.signal)
      .then(
        (listing) => {
          settle({ status: 'ready', listing });
        },
        (error: unknown) => {
          const { reason, gone } = explain(error, timedOut);
          settle({ status: 'failed', reason });
          if (gone && !controller.signal.aborted) goneRef.current?.();
        }
      )
      .finally(() => {
        clearTimeout(timer);
      });
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [list, timeoutMs]);

  return settled?.run === list ? settled.state : { status: 'loading' };
}
