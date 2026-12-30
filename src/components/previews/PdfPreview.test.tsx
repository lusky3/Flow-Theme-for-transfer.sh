import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

const engine = vi.hoisted(() => ({
  getDocument: vi.fn(),
  destroy: vi.fn(() => Promise.resolve()),
  renderPage: vi.fn(),
  disposed: vi.fn(),
}));

vi.mock('../../lib/pdfEngine', () => ({
  loadPdfjs: () => Promise.resolve({ getDocument: engine.getDocument }),
  documentOptions: (data: Uint8Array) => ({ data }),
}));

vi.mock('../../lib/pdfRender', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/pdfRender')>()),
  renderPage: engine.renderPage,
}));

const { PdfPreview } = await import('./PdfPreview');

const props = {
  url: 'https://example.com/a.pdf',
  filename: 'a.pdf',
  contentType: 'application/pdf',
};

function pdfError(name: string) {
  const error = new Error(name);
  error.name = name;
  return error;
}

function openWith(result: { numPages: number } | Error) {
  engine.getDocument.mockImplementation(() => ({
    promise:
      result instanceof Error
        ? Promise.reject(result)
        : Promise.resolve({
            ...result,
            loadingTask: { destroy: engine.destroy },
          }),
    destroy: engine.destroy,
  }));
}

function serve(bytes = new Uint8Array([37, 80, 68, 70])) {
  return vi.spyOn(globalThis, 'fetch').mockResolvedValue({
    ok: true,
    arrayBuffer: () => Promise.resolve(bytes.buffer.slice(0)),
  } as Response);
}

beforeEach(() => {
  vi.restoreAllMocks();
  // jsdom has no layout: give the viewer a width to fit pages to.
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(832);
  engine.getDocument.mockReset();
  engine.destroy.mockClear();
  engine.disposed.mockClear();
  engine.renderPage.mockReset();
  engine.renderPage.mockImplementation(({ pageNumber }: { pageNumber: number }) => {
    const element = document.createElement('div');
    element.textContent = `drawn page ${pageNumber}`;
    return Promise.resolve({ element, scale: 1.25, dispose: engine.disposed });
  });
});

