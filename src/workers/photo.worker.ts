import { decodePhoto, type Heif, type PhotoJob } from '../lib/photoCodec';

declare const libheif: (options: { wasmBinary: ArrayBuffer }) => Promise<Heif>;
declare function importScripts(...urls: string[]): void;

/**
 * libheif-js is LGPL-3.0, so it stays a file of its own that a visitor or host can replace: this
 * script loads it by address at run time (see vite.config.ts) and never contains it.
 */
async function loadHeif(job: PhotoJob): Promise<Heif> {
  importScripts(job.libheifUrl);
  const wasm = await (await fetch(job.wasmUrl)).arrayBuffer();
  return libheif({ wasmBinary: wasm });
}

self.addEventListener('message', (event: MessageEvent<PhotoJob>) => {
  void decodePhoto(event.data, loadHeif).then((reply) => {
    self.postMessage(reply);
  });
});
