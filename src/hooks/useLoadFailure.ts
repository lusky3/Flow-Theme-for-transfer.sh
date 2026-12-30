import { useCallback, useEffect, useRef, useState } from 'react';

export const GONE_REASON = 'this file is no longer available.';
export const UNREACHABLE_REASON = 'the file could not be loaded.';

type Cause = 'gone' | 'unreachable' | 'format';
interface Settled {
  url: string;
  cause: Cause;
}

/** Why a request for this file failed, from the status of one HEAD. */
async function probe(url: string, signal: AbortSignal): Promise<Cause> {
  try {
    const res = await fetch(url, { method: 'HEAD', signal });
    if (res.status === 404 || res.status === 410) return 'gone';
    return res.ok ? 'format' : 'unreachable';
  } catch {
    return 'unreachable';
  }
}

/**
 * An `error` event on an image or media element does not say why it failed.
 * For a server URL this sends one HEAD (transfer.sh does not count it as a
 * download, and no second GET is ever made) and picks the message from it:
 * 404 or 410 means the file is gone (`onGone` lets the page refresh its
 * limits), another failed answer or none means it could not be loaded, and an
 * OK answer means the browser cannot show this format. A `blob:` URL (a
 * decrypted file) cannot be probed, so it always gets the format message.
 * A HEAD still running when the component unmounts or `url` changes is aborted
 * and its answer ignored. `reason` is null until an error has been explained.
 */
export function useLoadFailure(url: string, formatReason: string, onGone?: () => void) {
  const [settled, setSettled] = useState<Settled | null>(null);
  const [errored, setErrored] = useState<string | null>(null);
  const goneRef = useRef(onGone);
  useEffect(() => {
    goneRef.current = onGone;
  });

  const onError = useCallback(() => {
    setErrored(url);
  }, [url]);

  useEffect(() => {
    if (errored !== url) return;
    // A blob: URL cannot be probed: it is explained below without a request.
    if (url.startsWith('blob:')) return;
    const controller = new AbortController();
    void probe(url, controller.signal).then((cause) => {
      if (controller.signal.aborted) return;
      setSettled({ url, cause });
      if (cause === 'gone') goneRef.current?.();
    });
    return () => {
      controller.abort();
    };
  }, [errored, url]);

  let reason: string | null = null;
  if (errored === url && url.startsWith('blob:')) reason = formatReason;
  else if (settled?.url === url) {
    if (settled.cause === 'gone') reason = GONE_REASON;
    else reason = settled.cause === 'unreachable' ? UNREACHABLE_REASON : formatReason;
  }
  return { reason, onError };
}
