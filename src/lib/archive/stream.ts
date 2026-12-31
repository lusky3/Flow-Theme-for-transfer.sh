import { ByteReader, StreamLimitError } from './reader';
import { isTarHeader, listTar } from './tar';
import {
  ArchiveFormatError,
  HttpStatusError,
  NetworkError,
  dateFromUnix,
  type ArchiveLimits,
  type ArchiveListing,
} from './types';

/** What a gzip file says about the file inside it. */
export interface GzipHeader {
  readonly name: string | null;
  /** Unix time in seconds, 0 when not set. */
  readonly mtime: number;
}

const HEADER_BYTES = 4096;

/** The header of a gzip file: the original name (Latin-1) and time, when it has them. */
export function parseGzipHeader(bytes: Uint8Array): GzipHeader | null {
  if (bytes.length < 10 || bytes[0] !== 0x1f || bytes[1] !== 0x8b) return null;
  const flags = bytes[3];
  const mtime = (bytes[4] | (bytes[5] << 8) | (bytes[6] << 16) | (bytes[7] << 24)) >>> 0;
  let at = 10;
  if ((flags & 4) !== 0) at += 2 + (bytes[at] | (bytes[at + 1] << 8));
  if ((flags & 8) === 0) return { name: null, mtime };
  const end = bytes.indexOf(0, at);
  if (end === -1) return { name: null, mtime };
  const name = new TextDecoder('latin1').decode(bytes.subarray(at, end));
  return { name: name === '' ? null : name, mtime };
}

/** Reads from the network stream: a failure is the connection's, whatever kind of error the browser throws. */
function readNetwork(source: ReadableStreamDefaultReader<Uint8Array>) {
  return source.read().catch((error: unknown) => {
    throw new NetworkError('the connection was lost', { cause: error });
  });
}

/** The same stream, after its first two bytes were looked at. */
async function sniff(raw: ReadableStream<Uint8Array>, maxBytes: number) {
  const source = raw.getReader();
  const first: Uint8Array[] = [];
  let length = 0;
  while (length < 2) {
    const { value, done } = await readNetwork(source);
    if (done) break;
    first.push(value);
    length += value.length;
  }
  let received = length;
  const head = new Uint8Array(length);
  let at = 0;
  for (const chunk of first) {
    head.set(chunk, at);
    at += chunk.length;
  }
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      if (length > 0) controller.enqueue(head);
    },
    async pull(controller) {
      const { value, done } = await readNetwork(source);
      if (done) {
        controller.close();
        return;
      }
      received += value.length;
      // the server's bytes are counted here, before decompression: a file may be small to read
      // once unpacked and still be a very large download
      if (received > maxBytes) {
        // a stream that throws in `pull` is errored, and cancelling it later never reaches the
        // network stream: close the request here, before throwing
        await source.cancel('too much data received').catch(() => undefined);
        throw new StreamLimitError('too much data received');
      }
      controller.enqueue(value);
    },
    cancel: (reason) => source.cancel(reason),
  });
  return { stream, gzip: head[0] === 0x1f && head[1] === 0x8b };
}

/** Passes the first bytes of a stream on and remembers them, for the gzip header. */
function tapStart(): { tap: TransformStream<Uint8Array, Uint8Array>; start: () => Uint8Array } {
  let kept = new Uint8Array(0);
  const tap = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      if (kept.length < HEADER_BYTES) {
        const next = new Uint8Array(Math.min(HEADER_BYTES, kept.length + chunk.length));
        next.set(kept);
        next.set(chunk.subarray(0, next.length - kept.length), kept.length);
        kept = next;
      }
      controller.enqueue(chunk);
    },
  });
  return { tap, start: () => kept };
}

/** The name a gzip file would unpack to when its header has none: `a.txt.gz` is `a.txt`, `a.tgz` is `a.tar`. */
function unpackedName(filename: string): string {
  if (/\.tgz$/i.test(filename)) return filename.replace(/\.tgz$/i, '.tar');
  return filename.replace(/\.gz$/i, '') || filename;
}

function gzipListing(header: GzipHeader | null, filename: string): ArchiveListing {
  const name = header?.name ?? unpackedName(filename);
  return {
    format: 'gzip',
    entries: [
      {
        name,
        size: null,
        date: header && header.mtime > 0 ? dateFromUnix(header.mtime) : null,
        kind: 'file',
        encrypted: false,
      },
    ],
    count: 1,
    totalSize: 0,
    incomplete: false,
  };
}

/** Decompression fails with a TypeError on data that is not gzip; a failed read of the network stream is marked as such where it is read, and passes through. */
function asFormatError(error: unknown): unknown {
  if (
    error instanceof StreamLimitError ||
    error instanceof HttpStatusError ||
    error instanceof NetworkError
  ) {
    return error;
  }
  if (error instanceof TypeError || error instanceof ArchiveFormatError) {
    return new ArchiveFormatError('the data is damaged or is not a TAR or gzip archive.');
  }
  return error;
}

/** The browser's gzip decoder, typed for the byte streams used here. */
function gunzip(): TransformStream<Uint8Array, Uint8Array> {
  return new DecompressionStream('gzip') as unknown as TransformStream<Uint8Array, Uint8Array>;
}

/** Looks at the first block: a TAR, an empty TAR, or something else. */
function isTar(head: Uint8Array): boolean {
  return isTarHeader(head) || (head.length === 512 && head.every((byte) => byte === 0));
}

/**
 * Lists a TAR, a gzipped TAR or a plain gzip file from a stream of its bytes, which is cancelled when
 * the list is done. Whether the data is gzipped is read from its first two bytes, not from the name.
 * A gzip file that holds no TAR shows its one file, named from the gzip header.
 */
export async function listStream(
  raw: ReadableStream<Uint8Array>,
  filename: string,
  limits: ArchiveLimits,
  signal?: AbortSignal
): Promise<ArchiveListing> {
  const { stream, gzip } = await sniff(raw, limits.maxDownloadBytes);
  const { tap, start } = tapStart();
  const plain = gzip ? stream.pipeThrough(tap).pipeThrough(gunzip()) : stream;
  const reader = new ByteReader(plain.getReader(), limits.maxStreamBytes);
  try {
    const head = await reader.peek(512).catch((error: unknown) => {
      throw asFormatError(error);
    });
    if (isTar(head)) return await listTar(reader, limits, signal);
    if (!gzip) throw new ArchiveFormatError('this is not a TAR or gzip archive.');
    return gzipListing(parseGzipHeader(start()), filename);
  } catch (error) {
    throw asFormatError(error);
  } finally {
    await reader.cancel();
  }
}
