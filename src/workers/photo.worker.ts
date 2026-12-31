import './pakoGlobal';
import { HeifLoadError } from '../lib/photo';
import { decodePhoto, type Heif, type PhotoJob } from '../lib/photoCodec';

/**
 * libheif-js is LGPL-3.0, so it stays a file of its own that a visitor or host can replace: this
 * script loads it by address at run time (see vite.config.ts) and never contains it.
 */
async function loadHeif(job: PhotoJob): Promise<Heif> {
  let wasm: ArrayBuffer;
  try {
    importScripts(job.libheifUrl);
    const response = await fetch(job.wasmUrl);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    wasm = await response.arrayBuffer();
  } catch (error) {
    // a file that cannot be fetched is not a reason to blame the browser or the photo
    throw new HeifLoadError(String(error));
  }
  return libheif({ wasmBinary: wasm });
}

self.addEventListener('message', (event: MessageEvent<PhotoJob>) => {
  void decodePhoto(event.data, loadHeif).then((reply) => {
    self.postMessage(reply);
  });
});
