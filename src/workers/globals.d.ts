/** What a classic worker has and the page's own type library does not. */
declare function importScripts(...urls: string[]): void;

/** The factory that `libheif.js` defines when the worker loads it. */
declare function libheif(options: {
  wasmBinary: ArrayBuffer;
}): Promise<import('../lib/photoCodec').Heif>;

/** The part of pako that is used. */
declare module 'pako' {
  class Inflate {
    constructor(options: { raw: boolean; chunkSize: number });
    onData: (chunk: Uint8Array) => void;
    push(data: Uint8Array, last: boolean): boolean;
  }
  const pako: { Inflate: typeof Inflate };
  export default pako;
}
