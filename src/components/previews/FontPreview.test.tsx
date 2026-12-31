import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { FontPreview } from './FontPreview';

const props = { url: 'https://example.com/a.ttf', filename: 'a.ttf', contentType: 'font/ttf' };

const added: Array<{ family: string }> = [];
const removed: Array<{ family: string }> = [];
let loadResult: 'ok' | 'reject' | 'hold' | 'hold-reject' = 'ok';
let finishLoad: (() => void) | undefined;
let failLoad: (() => void) | undefined;

class Face {
  readonly family: string;
  constructor(family: string) {
    this.family = family;
  }
  load() {
    if (loadResult === 'reject') return Promise.reject(new Error('bad font'));
    if (loadResult === 'hold-reject') {
      return new Promise<Face>((_resolve, reject) => {
        failLoad = () => {
          reject(new Error('bad font'));
        };
      });
    }
    if (loadResult === 'hold') {
      return new Promise<Face>((resolve) => {
        finishLoad = () => {
          resolve(this);
        };
      });
    }
    return Promise.resolve(this);
  }
}

function serve(body: Uint8Array | { status: number } | 'network') {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockImplementation(() => {
      if (body === 'network') return Promise.reject(new TypeError('network'));
      return Promise.resolve(
        body instanceof Uint8Array
          ? { ok: true, status: 200, arrayBuffer: () => Promise.resolve(body.buffer) }
          : { ok: false, status: body.status }
      );
    })
  );
}

beforeEach(() => {
  added.length = 0;
  removed.length = 0;
  loadResult = 'ok';
  vi.stubGlobal('FontFace', Face);
  Object.defineProperty(document, 'fonts', {
    configurable: true,
    value: {
      add: (f: { family: string }) => added.push(f),
      delete: (f: { family: string }) => removed.push(f),
    },
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(document, 'fonts');
});

describe('FontPreview', () => {
  it('shows the alphabet, digits, punctuation and the sample sentence at several sizes', async () => {
    serve(new Uint8Array([0, 1, 0, 0]));
    render(<FontPreview {...props} />);
    expect(await screen.findByText('ABCDEFGHIJKLMNOPQRSTUVWXYZ')).toBeInTheDocument();
    expect(screen.getByText('abcdefghijklmnopqrstuvwxyz')).toBeInTheDocument();
    expect(screen.getByText('0123456789')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Punctuation' })).toBeInTheDocument();
    const sentences = screen.getAllByLabelText(/^The quick brown fox .* at \d+ pixels$/);
    expect(sentences).toHaveLength(6);
    expect(sentences[0]).toHaveStyle({ fontSize: '12px' });
    expect(sentences[5]).toHaveStyle({ fontSize: '72px' });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('uses a random family name that the page does not already use', async () => {
    serve(new Uint8Array([0, 1, 0, 0]));
    render(<FontPreview {...props} />);
    await screen.findByText('0123456789');
    expect(added).toHaveLength(1);
    expect(added[0].family).toMatch(/^flow-preview-[0-9a-f]{24}$/);
    expect(screen.getByText('0123456789').style.fontFamily).toContain(added[0].family);
  });

  it('removes the font when the viewer closes', async () => {
    serve(new Uint8Array([0, 1, 0, 0]));
    const view = render(<FontPreview {...props} />);
    await screen.findByText('0123456789');
    expect(removed).toHaveLength(0);
    view.unmount();
    expect(removed).toEqual(added);
  });

  it('does not leave the font on the page when it closes before the font has loaded', async () => {
    loadResult = 'hold';
    serve(new Uint8Array([0, 1, 0, 0]));
    const view = render(<FontPreview {...props} />);
    await waitFor(() => {
      expect(fetch).toHaveBeenCalled();
    });
    await waitFor(() => {
      expect(screen.getByText('Loading...')).toBeInTheDocument();
    });
    view.unmount();
    finishLoad?.();
    // whatever was added is taken away again
    await waitFor(() => {
      expect(removed).toHaveLength(1);
    });
    expect(removed).toEqual(added);
    expect(screen.queryByText('0123456789')).toBeNull();
  });

  it('shows nothing when the browser rejects the font after the viewer closed', async () => {
    loadResult = 'hold-reject';
    serve(new Uint8Array([0, 1, 0, 0]));
    const view = render(<FontPreview {...props} />);
    await waitFor(() => {
      expect(screen.getByText('Loading...')).toBeInTheDocument();
    });
    await waitFor(() => {
      expect(failLoad).toBeDefined();
    });
    view.unmount();
    failLoad?.();
    await act(() => Promise.resolve());
    expect(added).toHaveLength(0);
  });

  it('lets you type your own text, up to the limit', async () => {
    serve(new Uint8Array([0, 1, 0, 0]));
    render(<FontPreview {...props} />);
    const box = await screen.findByLabelText('Type your own text');
    expect(box).toHaveAttribute('maxlength', '200');
    fireEvent.change(box, { target: { value: 'Hello 123' } });
    expect(screen.getByLabelText('Your text in a.ttf')).toHaveTextContent('Hello 123');
    fireEvent.change(box, { target: { value: 'x'.repeat(500) } });
    expect(screen.getByLabelText('Your text in a.ttf').textContent).toHaveLength(200);
  });

  it('shows the card for a font the browser rejects', async () => {
    loadResult = 'reject';
    serve(new Uint8Array([1, 2, 3]));
    render(<FontPreview {...props} />);
    expect(await screen.findByText(/could not read this font/)).toBeInTheDocument();
    expect(added).toHaveLength(0);
  });

  it('shows the card when the browser has no font loading', async () => {
    vi.stubGlobal('FontFace', undefined);
    serve(new Uint8Array([1, 2, 3]));
    render(<FontPreview {...props} />);
    expect(await screen.findByText(/cannot show fonts from a file/)).toBeInTheDocument();
  });

  it('shows the card for a font over 10 MB', async () => {
    serve(new Uint8Array(10 * 1024 * 1024 + 1));
    render(<FontPreview {...props} />);
    expect(await screen.findByText(/larger than 10 MB/)).toBeInTheDocument();
    expect(added).toHaveLength(0);
  });

  it('does not blame the file for a request that failed, and says when it is gone', async () => {
    serve('network');
    const first = render(<FontPreview {...props} />);
    expect(await screen.findByText(/the file could not be loaded/)).toBeInTheDocument();
    first.unmount();
    serve({ status: 404 });
    const onGone = vi.fn();
    render(<FontPreview {...props} onGone={onGone} />);
    expect(await screen.findByText(/no longer available/)).toBeInTheDocument();
    expect(onGone).toHaveBeenCalled();
  });
});
