import type * as Pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';

export type PdfLib = typeof Pdfjs;
export type PdfDocument = Pdfjs.PDFDocumentProxy;
export type PdfPage = Pdfjs.PDFPageProxy;

/**
 * Everything PDF.js needs besides its library (the worker, character maps, standard fonts, colour
 * profiles and WebAssembly decoders) is copied to `scripts/pdfjs/` by the build (see vite.config.ts), the
 * only folder the server hands out that holds scripts. Addresses are relative to this file, so they
 * follow the page under a path prefix, and nothing is requested from another site.
 */
const ASSET_DIR = './pdfjs/';

function assetUrl(path: string): string {
  return new URL(ASSET_DIR + path, import.meta.url).href;
}

let loading: Promise<PdfLib> | null = null;

/** Loads PDF.js once, on first use. A failed load is not remembered, so a later PDF can try again. */
export function loadPdfjs(): Promise<PdfLib> {
  loading ??= import('pdfjs-dist/legacy/build/pdf.mjs')
    .then((lib) => {
      lib.GlobalWorkerOptions.workerSrc = assetUrl('pdf.worker.min.js');
      return lib;
    })
    .catch((error: unknown) => {
      loading = null;
      throw error;
    });
  return loading;
}

/**
 * Options that keep an untrusted PDF contained. The bytes are already in the page, so PDF.js is
 * told not to fetch, stream or range-read anything for the document itself. It has no scripting
 * (the sandbox is not shipped, and no scripting manager is given), no XFA forms and no eval.
 */
export function documentOptions(data: Uint8Array) {
  return {
    data,
    cMapUrl: assetUrl('cmaps/'),
    cMapPacked: true,
    standardFontDataUrl: assetUrl('standard_fonts/'),
    wasmUrl: assetUrl('wasm/'),
    iccUrl: assetUrl('iccs/'),
    useSystemFonts: false,
    enableXfa: false,
    disableRange: true,
    disableStream: true,
    disableAutoFetch: true,
    stopAtErrors: false,
    verbosity: 0,
  };
}
