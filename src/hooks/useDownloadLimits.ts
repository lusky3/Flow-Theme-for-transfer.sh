import { useEffect, useState } from 'react';

/**
 * - checking: the HEAD request is in flight
 * - unlimited: the server sent `n/a` (no Max-Downloads on this file)
 * - limited: the server sent a number of remaining downloads
 * - unknown: HEAD failed or the header is missing; treated like limited
 */
export type DownloadLimitStatus = 'checking' | 'unlimited' | 'limited' | 'unknown';

export interface DownloadLimits {
  status: DownloadLimitStatus;
  /** Raw X-Remaining-Downloads value: a number as text, or null when unavailable or `n/a`. */
  remainingDownloads: string | null;
  /** Raw X-Remaining-Days value: a number as text, or null when unavailable or `n/a`. */
  remainingDays: string | null;
}

const NOT_APPLICABLE = 'n/a';

interface Settled extends DownloadLimits {
  url: string;
}

/** A numeric header value, or null for `n/a`, a missing header or anything else. */
function numeric(value: string | null): string | null {
  const v = value?.trim() ?? '';
  return /^\d+$/.test(v) ? v : null;
}

function classify(res: Response): DownloadLimits {
  const downloads = res.headers.get('X-Remaining-Downloads')?.trim().toLowerCase() ?? null;
  const remainingDays = numeric(res.headers.get('X-Remaining-Days'));
  if (downloads === NOT_APPLICABLE) {
    return { status: 'unlimited', remainingDownloads: null, remainingDays };
  }
  const remainingDownloads = numeric(downloads);
  if (remainingDownloads === null)
    return { status: 'unknown', remainingDownloads: null, remainingDays };
  return { status: 'limited', remainingDownloads, remainingDays };
}

/**
 * transfer.sh counts every GET of a file toward Max-Downloads (each Range
 * request included), but not HEAD. One HEAD tells whether a preview is safe
 * to load before anything issues a GET. Failures and a missing header are
 * treated as limited, so a preview never loads on a guess.
 */
export function useDownloadLimits(url: string): DownloadLimits {
  const [settled, setSettled] = useState<Settled | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const finish = (limits: DownloadLimits) => {
      if (!controller.signal.aborted) setSettled({ url, ...limits });
    };
    fetch(url, { method: 'HEAD', signal: controller.signal })
      .then((res) =>
        finish(
          res.ok
            ? classify(res)
            : { status: 'unknown', remainingDownloads: null, remainingDays: null }
        )
      )
      .catch(() => {
        finish({ status: 'unknown', remainingDownloads: null, remainingDays: null });
      });
    return () => {
      controller.abort();
    };
  }, [url]);

  if (settled?.url !== url) {
    return { status: 'checking', remainingDownloads: null, remainingDays: null };
  }
  return settled;
}
