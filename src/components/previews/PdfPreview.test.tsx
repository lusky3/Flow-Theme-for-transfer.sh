import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

const engine = vi.hoisted(() => ({
  getDocument: vi.fn(),
  destroy: vi.fn(() => Promise.resolve()),
  renderPage: vi.fn(),
  disposed: vi.fn(),
}));

vi.mock('../../lib/pdfEngine', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/pdfEngine')>()),
  loadPdfjs: () => Promise.resolve({ getDocument: engine.getDocument }),
  documentOptions: (data: Uint8Array) => ({ data }),
}));

vi.mock('../../lib/pdfRender', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/pdfRender')>()),
  OPEN_TIMEOUT_MS: 30,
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
  engine.renderPage.mockImplementation(
    ({ pageNumber, zoom }: { pageNumber: number; zoom: number | null }) => {
      const element = document.createElement('div');
      element.textContent = `drawn page ${pageNumber}`;
      return Promise.resolve({ element, scale: zoom ?? 1.25, dispose: engine.disposed });
    }
  );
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
    expect(await screen.findByText('125%')).toBeInTheDocument();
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

  it.each([
    ['a worker script that failed to load', 'Setting up fake worker failed: "404".'],
    [
      'a worker script whose request was aborted',
      'Setting up fake worker failed: "Failed to fetch".',
    ],
  ])('says the viewer could not be loaded for %s', async (_name, message) => {
    serve();
    openWith(new Error(message));
    render(<PdfPreview {...props} />);
    expect(
      await screen.findByText('Preview not available: the PDF viewer could not be loaded.')
    ).toBeInTheDocument();
  });

  it('says the viewer could not be loaded when PDF.js itself failed to load', async () => {
    const { PdfUnavailableError } = await import('../../lib/pdfEngine');
    serve();
    openWith(new PdfUnavailableError('chunk 404'));
    render(<PdfPreview {...props} />);
    expect(
      await screen.findByText('Preview not available: the PDF viewer could not be loaded.')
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

  it('shows the message in the page area, keeps the toolbar and lets the visitor go on', async () => {
    serve();
    openWith({ numPages: 3 });
    const drawn = engine.renderPage.getMockImplementation() as typeof engine.renderPage;
    engine.renderPage.mockImplementation((o: { pageNumber: number }) =>
      o.pageNumber === 2 ? Promise.reject(new Error('canvas')) : drawn(o)
    );
    render(<PdfPreview {...props} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Next page' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/This page could not be drawn/);
    expect(screen.queryByText('drawn page 1')).toBeNull();
    expect(screen.getByRole('toolbar')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(await screen.findByText('drawn page 3')).toBeInTheDocument();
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
    const gate: { release: (value: unknown) => void } = { release: () => undefined };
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
    await act(() => {
      gate.release({ numPages: 1, loadingTask: { destroy: engine.destroy } });
      return Promise.resolve();
    });
    expect(engine.renderPage).not.toHaveBeenCalled();
  });

  it('says the PDF took too long to open', async () => {
    serve();
    const { TimeoutError } = await import('../../lib/pdfRender');
    openWith(new TimeoutError('slow'));
    render(<PdfPreview {...props} />);
    expect(
      await screen.findByText('Preview not available: the PDF took too long to open.')
    ).toBeInTheDocument();
  });

  it('zooms out, and the keys zoom, fit and turn pages', async () => {
    serve();
    openWith({ numPages: 3 });
    render(<PdfPreview {...props} />);
    await screen.findByText('drawn page 1');
    const region = screen.getByRole('region');

    fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }));
    await waitFor(() => {
      expect(engine.renderPage).toHaveBeenLastCalledWith(expect.objectContaining({ zoom: 1 }));
    });
    for (const [key, zoom] of [
      ['+', 1.25],
      ['=', 1.5],
      ['-', 1.25],
    ] as const) {
      fireEvent.keyDown(region, { key });
      await waitFor(() => {
        expect(engine.renderPage).toHaveBeenLastCalledWith(expect.objectContaining({ zoom }));
      });
    }
    fireEvent.keyDown(region, { key: '0' });
    await waitFor(() => {
      expect(engine.renderPage).toHaveBeenLastCalledWith(expect.objectContaining({ zoom: null }));
    });

    fireEvent.keyDown(region, { key: 'ArrowRight' });
    expect(await screen.findByText('drawn page 2')).toBeInTheDocument();
    fireEvent.keyDown(region, { key: 'ArrowLeft' });
    expect(await screen.findByText('drawn page 1')).toBeInTheDocument();
    fireEvent.keyDown(region, { key: 'PageDown' });
    expect(await screen.findByText('drawn page 2')).toBeInTheDocument();
  });

  it('zooms in from a fit below half size, and zooming out there does nothing', async () => {
    serve();
    openWith({ numPages: 1 });
    const drawn = engine.renderPage.getMockImplementation() as typeof engine.renderPage;
    engine.renderPage.mockImplementation((o: { zoom: number | null }) =>
      drawn(o).then((page: object) => ({ ...page, scale: o.zoom ?? 0.34 }))
    );
    render(<PdfPreview {...props} />);
    await screen.findByText('34%');
    const calls = engine.renderPage.mock.calls.length;
    fireEvent.keyDown(screen.getByRole('region'), { key: '-' });
    expect(engine.renderPage.mock.calls.length).toBe(calls);
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(await screen.findByText('50%')).toBeInTheDocument();
  });

  it('ignores other keys, shortcuts with a modifier, and keys typed in the page box', async () => {
    serve();
    openWith({ numPages: 3 });
    render(<PdfPreview {...props} />);
    await screen.findByText('drawn page 1');
    const calls = engine.renderPage.mock.calls.length;
    const region = screen.getByRole('region');
    fireEvent.keyDown(region, { key: 'x' });
    fireEvent.keyDown(region, { key: 'PageDown', ctrlKey: true });
    fireEvent.keyDown(screen.getByLabelText('Page number'), { key: 'PageDown' });
    await act(async () => {
      await Promise.resolve();
    });
    expect(engine.renderPage).toHaveBeenCalledTimes(calls);
  });

  it('leaves the arrow keys to scrolling while the page is wider than the view', async () => {
    serve();
    openWith({ numPages: 3 });
    render(<PdfPreview {...props} />);
    await screen.findByText('drawn page 1');
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(2000);
    fireEvent.keyDown(screen.getByRole('region'), { key: 'ArrowRight' });
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByLabelText('Page number')).toHaveValue('1');
  });

  it('follows the width of its container', async () => {
    serve();
    openWith({ numPages: 1 });
    const observers: (() => void)[] = [];
    const disconnect = vi.fn();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          observers.push(callback);
        }
        observe = vi.fn();
        disconnect = disconnect;
      }
    );
    const { unmount } = render(<PdfPreview {...props} />);
    await screen.findByText('drawn page 1');
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(432);
    act(() => {
      for (const callback of observers) callback();
    });
    await waitFor(() => {
      expect(engine.renderPage).toHaveBeenLastCalledWith(expect.objectContaining({ width: 400 }));
    });
    unmount();
    expect(disconnect).toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('frees a page that finishes drawing after it was dropped', async () => {
    serve();
    openWith({ numPages: 2 });
    const gate: { release: (value: unknown) => void } = { release: () => undefined };
    engine.renderPage.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          gate.release = resolve;
        })
    );
    const { unmount } = render(<PdfPreview {...props} />);
    await waitFor(() => {
      expect(engine.renderPage).toHaveBeenCalledTimes(1);
    });
    unmount();
    await act(() => {
      gate.release({ element: document.createElement('div'), scale: 1, dispose: engine.disposed });
      return Promise.resolve();
    });
    expect(engine.disposed).toHaveBeenCalledTimes(1);
  });

  it('shows nothing for a page that was dropped before it was drawn', async () => {
    serve();
    openWith({ numPages: 1 });
    engine.renderPage.mockResolvedValue(null);
    render(<PdfPreview {...props} />);
    await waitFor(() => {
      expect(engine.renderPage).toHaveBeenCalled();
    });
    expect(screen.getByTestId('pdf-page-host')).toBeEmptyDOMElement();
  });

  it('does not show a failure from a page that was dropped', async () => {
    serve();
    openWith({ numPages: 1 });
    const gate: { fail: (error: unknown) => void } = { fail: () => undefined };
    engine.renderPage.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          gate.fail = reject;
        })
    );
    const { unmount } = render(<PdfPreview {...props} />);
    await waitFor(() => {
      expect(engine.renderPage).toHaveBeenCalledTimes(1);
    });
    unmount();
    await act(() => {
      gate.fail(new Error('cancelled'));
      return Promise.resolve();
    });
    expect(screen.queryByText(/could not be drawn/)).toBeNull();
  });

  it('gives up on a PDF that takes too long to open and frees it', async () => {
    serve();
    engine.getDocument.mockImplementation(() => ({
      promise: new Promise(() => undefined),
      destroy: engine.destroy,
    }));
    render(<PdfPreview {...props} />);
    expect(
      await screen.findByText('Preview not available: the PDF took too long to open.')
    ).toBeInTheDocument();
    expect(engine.destroy).toHaveBeenCalled();
  });

  it('goes back a page with the button', async () => {
    serve();
    openWith({ numPages: 3 });
    render(<PdfPreview {...props} />);
    await screen.findByText('drawn page 1');
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    await screen.findByText('drawn page 2');
    fireEvent.click(screen.getByRole('button', { name: 'Previous page' }));
    expect(await screen.findByText('drawn page 1')).toBeInTheDocument();
  });

  it('keeps the page number when the box is left without typing', async () => {
    serve();
    openWith({ numPages: 3 });
    render(<PdfPreview {...props} />);
    await screen.findByText('drawn page 1');
    const box = screen.getByLabelText('Page number');
    fireEvent.focus(box);
    fireEvent.blur(box);
    expect(box).toHaveValue('1');
  });

  it('ignores keys pressed inside the page itself', async () => {
    serve();
    openWith({ numPages: 3 });
    render(<PdfPreview {...props} />);
    await screen.findByText('drawn page 1');
    const calls = engine.renderPage.mock.calls.length;
    fireEvent.keyDown(screen.getByTestId('pdf-page-host'), { key: 'PageDown' });
    await act(async () => {
      await Promise.resolve();
    });
    expect(engine.renderPage).toHaveBeenCalledTimes(calls);
  });

  it('keeps the old page on screen until the new one is drawn', async () => {
    serve();
    openWith({ numPages: 3 });
    render(<PdfPreview {...props} />);
    await screen.findByText('drawn page 1');
    const gate: { release: (value: unknown) => void } = { release: () => undefined };
    engine.renderPage.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          gate.release = resolve;
        })
    );
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    await waitFor(() => {
      expect(engine.renderPage).toHaveBeenCalledTimes(2);
    });
    expect(screen.getByText('drawn page 1')).toBeInTheDocument();
    expect(engine.disposed).not.toHaveBeenCalled();
    const element = document.createElement('div');
    element.textContent = 'drawn page 2';
    await act(() => {
      gate.release({ element, scale: 1, dispose: engine.disposed });
      return Promise.resolve();
    });
    expect(screen.queryByText('drawn page 1')).toBeNull();
    expect(engine.disposed).toHaveBeenCalledTimes(1);
  });

  it('shows the card for a failure that is not an Error', async () => {
    serve();
    const reason: unknown = 'plain text';
    engine.getDocument.mockImplementation(() => ({
      promise: Promise.resolve().then(() => {
        throw reason;
      }),
      destroy: engine.destroy,
    }));
    render(<PdfPreview {...props} />);
    expect(
      await screen.findByText('Preview not available: the PDF viewer could not open this file.')
    ).toBeInTheDocument();
  });

  it('shows nothing from a failed open after unmounting', async () => {
    serve();
    const gate: { fail: (error: unknown) => void } = { fail: () => undefined };
    engine.getDocument.mockImplementation(() => ({
      promise: new Promise((_resolve, reject) => {
        gate.fail = reject;
      }),
      destroy: engine.destroy,
    }));
    const { unmount, container } = render(<PdfPreview {...props} />);
    await waitFor(() => {
      expect(engine.getDocument).toHaveBeenCalled();
    });
    unmount();
    await act(() => {
      gate.fail(new Error('late'));
      return Promise.resolve();
    });
    expect(container).toBeEmptyDOMElement();
  });
});
