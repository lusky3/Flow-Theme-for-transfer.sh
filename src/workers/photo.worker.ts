import { HeifLoadError } from '../lib/photo';
import { decodePhoto, type Heif, type PhotoJob } from '../lib/photoCodec';

/**
 * libheif-js is LGPL-3.0, so it stays a file of its own that a visitor or host can replace: this
 * script loads it by address at run time (see vite.config.ts) and never contains it.
 *
 * The addresses are fixed here and never come from a message. Checking that one is on the same site
 * would not be enough, because transfer.sh hands out uploaded files from that site too. A worker
 * resolves them against its own address, `scripts/`, so they follow the page under a path prefix.
 */
const LIBHEIF_SCRIPT = './libheif/libheif.js';
const LIBHEIF_WASM = './libheif/libheif.wasm';

async function loadHeif(): Promise<Heif> {
  let wasm: ArrayBuffer;
  try {
    importScripts(LIBHEIF_SCRIPT);
    const response = await fetch(LIBHEIF_WASM);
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
