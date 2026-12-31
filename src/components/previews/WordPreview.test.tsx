import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { OfficeError } from '../../lib/office/office';

const run = vi.hoisted(() => ({ convertInWorker: vi.fn() }));
vi.mock('../../lib/wordRun', () => run);

const { WordPreview, wordNote } = await import('./WordPreview');

const props = {
  url: 'https://example.com/a.docx',
  filename: 'a.docx',
  contentType: 'application/x',
};
const RESULT = {
  html: '<h1>Title</h1><p>Body <a href="javascript:x()">bad</a> <a href="https://a.example/">ok</a></p>',
  chars: 9,
  cut: false,
  byElements: false,
  skippedImages: 0,
};

function serve(body: Uint8Array | { status: number }) {
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValue(
        body instanceof Uint8Array
          ? { ok: true, status: 200, arrayBuffer: () => Promise.resolve(body.buffer) }
          : { ok: false, status: body.status }
      )
  );
}

beforeEach(() => {
  run.convertInWorker.mockReset();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('WordPreview', () => {
  it('shows the cleaned text under a line that says it is simplified', async () => {
    run.convertInWorker.mockResolvedValue(RESULT);
    serve(new Uint8Array([1]));
    render(<WordPreview {...props} />);
    expect(await screen.findByRole('heading', { name: 'Title' })).toBeInTheDocument();
    expect(screen.getByText('Simplified preview: layout and fonts may differ')).toBeInTheDocument();
    expect(screen.getByLabelText('Text of a.docx')).toHaveAttribute('tabindex', '0');
    expect(screen.getByText('bad').closest('a')).not.toHaveAttribute('href');
    const link = screen.getByText('ok').closest('a');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.queryByRole('status')).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('says when the text was cut and when pictures were left out', async () => {
    run.convertInWorker.mockResolvedValue({
      ...RESULT,
      chars: 2_000_000,
      cut: true,
      skippedImages: 3,
    });
    serve(new Uint8Array([1]));
    render(<WordPreview {...props} />);
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Only the first 300,000 of 2,000,000 characters are shown and 3 pictures are left out. Download the file to see all of it.'
    );
  });

  it('shows nothing from a run that was stopped, even if it ends later', async () => {
    run.convertInWorker.mockReturnValue(
      new Promise<typeof RESULT>((resolve) => {
        setTimeout(() => {
          resolve(RESULT);
        }, 300);
      })
    );
    serve(new Uint8Array([1]));
    const view = render(<WordPreview {...props} />);
    await waitFor(() => {
      expect(run.convertInWorker).toHaveBeenCalled();
    });
    view.unmount();
    await new Promise((resolve) => setTimeout(resolve, 450));
    expect(screen.queryByRole('heading')).toBeNull();
  });

  it('hands the worker a signal that is aborted when the viewer closes', async () => {
    let signal: AbortSignal | undefined;
    run.convertInWorker.mockImplementation((_bytes: Uint8Array, s: AbortSignal) => {
      signal = s;
      return Promise.resolve(RESULT);
    });
    serve(new Uint8Array([1]));
    const view = render(<WordPreview {...props} />);
    await screen.findByRole('heading');
    view.unmount();
    expect(signal?.aborted).toBe(true);
  });

  it.each([
    ['password', /protected with a password/],
    ['macros', /macros/],
    ['wrong-type', /not a Word \(\.docx\) document/],
    ['doctype', /document type declaration/],
    ['too-large', /unpacks to more data/],
    ['timeout', /took too long/],
    ['unavailable', /viewer could not be loaded/],
    ['unsupported', /browser cannot show/],
    ['damaged', /damaged/],
  ] as const)('shows the card with the reason when the file fails: %s', async (code, reason) => {
    run.convertInWorker.mockRejectedValue(new OfficeError(code));
    serve(new Uint8Array([1]));
    render(<WordPreview {...props} />);
    expect(await screen.findByText(reason)).toBeInTheDocument();
    expect(screen.getByText(/Preview not available/)).toBeInTheDocument();
  });

  it('shows the damaged card for an error of any other kind', async () => {
    run.convertInWorker.mockRejectedValue(new Error('boom'));
    serve(new Uint8Array([1]));
    render(<WordPreview {...props} />);
    expect(await screen.findByText(/damaged/)).toBeInTheDocument();
  });

  it('does not blame the file for a failed request, and tells the page when it is gone', async () => {
    const onGone = vi.fn();
    serve({ status: 404 });
    render(<WordPreview {...props} onGone={onGone} />);
    expect(
      await screen.findByText(/no longer available|has been deleted|expired/i)
    ).toBeInTheDocument();
    expect(onGone).toHaveBeenCalled();
    expect(run.convertInWorker).not.toHaveBeenCalled();
    cleanup();
    serve({ status: 500 });
    render(<WordPreview {...props} />);
    expect(
      await screen.findByText(/could not be loaded|could not be reached|try again/i)
    ).toBeInTheDocument();
    expect(screen.queryByText(/damaged/)).toBeNull();
  });

  it('refuses a file over 10 MB without starting a worker', async () => {
    serve(new Uint8Array(10 * 1024 * 1024 + 1));
    render(<WordPreview {...props} />);
    expect(await screen.findByText(/larger than 10 MB/)).toBeInTheDocument();
    expect(run.convertInWorker).not.toHaveBeenCalled();
  });

  it('shows that it is loading first', async () => {
    run.convertInWorker.mockReturnValue(new Promise(() => undefined));
    serve(new Uint8Array([1]));
    render(<WordPreview {...props} />);
    expect(screen.getByText('Loading...')).toBeInTheDocument();
    await waitFor(() => {
      expect(run.convertInWorker).toHaveBeenCalled();
    });
    expect(screen.getByText('Loading...')).toBeInTheDocument();
  });
});

describe('wordNote', () => {
  it('is null when everything is shown', () => {
    expect(wordNote(RESULT)).toBeNull();
    expect(wordNote({ ...RESULT, skippedImages: 1 })).toMatch(/^1 pictures are left out/);
  });

  it('says that a document with too many elements is cut', () => {
    expect(wordNote({ ...RESULT, cut: true, byElements: true })).toMatch(
      /^Only the first part is shown, because the document has more than 20,000 elements/
    );
  });
});
