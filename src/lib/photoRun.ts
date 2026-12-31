import { DECODE_TIMEOUT_MS, PhotoError, pixelLimit, shownSide, type PhotoFormat } from './photo';
import type { PhotoJob, PhotoReply } from './photoCodec';
import { isPhone } from './pdfRender';

export interface DecodedPhoto {
  readonly blob: Blob;
  readonly width: number;
  readonly height: number;
}

/**
 * The files of libheif-js sit in `scripts/libheif/`, the one folder the server hands out that holds
 * scripts. They are named relative to this file, so they follow the page under a path prefix, and
 * nothing is requested from another site.
 */
const LIBHEIF_DIR = './libheif/';
const libheifAsset = (name: string) => new URL(LIBHEIF_DIR + name, import.meta.url).href;

function startWorker(): Worker {
  return new Worker(new URL('../workers/photo.worker.ts', import.meta.url));
}

/**
 * Decodes a photo in a Web Worker. The worker is stopped when it answers, when it fails, after 20
 * seconds, and when `signal` is aborted (the viewer is gone). The bytes are copied to the worker, so
 * the page keeps its own.
 */
export function decodeInWorker(
  format: PhotoFormat,
  bytes: Uint8Array,
  signal: AbortSignal
): Promise<DecodedPhoto> {
  return new Promise<DecodedPhoto>((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException('stopped', 'AbortError'));
      return;
    }
    const phone = isPhone();
    let worker: Worker;
    try {
      worker = startWorker();
    } catch {
      reject(new PhotoError('unsupported', 'no worker'));
      return;
    }
    const finish = (settle: () => void) => {
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      worker.terminate();
      settle();
    };
    const onAbort = () => {
      finish(() => {
        reject(new DOMException('stopped', 'AbortError'));
      });
    };
    const timer = setTimeout(() => {
      finish(() => {
        reject(new PhotoError('timeout', 'too slow'));
      });
    }, DECODE_TIMEOUT_MS);
    signal.addEventListener('abort', onAbort, { once: true });
    worker.addEventListener('message', (event: MessageEvent<PhotoReply>) => {
      const reply = event.data;
      finish(() => {
        if (reply.ok) resolve(reply);
        else reject(new PhotoError(reply.code, 'not decoded', reply.pixels, reply.detail));
      });
    });
    worker.addEventListener('error', () => {
      finish(() => {
        // a worker script that cannot be loaded is not the photo's fault or the browser's
        reject(new PhotoError('unavailable', 'the worker failed'));
      });
    });
    const copy = bytes.slice();
    const job: PhotoJob = {
      format,
      bytes: copy,
      maxPixels: pixelLimit(phone),
      maxSide: shownSide(phone),
      libheifUrl: libheifAsset('libheif.js'),
      wasmUrl: libheifAsset('libheif.wasm'),
    };
    worker.postMessage(job, [copy.buffer]);
  });
}
