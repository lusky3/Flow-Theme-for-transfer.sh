import { useCallback, useEffect, useState } from 'react';

/**
 * - checking: the HEAD request is in flight
 * - unlimited: the server sent `n/a` (no Max-Downloads on this file)
 * - limited: the server sent a number of remaining downloads
 * - unknown: HEAD failed or the header is missing; treated like limited
 * - gone: the server answered 404 or 410: the file was deleted, expired or used its last download
 */
export type DownloadLimitStatus = 'checking' | 'unlimited' | 'limited' | 'unknown' | 'gone';

export interface DownloadLimits {
  status: DownloadLimitStatus;
  /** Raw X-Remaining-Downloads value: a number as text, or null when unavailable or `n/a`. */
  remainingDownloads: string | null;
  /** Raw X-Remaining-Days value: a number as text, or null when unavailable or `n/a`. */
  remainingDays: string | null;
  /** Check again (after a download or a preview). The last known values stay until the answer arrives. */
  refresh: () => void;
}

type Limits = Omit<DownloadLimits, 'refresh'>;

const NOT_APPLICABLE = 'n/a';

interface Settled extends Limits {
  url: string;
}

/** A numeric header value, or null for `n/a`, a missing header or anything else. */
function numeric(value: string | null): string | null {
  const v = value?.trim() ?? '';
  return /^\d+$/.test(v) ? v : null;
}

function classify(res: Response): Limits {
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
  const [round, setRound] = useState(0);
  const refresh = useCallback(() => {
    setRound((r) => r + 1);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const finish = (limits: Limits) => {
      if (!controller.signal.aborted) setSettled({ url, ...limits });
    };
    const unknown: Limits = {
      status: 'unknown',
      remainingDownloads: null,
      remainingDays: null,
    };
    const gone: Limits = { ...unknown, status: 'gone' };
    fetch(url, { method: 'HEAD', signal: controller.signal })
      .then((res) => {
        if (res.status === 404 || res.status === 410) finish(gone);
        else finish(res.ok ? classify(res) : unknown);
      })
      .catch(() => {
        finish(unknown);
      });
    return () => {
      controller.abort();
    };
  }, [url, round]);

  if (settled?.url !== url) {
    return { status: 'checking', remainingDownloads: null, remainingDays: null, refresh };
  }
  return { ...settled, refresh };
}
