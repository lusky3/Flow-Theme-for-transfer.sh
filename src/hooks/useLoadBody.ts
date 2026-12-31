import { useEffect, useRef, useState } from 'react';
import { GONE_REASON, UNREACHABLE_REASON } from './useLoadFailure';

export type BodyKind = 'text' | 'bytes';
type Body<K extends BodyKind> = K extends 'text' ? string : Uint8Array;

export type LoadedBody<K extends BodyKind> =
  | { readonly status: 'loading' }
  | { readonly status: 'ready'; readonly data: Body<K> }
  | { readonly status: 'failed'; readonly reason: string };

type Settled<K extends BodyKind> = { url: string; kind: K; state: LoadedBody<K> };

/**
 * Loads a file with one GET and no other request: the response status already says why it failed
 * (transfer.sh counts every GET toward Max-Downloads, so nothing may be sent to find out). 404 or 410
 * means the file is gone (`onGone` lets the page refresh its limits); any other failed answer, or
 * none, means it could not be loaded. The request is aborted when the component unmounts or `url`
 * changes. Content that has loaded stays: `onGone` is read through a ref, so a new callback never
 * starts a second request.
 */
export function useLoadBody<K extends BodyKind>(
  url: string,
  kind: K,
  onGone?: () => void
): LoadedBody<K> {
  const [settled, setSettled] = useState<Settled<K> | null>(null);
  const goneRef = useRef(onGone);
  useEffect(() => {
    goneRef.current = onGone;
  });

  useEffect(() => {
    const controller = new AbortController();
    const settle = (state: LoadedBody<K>) => {
      if (!controller.signal.aborted) setSettled({ url, kind, state });
    };
    void (async () => {
      try {
        const res = await fetch(url, { signal: controller.signal });
        if (res.status === 404 || res.status === 410) {
          settle({ status: 'failed', reason: GONE_REASON });
          if (!controller.signal.aborted) goneRef.current?.();
        } else if (!res.ok) {
          settle({ status: 'failed', reason: UNREACHABLE_REASON });
        } else {
          const data = kind === 'text' ? await res.text() : new Uint8Array(await res.arrayBuffer());
          settle({ status: 'ready', data: data as Body<K> });
        }
      } catch {
        settle({ status: 'failed', reason: UNREACHABLE_REASON });
      }
    })();
    return () => {
      controller.abort();
    };
  }, [url, kind]);

  // Loading is derived: any result for a different url is stale.
  if (settled?.url !== url || settled.kind !== kind) return { status: 'loading' };
  return settled.state;
}
