import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { tar, zip } from '../../test/archives';
import { ArchivePreview } from './ArchivePreview';

const FILES = { 'a.txt': 'hello', 'dir/b.txt': '0123456789' };
const ZIP = zip(FILES, ['a.txt', 'dir']);
const TGZ = tar(FILES, ['a.txt', 'dir'], { compress: true });

interface Server {
  readonly requests: { method: string; range: string | null }[];
  readonly bytesSent: () => number;
}

/** A server for one file: 206 for a range inside it, the whole file for a plain GET, a status for a failure. */
function serve(file: Uint8Array, status = 200): Server {
  const requests: Server['requests'] = [];
  let sent = 0;
  vi.spyOn(globalThis, 'fetch').mockImplementation((_url, init) => {
    const range = new Headers(init?.headers).get('Range');
    requests.push({ method: init?.method ?? 'GET', range });
    if (status !== 200) return Promise.resolve(new Response('', { status }));
    const match = range ? /^bytes=(\d+)-(\d+)$/.exec(range) : null;
    if (match) {
      const part = file.slice(Number(match[1]), Number(match[2]) + 1);
      sent += part.length;
      return Promise.resolve(new Response(new Uint8Array(part), { status: 206 }));
    }
    sent += file.length;
    return Promise.resolve(new Response(new Uint8Array(file), { status: 200 }));
  });
  return { requests, bytesSent: () => sent };
}

const props = { url: '/abc/a.zip', filename: 'a.zip', contentType: 'application/zip' };

