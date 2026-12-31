import { photoFixture as fixture } from '../../test/photoFixtures';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { PhotoError } from '../../lib/photo';

const run = vi.hoisted(() => ({ decodeInWorker: vi.fn() }));
vi.mock('../../lib/photoRun', () => run);

const { PhotoPreview } = await import('./PhotoPreview');

const props = { url: 'https://example.com/a.heic', filename: 'a.heic', contentType: 'image/heic' };

/** What the browser does with the first address it is given: shows it, or fails to. */
let browserShows = false;
const revoked: string[] = [];
let counter = 0;
const created: Blob[] = [];

/** When set, the browser's answer waits until the test calls it. */
let held: Array<() => void> | null = null;

class FakeImage extends EventTarget {
  set src(_value: string) {
    const answer = () => {
      this.dispatchEvent(new Event(browserShows ? 'load' : 'error'));
    };
    if (held) held.push(answer);
    else queueMicrotask(answer);
  }
}

function serve(bytes: Uint8Array | { status: number }) {
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValue(
        bytes instanceof Uint8Array
          ? { ok: true, status: 200, arrayBuffer: () => Promise.resolve(bytes.buffer) }
          : { ok: false, status: bytes.status }
      )
  );
}

beforeEach(() => {
  browserShows = false;
  held = null;
  revoked.length = 0;
  created.length = 0;
  counter = 0;
  run.decodeInWorker.mockReset();
  vi.stubGlobal('Image', FakeImage);
  URL.createObjectURL = (blob: Blob | MediaSource) => {
    created.push(blob as Blob);
    return `blob:test/${++counter}`;
  };
  URL.revokeObjectURL = (address: string) => {
    revoked.push(address);
  };
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('PhotoPreview: the order of the attempts', () => {
  it('shows what the browser can show itself and never starts the worker', async () => {
    browserShows = true;
    serve(fixture('plain.heic'));
    render(<PhotoPreview {...props} />);
    await screen.findByRole('img', { name: 'a.heic' });
    await waitFor(() => {
      expect(screen.getByRole('img', { name: 'a.heic' })).toHaveAttribute(
        'src',
        expect.stringMatching(/^blob:test\//)
      );
    });
    expect(created[0].type).toBe('image/heic');
    expect(run.decodeInWorker).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('gives the browser the type of the data, not of the name', async () => {
    browserShows = true;
    serve(fixture('lzw.tif'));
    render(<PhotoPreview {...props} filename="a.heic" />);
    await screen.findByRole('img');
    expect(created[0].type).toBe('image/tiff');
  });

  it('names a BigTIFF, which nothing here reads, instead of calling it damaged', async () => {
    serve(Uint8Array.from([0x4d, 0x4d, 0, 0x2b, 0, 8, 0, 0]));
    render(<PhotoPreview {...props} filename="a.tif" />);
    expect(await screen.findByText(/this kind of TIFF \(BigTIFF\)/)).toBeInTheDocument();
    expect(run.decodeInWorker).not.toHaveBeenCalled();
  });

  it('decodes the same bytes in the worker when the browser cannot, and drops the first address', async () => {
    const decoded = new Blob(['png']);
    run.decodeInWorker.mockResolvedValue({ blob: decoded, width: 64, height: 48 });
    serve(fixture('plain.heic'));
    render(<PhotoPreview {...props} />);
    await screen.findByRole('img', { name: 'a.heic' });
    expect(run.decodeInWorker).toHaveBeenCalledTimes(1);
    expect(run.decodeInWorker.mock.calls[0][0]).toBe('heic');
    expect(Array.from(run.decodeInWorker.mock.calls[0][1] as Uint8Array)).toEqual(
      Array.from(fixture('plain.heic'))
    );
    await waitFor(() => {
      expect(revoked).toEqual(['blob:test/1']);
      expect(screen.getByRole('img', { name: 'a.heic' })).toHaveAttribute('src', 'blob:test/2');
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(screen.getByTitle('Rotate')).toBeInTheDocument();
  });

  it('revokes the address that is shown when the viewer goes away, and stops the worker', async () => {
    let signal: AbortSignal | undefined;
    run.decodeInWorker.mockImplementation((_format: string, _bytes: Uint8Array, s: AbortSignal) => {
      signal = s;
      return Promise.resolve({ blob: new Blob(['x']), width: 1, height: 1 });
    });
    serve(fixture('plain.heic'));
    const view = render(<PhotoPreview {...props} />);
    await screen.findByRole('img');
    view.unmount();
    expect(revoked).toContain('blob:test/2');
    expect(signal?.aborted).toBe(true);
  });

  it('starts no worker when the viewer closes while the browser is trying', async () => {
    held = [];
    serve(fixture('plain.heic'));
    const view = render(<PhotoPreview {...props} />);
    await waitFor(() => {
      expect(held).toHaveLength(1);
    });
    view.unmount();
    held[0]();
    // the first revoke is the cleanup of the viewer; the second is the attempt ending
    await waitFor(() => {
      expect(revoked).toHaveLength(2);
    });
    expect(run.decodeInWorker).not.toHaveBeenCalled();
    expect(new Set(revoked)).toEqual(new Set(['blob:test/1']));
  });

  it('makes no address for a picture that finished after the viewer closed', async () => {
    let finish: (() => void) | undefined;
    const decoding = new Promise((resolve) => {
      finish = () => {
        resolve({ blob: new Blob(['x']), width: 1, height: 1 });
      };
    });
    run.decodeInWorker.mockReturnValue(decoding);
    serve(fixture('plain.heic'));
    const view = render(<PhotoPreview {...props} />);
    await waitFor(() => {
      expect(run.decodeInWorker).toHaveBeenCalled();
    });
    view.unmount();
    finish?.();
    // the viewer's own continuation was attached to this promise first, so it has run by now
    await decoding;
    expect(created).toHaveLength(1);
  });

  it('says how many pages a TIFF has and shows the first', async () => {
    browserShows = true;
    serve(fixture('pages.tif'));
    render(<PhotoPreview {...props} filename="a.tif" contentType="image/tiff" />);
    expect(await screen.findByRole('status')).toHaveTextContent(
      'This file has 2 pages. The first is shown.'
    );
  });

  it('shows another kind of picture that has a HEIC name through the browser', async () => {
    browserShows = true;
    serve(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0]));
    render(<PhotoPreview {...props} />);
    await screen.findByRole('img');
    expect(created[0].type).toBe('image/jpeg');
  });
});

const card = (reason: RegExp) =>
  waitFor(() => {
    expect(screen.getByText(reason)).toBeInTheDocument();
  });

describe('PhotoPreview: failures show the card', () => {
  it.each([
    ['damaged', new PhotoError('damaged', 'x'), /file is damaged/],
    ['unsupported', new PhotoError('unsupported', 'x'), /browser cannot show/],
    ['unavailable', new PhotoError('unavailable', 'x'), /photo viewer could not be loaded/],
    ['timeout', new PhotoError('timeout', 'x'), /took too long/],
    ['too large', new PhotoError('too-large', 'x', 60_000_000), /60 megapixels/],
    ['unknown', new Error('boom'), /file is damaged/],
  ])('when the worker fails: %s', async (_name, error, reason) => {
    run.decodeInWorker.mockRejectedValue(error);
    serve(fixture('plain.heic'));
    render(<PhotoPreview {...props} />);
    await card(reason);
    expect(screen.getByText(/Preview not available/)).toBeInTheDocument();
    expect(revoked).toEqual(['blob:test/1']);
  });

  it('refuses from the header when the pixels are over the limit, with nothing decoded', async () => {
    const huge = new Uint8Array(46);
    huge.set([0x49, 0x49, 0x2a, 0, 8, 0, 0, 0, 2, 0]);
    const view = new DataView(huge.buffer);
    [
      [10, 256, 10_000],
      [22, 257, 10_000],
    ].forEach(([at, tag, value]) => {
      view.setUint16(at, tag, true);
      view.setUint16(at + 2, 4, true);
      view.setUint32(at + 4, 1, true);
      view.setUint32(at + 8, value, true);
    });
    serve(huge);
    render(<PhotoPreview {...props} />);
    await card(/100 megapixels, and 50 is the most/);
    expect(run.decodeInWorker).not.toHaveBeenCalled();
    expect(created).toHaveLength(0);
  });

  it('says a TIFF with no usable header is damaged without starting anything', async () => {
    serve(new Uint8Array([0x49, 0x49, 0x2a, 0, 8, 0, 0, 0, 0, 0]));
    render(<PhotoPreview {...props} />);
    await card(/file is damaged/);
    expect(run.decodeInWorker).not.toHaveBeenCalled();
  });

  it('says data that is no picture at all is damaged', async () => {
    serve(Uint8Array.from('words, not a photo', (c) => c.charCodeAt(0)));
    render(<PhotoPreview {...props} />);
    await card(/file is damaged/);
  });

  it('says a picture of another kind that the browser cannot show is damaged', async () => {
    serve(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0]));
    render(<PhotoPreview {...props} />);
    await card(/file is damaged/);
    expect(run.decodeInWorker).not.toHaveBeenCalled();
  });

  it('says so when the file is gone or cannot be loaded', async () => {
    serve({ status: 404 });
    const onGone = vi.fn();
    render(<PhotoPreview {...props} onGone={onGone} />);
    await card(/no longer available/);
    expect(onGone).toHaveBeenCalled();
  });

  it('refuses a body over 30 MB without looking at it', async () => {
    serve(new Uint8Array(31 * 1024 * 1024));
    render(<PhotoPreview {...props} />);
    await card(/larger than 30 MB/);
    expect(created).toHaveLength(0);
  });

  it('shows the card when the shown picture then fails to load', async () => {
    browserShows = true;
    serve(fixture('plain.heic'));
    render(<PhotoPreview {...props} />);
    fireEvent.error(await screen.findByRole('img'));
    await card(/browser could not show this photo/);
  });
});
