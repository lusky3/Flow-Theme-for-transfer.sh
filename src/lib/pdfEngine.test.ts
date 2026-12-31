import { describe, expect, it, vi } from 'vitest';

const lib = vi.hoisted(() => ({ GlobalWorkerOptions: { workerSrc: '' } }));
vi.mock('pdfjs-dist/legacy/build/pdf.mjs', () => lib);

const { documentOptions, loadPdfjs } = await import('./pdfEngine');

describe('loadPdfjs', () => {
  it('loads the library once and points its worker at the scripts folder', async () => {
    const first = await loadPdfjs();
    const second = await loadPdfjs();
    expect(first).toBe(second);
    expect(lib.GlobalWorkerOptions.workerSrc).toMatch(/\/pdfjs\/pdf\.worker\.min\.js$/);
  });
});

describe('documentOptions', () => {
  const options = documentOptions(new Uint8Array([1]));

  it('hands over the bytes, not an address, and turns off everything that fetches or runs', () => {
    expect(options.data).toBeInstanceOf(Uint8Array);
    expect(options).not.toHaveProperty('url');
    expect(options.disableRange).toBe(true);
    expect(options.disableStream).toBe(true);
    expect(options.disableAutoFetch).toBe(true);
    expect(options.enableXfa).toBe(false);
    expect(options.useSystemFonts).toBe(false);
  });

  it('takes its data files from the relative pdfjs folder', () => {
    for (const key of ['cMapUrl', 'standardFontDataUrl', 'wasmUrl', 'iccUrl'] as const) {
      expect(options[key]).toMatch(/\/pdfjs\/[a-z_]+\/$/);
    }
  });
});

describe('loadPdfjs after a failed load', () => {
  it('forgets the failure so a later PDF can try again', async () => {
    vi.resetModules();
    vi.doMock('pdfjs-dist/legacy/build/pdf.mjs', () => {
      throw new Error('chunk 404');
    });
    const failing = await import('./pdfEngine');
    await expect(failing.loadPdfjs()).rejects.toBeInstanceOf(failing.PdfUnavailableError);
    vi.doMock('pdfjs-dist/legacy/build/pdf.mjs', () => lib);
    await expect(failing.loadPdfjs()).resolves.toHaveProperty('GlobalWorkerOptions');
  });
});

describe('isViewerFailure', () => {
  it('recognises what PDF.js says when its worker script cannot be loaded or has stopped', async () => {
    const { isViewerFailure, PdfUnavailableError } = await import('./pdfEngine');
    expect(isViewerFailure(new PdfUnavailableError('x'))).toBe(true);
    for (const message of [
      'Setting up fake worker failed: "Failed to fetch dynamically imported module".',
      'Worker was terminated.',
      'No "GlobalWorkerOptions.workerSrc" specified.',
    ]) {
      expect(isViewerFailure(new Error(message))).toBe(true);
    }
    expect(isViewerFailure(new Error('Invalid PDF structure.'))).toBe(false);
    expect(isViewerFailure('Setting up fake worker failed')).toBe(false);
  });
});