beforeEach(() => {
  vi.restoreAllMocks();
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('ArchivePreview', () => {
  it('lists a ZIP with a few range requests and no whole GET', async () => {
    const server = serve(ZIP);
    render(<ArchivePreview {...props} size={ZIP.length} />);
    expect(screen.getByText('Loading...')).toBeInTheDocument();
    expect(await screen.findByText('dir/b.txt')).toBeInTheDocument();
    expect(screen.getByText(/3 entries, 15 Bytes when unpacked/)).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Contents of a.zip' })).toHaveAttribute(
      'tabindex',
      '0'
    );
    expect(server.requests.length).toBeGreaterThan(0);
    expect(server.requests.every((r) => r.range?.startsWith('bytes='))).toBe(true);
    expect(server.bytesSent()).toBeLessThanOrEqual(ZIP.length);
  });

  it('lists a gzipped TAR with one GET and stops reading when done', async () => {
    const server = serve(TGZ);
    render(<ArchivePreview {...props} url="/abc/a.tar.gz" filename="a.tar.gz" size={TGZ.length} />);
    expect(await screen.findByText('dir/b.txt')).toBeInTheDocument();
    expect(server.requests).toEqual([{ method: 'GET', range: null }]);
  });

  it('reads a file with a download limit with exactly one GET, and a TAR the same way', async () => {
    const server = serve(ZIP);
    render(<ArchivePreview {...props} size={ZIP.length} limited />);
    expect(await screen.findByText('dir/b.txt')).toBeInTheDocument();
    expect(server.requests).toEqual([{ method: 'GET', range: null }]);

    vi.restoreAllMocks();
    const tarServer = serve(TGZ);
    render(<ArchivePreview {...props} url="/x/b.tgz" filename="b.tgz" size={TGZ.length} limited />);
    await waitFor(() => {
      expect(screen.getAllByText('dir/b.txt')).toHaveLength(2);
    });
    expect(tarServer.requests).toEqual([{ method: 'GET', range: null }]);
  });

  it('shows the card, with no request, for a limited file over 25 MB or of unknown size', () => {
    const server = serve(ZIP);
    const { unmount } = render(<ArchivePreview {...props} size={26 * 1024 * 1024} limited />);
    expect(
      screen.getByText(/Preview not available: .*download limit.*too large/)
    ).toBeInTheDocument();
    unmount();
    render(<ArchivePreview {...props} limited />);
    expect(screen.getByText(/Preview not available: .*too large/)).toBeInTheDocument();
    expect(server.requests).toEqual([]);
  });

  it('lists a decrypted file from its blob address, whatever its size', async () => {
    serve(ZIP);
    render(<ArchivePreview {...props} url="blob:http://x/1" size={ZIP.length} />);
    expect(await screen.findByText('dir/b.txt')).toBeInTheDocument();
  });

  it('keeps listing when the file is then said to have a limit', async () => {
    const server = serve(ZIP);
    const { rerender } = render(<ArchivePreview {...props} size={ZIP.length} />);
    await screen.findByText('dir/b.txt');
    const before = server.requests.length;
    rerender(<ArchivePreview {...props} size={ZIP.length} limited />);
    expect(screen.getByText('dir/b.txt')).toBeInTheDocument();
    expect(server.requests.length).toBe(before);
  });

  it('says a ZIP of unknown size cannot be listed, and so does a name that is no archive', () => {
    const server = serve(ZIP);
    const { unmount } = render(<ArchivePreview {...props} />);
    expect(screen.getByText(/size of the file is not known/)).toBeInTheDocument();
    unmount();
    render(<ArchivePreview {...props} filename="a.txt" size={10} />);
    expect(screen.getByText(/not a kind of archive/)).toBeInTheDocument();
    expect(server.requests).toEqual([]);
  });

  it.each([404, 410])('says the file is gone on a %i and calls onGone once', async (status) => {
    serve(ZIP, status);
    const onGone = vi.fn();
    render(<ArchivePreview {...props} size={ZIP.length} onGone={onGone} />);
    expect(
      await screen.findByText('Preview not available: this file is no longer available.')
    ).toBeInTheDocument();
    expect(onGone).toHaveBeenCalledTimes(1);
  });

  it('says the file could not be loaded for any other failure, of ranges, streams and whole files', async () => {
    for (const extra of [{ limited: true }, { filename: 'a.tgz' }, {}]) {
      vi.restoreAllMocks();
      serve(ZIP, 500);
      const onGone = vi.fn();
      const { unmount } = render(
        <ArchivePreview {...props} size={ZIP.length} onGone={onGone} {...extra} />
      );
      expect(
        await screen.findByText('Preview not available: the file could not be loaded.')
      ).toBeInTheDocument();
      expect(onGone).not.toHaveBeenCalled();
      unmount();
    }
  });

  it('says the file could not be loaded when the network fails', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('offline'));
    render(<ArchivePreview {...props} size={ZIP.length} />);
    expect(await screen.findByText(/the file could not be loaded/)).toBeInTheDocument();
  });

  it('shows the card with the reason when the data is not an archive', async () => {
    serve(new TextEncoder().encode('this is only text, '.repeat(50)));
    render(<ArchivePreview {...props} size={900} />);
    expect(await screen.findByText(/Preview not available: this is not a ZIP/)).toBeInTheDocument();
    expect(screen.getByText('a.zip')).toBeInTheDocument();
  });

  it('shows the card when a TAR body is missing, and when the server ignores ranges', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 200 }));
    const { unmount } = render(<ArchivePreview {...props} filename="a.tgz" size={500} />);
    expect(await screen.findByText(/the server sent no data/)).toBeInTheDocument();
    unmount();
    vi.restoreAllMocks();
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(new Uint8Array(ZIP), { status: 200 })
    );
    render(<ArchivePreview {...props} size={ZIP.length} />);
    expect(await screen.findByText(/does not answer partial requests/)).toBeInTheDocument();
  });

  it('aborts its requests when it unmounts', async () => {
    let signal: AbortSignal | undefined;
    vi.spyOn(globalThis, 'fetch').mockImplementation((_url, init) => {
      signal = init?.signal ?? undefined;
      return new Promise(() => undefined);
    });
    const { unmount } = render(<ArchivePreview {...props} size={ZIP.length} />);
    await waitFor(() => {
      expect(signal).toBeDefined();
    });
    unmount();
    expect(signal?.aborted).toBe(true);
  });

  it('gives up after the time limit and says so', async () => {
    vi.useFakeTimers();
    vi.spyOn(globalThis, 'fetch').mockImplementation((_url, init) => {
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('aborted', 'AbortError'));
        });
      });
    });
    render(<ArchivePreview {...props} size={ZIP.length} />);
    await vi.advanceTimersByTimeAsync(30_001);
    vi.useRealTimers();
    expect(await screen.findByText(/took too long/)).toBeInTheDocument();
  });

  it('shows the incomplete note of a list that stopped early', async () => {
    const many = Object.fromEntries(Array.from({ length: 6000 }, (_, i) => [`f${i}`, '']));
    const big = zip(many, ['.']);
    serve(big);
    render(<ArchivePreview {...props} size={big.length} />);
    expect(await screen.findByText(/Showing the first 5,000/)).toBeInTheDocument();
    expect(screen.getByText(/6,000 entries/)).toBeInTheDocument();
    const table = screen.getByRole('table', { name: 'Files in a.zip' });
    expect(table.querySelectorAll('tbody tr')).toHaveLength(5000);
  }, 30_000);
});
