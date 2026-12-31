/** What a classic worker has and the page's own type library does not. */
declare function importScripts(...urls: string[]): void;

/** The factory that `libheif.js` defines when the worker loads it. */
declare function libheif(options: {
  wasmBinary: ArrayBuffer;
}): Promise<import('../lib/photoCodec').Heif>;