describe('PdfPreview', () => {
  it('shows loading, then the first page with its number and count', async () => {
    serve();
    openWith({ numPages: 3 });
    render(<PdfPreview {...props} />);
    expect(screen.getByText('Loading...')).toBeInTheDocument();
    expect(await screen.findByText('drawn page 1')).toBeInTheDocument();
    expect(screen.getByLabelText('Page number')).toHaveValue('1');
    expect(screen.getByText('of 3')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Previous page' })).toBeDisabled();
    expect(screen.getByText('125%')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'PDF: a.pdf, page 1 of 3' })).toHaveAttribute(
      'tabindex',
      '0'
    );
  });

  it('sends one GET and hands PDF.js a copy of the bytes', async () => {
    const fetchSpy = serve(new Uint8Array([1, 2, 3, 4]));
    openWith({ numPages: 1 });
    render(<PdfPreview {...props} />);
    await screen.findByText('drawn page 1');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const { data } = engine.getDocument.mock.calls[0][0] as { data: Uint8Array };
    expect([...data]).toEqual([1, 2, 3, 4]);
  });

  it('turns pages with the buttons, the page box and the keyboard', async () => {
    serve();
    openWith({ numPages: 3 });
    render(<PdfPreview {...props} />);
    await screen.findByText('drawn page 1');

    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(await screen.findByText('drawn page 2')).toBeInTheDocument();
    expect(screen.getByLabelText('Page number')).toHaveValue('2');

    const box = screen.getByLabelText('Page number');
    fireEvent.change(box, { target: { value: '3' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(await screen.findByText('drawn page 3')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next page' })).toBeDisabled();

    fireEvent.change(box, { target: { value: '99' } });
    fireEvent.blur(box);
    expect(box).toHaveValue('3');

    const region = screen.getByRole('region');
    fireEvent.keyDown(region, { key: 'PageUp' });
    expect(await screen.findByText('drawn page 2')).toBeInTheDocument();
  });

  it('frees the page it leaves', async () => {
    serve();
    openWith({ numPages: 2 });
    render(<PdfPreview {...props} />);
    await screen.findByText('drawn page 1');
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    await screen.findByText('drawn page 2');
    await waitFor(() => {
      expect(engine.disposed).toHaveBeenCalledTimes(1);
    });
  });

  it('zooms in steps and fits the width again', async () => {
    serve();
    openWith({ numPages: 1 });
    render(<PdfPreview {...props} />);
    await screen.findByText('drawn page 1');
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    await waitFor(() => {
      expect(engine.renderPage).toHaveBeenLastCalledWith(expect.objectContaining({ zoom: 1.5 }));
    });
    fireEvent.click(screen.getByRole('button', { name: 'Fit to width' }));
    await waitFor(() => {
      expect(engine.renderPage).toHaveBeenLastCalledWith(expect.objectContaining({ zoom: null }));
    });
    expect(screen.getByRole('button', { name: 'Fit to width' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
  });

  it('destroys the document and its worker when it unmounts', async () => {
    serve();
    openWith({ numPages: 1 });
    const { unmount } = render(<PdfPreview {...props} />);
    await screen.findByText('drawn page 1');
    unmount();
    expect(engine.destroy).toHaveBeenCalled();
  });

  it('says a PDF with its own password needs one, and offers nothing to enter', async () => {
    serve();
    openWith(pdfError('PasswordException'));
    render(<PdfPreview {...props} />);
    expect(
      await screen.findByText('This PDF needs a password. Download it to open it.')
    ).toBeInTheDocument();
    expect(screen.getByText(/Preview not available/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/password/i)).toBeNull();
  });

  it.each(['InvalidPDFException', 'FormatError'])('shows the card for %s', async (name) => {
    serve();
    openWith(pdfError(name));
    render(<PdfPreview {...props} />);
    expect(
      await screen.findByText('Preview not available: the file is damaged or is not a PDF.')
    ).toBeInTheDocument();
  });

  it('shows the card for any other failure to open', async () => {
    serve();
    openWith(new Error('boom'));
    render(<PdfPreview {...props} />);
    expect(
      await screen.findByText('Preview not available: the PDF viewer could not open this file.')
    ).toBeInTheDocument();
  });

  it('refuses a PDF with too many pages and frees it', async () => {
    serve();
    openWith({ numPages: 5000 });
    render(<PdfPreview {...props} />);
    expect(await screen.findByText(/more than 2,000 pages/)).toBeInTheDocument();
    expect(engine.destroy).toHaveBeenCalled();
  });

  it('shows the card when a page cannot be drawn', async () => {
    serve();
    openWith({ numPages: 1 });
    engine.renderPage.mockRejectedValue(new Error('canvas'));
    render(<PdfPreview {...props} />);
    expect(
      await screen.findByText('Preview not available: the page could not be drawn.')
    ).toBeInTheDocument();
  });

  it.each([404, 410])('says the file is gone on a %i and calls onGone', async (status) => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: false, status } as Response);
    const onGone = vi.fn();
    render(<PdfPreview {...props} onGone={onGone} />);
    expect(
      await screen.findByText('Preview not available: this file is no longer available.')
    ).toBeInTheDocument();
    expect(onGone).toHaveBeenCalledTimes(1);
    expect(engine.getDocument).not.toHaveBeenCalled();
  });

  it('says the file could not be loaded on a server error, with one GET', async () => {
    const spy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue({ ok: false, status: 500 } as Response);
    render(<PdfPreview {...props} />);
    expect(
      await screen.findByText('Preview not available: the file could not be loaded.')
    ).toBeInTheDocument();
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('does not render once unmounted mid-load', async () => {
    serve();
    const gate: { release: (v: unknown) => void } = { release: () => undefined };
    engine.getDocument.mockImplementation(() => ({
      promise: new Promise((resolve) => {
        gate.release = resolve;
      }),
      destroy: engine.destroy,
    }));
    const { unmount } = render(<PdfPreview {...props} />);
    await waitFor(() => {
      expect(engine.getDocument).toHaveBeenCalled();
    });
    unmount();
    await act(async () => {
      gate.release({ numPages: 1, loadingTask: { destroy: engine.destroy } });
    });
    expect(engine.renderPage).not.toHaveBeenCalled();
  });
});
