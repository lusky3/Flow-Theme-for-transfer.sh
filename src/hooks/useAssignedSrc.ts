import { useEffect, type RefObject } from 'react';

/**
 * Gives an image or media element its address once it is mounted, and only once.
 * A video that has `src` when React creates it can fail before React is listening, and the `error`
 * event is then lost. React also sets `src` of an `<img>` a second time right after mounting it,
 * which fetches an image the browser could not decode again, and the server counts every GET.
 */
export function useAssignedSrc(
  ref: RefObject<HTMLMediaElement | HTMLImageElement | null>,
  url: string
) {
  useEffect(() => {
    if (ref.current && ref.current.getAttribute('src') !== url) ref.current.src = url;
  }, [ref, url]);
}
