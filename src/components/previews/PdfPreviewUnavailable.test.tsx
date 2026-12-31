import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';

const engine = vi.hoisted(() => ({ getDocument: vi.fn() }));

vi.mock('../../lib/pdfEngine', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/pdfEngine')>()),
  loadPdfjs: () => Promise.resolve({ getDocument: engine.getDocument }),
  documentOptions: (data: Uint8Array) => ({ data }),
}));

const { PdfPreview } = await import('./PdfPreview');
const { PdfUnavailableError } = await import('../../lib/pdfEngine');

const props = {
  url: 'https://example.com/a.pdf',
  filename: 'a.pdf',
  contentType: 'application/pdf',
};
const UNAVAILABLE = 'Preview not available: the PDF viewer could not be loaded.';

function openWith(error: Error) {
  engine.getDocument.mockImplementation(() => ({
    promise: Promise.reject(error),
    destroy: () => Promise.resolve(),
  }));
}

beforeEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(globalThis, 'fetch').mockResolvedValue({
    ok: true,
    arrayBuffer: () => Promise.resolve(new Uint8Array([37, 80, 68, 70]).buffer),
  } as Response);
});

describe('PdfPreview: the viewer own files', () => {
  it.each([
    ['a worker script that failed to load', 'Setting up fake worker failed: "404".'],
    [
      'a worker script whose request was aborted',
      'Setting up fake worker failed: "Failed to fetch".',
    ],
  ])('says the viewer could not be loaded for %s', async (_name, message) => {
    openWith(new Error(message));
    render(<PdfPreview {...props} />);
    expect(await screen.findByText(UNAVAILABLE)).toBeInTheDocument();
  });

  it('says the viewer could not be loaded when PDF.js itself failed to load', async () => {
    openWith(new PdfUnavailableError('chunk 404'));
    render(<PdfPreview {...props} />);
    expect(await screen.findByText(UNAVAILABLE)).toBeInTheDocument();
  });
});
