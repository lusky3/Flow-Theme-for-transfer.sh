import { ArchiveFormatError, HttpStatusError, type ByteSource } from './types';

/**
 * The bytes of part of a file, from one request. The request is cancelled with `signal` until the
 * whole body is read, so a body that stalls is stopped by the time limit or by leaving the page, and
 * by itself when the server does not answer with a partial response.
 */
async function requestRange(url: string, range: string, signal: AbortSignal): Promise<Uint8Array> {
  const own = new AbortController();
  const forward = () => {
    own.abort(signal.reason);
  };
  if (signal.aborted) forward();
  signal.addEventListener('abort', forward, { once: true });
  try {
    const res = await fetch(url, { headers: { Range: range }, signal: own.signal });
    if (res.status !== 206) {
      // A server that ignores the range sends the whole file: stop it at once.
      own.abort();
      if (res.status === 200) {
        throw new ArchiveFormatError('the server does not answer partial requests.');
      }
      throw new HttpStatusError(res.status);
    }
    return new Uint8Array(await res.arrayBuffer());
  } finally {
    signal.removeEventListener('abort', forward);
  }
}

/**
 * Reads parts of a file on the server, each with one `Range` request (which transfer.sh counts as a
 * download). The end of every range is inside the file: transfer.sh answers a suffix range, or one
 * that runs past the end, with the whole file. Anything but a 206 stops the request.
 */
export function rangeSource(url: string, size: number, signal: AbortSignal): ByteSource {
  return {
    size,
    async read(start, end) {
      const bytes = await requestRange(url, `bytes=${start}-${end - 1}`, signal);
      if (bytes.length !== end - start) {
        throw new ArchiveFormatError('the server sent a different part than asked for.');
      }
      return bytes;
    },
  };
}

/** A file that is already in memory. */
export function memorySource(bytes: Uint8Array): ByteSource {
  return {
    size: bytes.length,
    read(start, end) {
      return Promise.resolve(bytes.subarray(start, end));
    },
  };
}
