import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { DownloadPage } from './Download';
import type { DownloadConfig } from '../types/config';

/** HEAD answers with the given X-Remaining-Downloads; any other request goes to `onGet`. */
function stubServer(remaining: string | null, onGet?: () => Response) {
  return vi.spyOn(global, 'fetch').mockImplementation((_input, init) => {
    if (init?.method === 'HEAD') {
      const headers = new Headers();
      if (remaining !== null) headers.set('X-Remaining-Downloads', remaining);
      return Promise.resolve({ ok: true, headers } as Response);
    }
    return Promise.resolve(onGet?.() ?? ({ ok: true } as Response));
  });
}

const getCalls = (spy: ReturnType<typeof stubServer>) =>
  spy.mock.calls.filter(([, init]) => init?.method !== 'HEAD');

describe('DownloadPage', () => {
  const originalConfig = window.__CONFIG__;

  beforeEach(() => {
    localStorage.clear();
    document.documentElement.classList.remove('dark');
    window.__CONFIG__ = {
      webAddress: 'https://transfer.sh/',
      hostname: 'transfer.sh',
      filename: 'test-file.txt',
      contentType: 'text/plain',
      contentLength: '1024',
      downloadUrl: 'https://transfer.sh/abc123/test-file.txt',
    } as DownloadConfig;
  });

  afterEach(() => {
    window.__CONFIG__ = originalConfig;
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('renders filename in heading', () => {
    render(<DownloadPage />);
    expect(screen.getByRole('heading', { name: 'test-file.txt' })).toBeInTheDocument();
  });

  it('renders content type', () => {
    render(<DownloadPage />);
    const contentTypes = screen.getAllByText('text/plain');
    expect(contentTypes.length).toBeGreaterThan(0);
  });

  it('renders formatted file size', () => {
    render(<DownloadPage />);
    expect(screen.getByText('1 KB')).toBeInTheDocument();
  });

  it('renders download button', () => {
    render(<DownloadPage />);
    const downloadLink = screen.getByRole('link', { name: /Download/i });
    expect(downloadLink).toHaveAttribute(
      'href',
      'https://transfer.sh/download/abc123/test-file.txt'
    );
    expect(downloadLink).toHaveAttribute('download', 'test-file.txt');
  });

  it('renders copy link button', () => {
    render(<DownloadPage />);
    expect(screen.getByText('Copy Link')).toBeInTheDocument();
  });

  it('copies link to clipboard when copy button clicked', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });

    render(<DownloadPage />);

    await act(async () => {
      fireEvent.click(screen.getByText('Copy Link'));
    });

    expect(writeText).toHaveBeenCalledWith('https://transfer.sh/abc123/test-file.txt');
    await waitFor(() => {
      expect(screen.getByText('Copied!')).toBeInTheDocument();
    });
  });

  it('renders delete button', () => {
    render(<DownloadPage />);
    expect(screen.getByText('Delete')).toBeInTheDocument();
  });

  it('opens delete modal when delete clicked', () => {
    render(<DownloadPage />);
    fireEvent.click(screen.getByText('Delete'));
    expect(screen.getByText('Delete File')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Deletion token')).toBeInTheDocument();
  });

  it('closes delete modal when cancel clicked', () => {
    render(<DownloadPage />);
    fireEvent.click(screen.getByText('Delete'));
    fireEvent.click(screen.getByText('Cancel'));
    expect(screen.queryByText('Delete File')).not.toBeInTheDocument();
  });

  it('renders header with upload link', () => {
    render(<DownloadPage />);
    expect(screen.getByText('Upload Files')).toBeInTheDocument();
  });

  it('renders footer', () => {
    render(<DownloadPage />);
    expect(screen.getByLabelText('GitHub')).toBeInTheDocument();
  });

  it('renders image preview for image type', async () => {
    stubServer('n/a');
    window.__CONFIG__ = {
      ...window.__CONFIG__,
      previewType: 'image',
    } as DownloadConfig;

    render(<DownloadPage />);
    expect(await screen.findByRole('img')).toBeInTheDocument();
  });

  it('renders video preview for video type', async () => {
    stubServer('n/a');
    window.__CONFIG__ = {
      ...window.__CONFIG__,
      previewType: 'video',
      contentType: 'video/mp4',
    } as DownloadConfig;

    const { container } = render(<DownloadPage />);
    await waitFor(() => expect(container.querySelector('video')).toBeInTheDocument());
  });

  it('renders audio preview for audio type', async () => {
    stubServer('n/a');
    window.__CONFIG__ = {
      ...window.__CONFIG__,
      previewType: 'audio',
    } as DownloadConfig;

    const { container } = render(<DownloadPage />);
    await waitFor(() => expect(container.querySelector('audio')).toBeInTheDocument());
  });

  it('renders generic preview for unknown type', () => {
    window.__CONFIG__ = {
      ...window.__CONFIG__,
      filename: 'blob.bin',
      contentType: 'application/octet-stream',
    } as DownloadConfig;
    render(<DownloadPage />);
    expect(screen.getByText('Preview not available for this file type')).toBeInTheDocument();
  });

  it('formats 0 bytes correctly', () => {
    window.__CONFIG__ = {
      ...window.__CONFIG__,
      contentLength: '0',
    } as DownloadConfig;

    render(<DownloadPage />);
    expect(screen.getByText('0 Bytes')).toBeInTheDocument();
  });

  it('formats large file sizes correctly', () => {
    window.__CONFIG__ = {
      ...window.__CONFIG__,
      contentLength: '1073741824',
    } as DownloadConfig;

    render(<DownloadPage />);
    expect(screen.getByText('1 GB')).toBeInTheDocument();
  });

  it('renders code preview for code type', () => {
    vi.spyOn(global, 'fetch').mockImplementation(() => new Promise(() => {}));

    window.__CONFIG__ = {
      ...window.__CONFIG__,
      previewType: 'code',
      filename: 'test.js',
    } as DownloadConfig;

    render(<DownloadPage />);
    expect(screen.getByText('Loading...')).toBeInTheDocument();
  });

  it('renders markdown preview for markdown type', () => {
    vi.spyOn(global, 'fetch').mockImplementation(() => new Promise(() => {}));

    window.__CONFIG__ = {
      ...window.__CONFIG__,
      previewType: 'markdown',
      filename: 'README.md',
    } as DownloadConfig;

    render(<DownloadPage />);
    expect(screen.getByText('Loading...')).toBeInTheDocument();
  });

  it('deletes file successfully', async () => {
    vi.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
    } as Response);

    render(<DownloadPage />);

    // Open delete modal
    fireEvent.click(screen.getByText('Delete'));

    // Enter deletion token
    const input = screen.getByPlaceholderText('Deletion token');
    fireEvent.change(input, { target: { value: 'my-delete-token' } });

    // Click delete button in modal (the red one with bg-red-600)
    const deleteButtons = screen.getAllByRole('button', { name: 'Delete' });
    const modalDeleteButton = deleteButtons.find((btn) => btn.classList.contains('bg-red-600'))!;

    await act(async () => {
      fireEvent.click(modalDeleteButton);
    });

    await waitFor(() => {
      expect(screen.getByText('File deleted successfully')).toBeInTheDocument();
    });
  });

  it('says the file is no longer available after a successful delete', async () => {
    let deleted = false;
    vi.spyOn(global, 'fetch').mockImplementation((_input, init) => {
      if (init?.method === 'DELETE') {
        deleted = true;
        return Promise.resolve({ ok: true } as Response);
      }
      if (init?.method === 'HEAD') {
        if (deleted) return Promise.resolve({ ok: false, status: 404 } as Response);
        const headers = new Headers({ 'X-Remaining-Downloads': '3' });
        return Promise.resolve({ ok: true, headers } as Response);
      }
      return Promise.resolve({ ok: true } as Response);
    });

    render(<DownloadPage />);
    await screen.findByText('3 downloads left');
    fireEvent.click(screen.getByText('Delete'));
    fireEvent.change(screen.getByPlaceholderText('Deletion token'), {
      target: { value: 'my-delete-token' },
    });
    const modalDelete = screen
      .getAllByRole('button', { name: 'Delete' })
      .find((btn) => btn.classList.contains('bg-red-600'));
    if (!modalDelete) throw new Error('no delete button in the modal');
    await act(async () => {
      fireEvent.click(modalDelete);
    });

    expect(await screen.findByText(/no longer available/)).toBeInTheDocument();
    expect(screen.queryByText('3 downloads left')).toBeNull();
  });

  it('shows error when delete fails', async () => {
    vi.spyOn(global, 'fetch').mockResolvedValue({
      ok: false,
    } as Response);

    render(<DownloadPage />);

    fireEvent.click(screen.getByText('Delete'));

    const input = screen.getByPlaceholderText('Deletion token');
    fireEvent.change(input, { target: { value: 'wrong-token' } });

    const deleteButtons = screen.getAllByRole('button', { name: 'Delete' });
    const modalDeleteButton = deleteButtons.find((btn) => btn.classList.contains('bg-red-600'))!;

    await act(async () => {
      fireEvent.click(modalDeleteButton);
    });

    await waitFor(() => {
      expect(screen.getByText(/Failed to delete file/)).toBeInTheDocument();
    });
  });

  it('shows error on network failure during delete', async () => {
    vi.spyOn(global, 'fetch').mockRejectedValue(new Error('Network error'));

    render(<DownloadPage />);

    fireEvent.click(screen.getByText('Delete'));

    const input = screen.getByPlaceholderText('Deletion token');
    fireEvent.change(input, { target: { value: 'some-token' } });

    const deleteButtons = screen.getAllByRole('button', { name: 'Delete' });
    const modalDeleteButton = deleteButtons.find((btn) => btn.classList.contains('bg-red-600'))!;

    await act(async () => {
      fireEvent.click(modalDeleteButton);
    });

    await waitFor(() => {
      expect(screen.getByText(/Failed to delete file/)).toBeInTheDocument();
    });
  });

  it('does not delete without token', async () => {
    const fetchSpy = vi.spyOn(global, 'fetch');

    render(<DownloadPage />);

    fireEvent.click(screen.getByText('Delete'));

    // Don't enter a token, just click delete
    const deleteButtons = screen.getAllByRole('button', { name: 'Delete' });
    const modalDeleteButton = deleteButtons.find((btn) => btn.classList.contains('bg-red-600'))!;
    fireEvent.click(modalDeleteButton);

    // No DELETE request may be sent (the text preview fetches the file with GET)
    expect(fetchSpy.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(false);
  });

  it('shows loading state during delete', async () => {
    vi.spyOn(global, 'fetch').mockImplementation(() => new Promise(() => {}));

    render(<DownloadPage />);

    fireEvent.click(screen.getByText('Delete'));

    const input = screen.getByPlaceholderText('Deletion token');
    fireEvent.change(input, { target: { value: 'token' } });

    const deleteButtons = screen.getAllByRole('button', { name: 'Delete' });
    const modalDeleteButton = deleteButtons.find((btn) => btn.classList.contains('bg-red-600'))!;

    await act(async () => {
      fireEvent.click(modalDeleteButton);
    });

    expect(screen.getByText('Deleting...')).toBeInTheDocument();
  });

  it('reverts copied state after timeout', async () => {
    vi.useFakeTimers();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });

    render(<DownloadPage />);

    await act(async () => {
      fireEvent.click(screen.getByText('Copy Link'));
    });

    expect(screen.getByText('Copied!')).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(2000);
    });

    expect(screen.getByText('Copy Link')).toBeInTheDocument();
  });

  it('renders sandbox preview for sandbox type', () => {
    window.__CONFIG__ = {
      ...window.__CONFIG__,
      previewType: 'sandbox',
      filename: 'data.bin',
      contentType: 'application/octet-stream',
    } as DownloadConfig;

    render(<DownloadPage />);
    expect(screen.getByText('Preview not available for this file type')).toBeInTheDocument();
  });

  it('shows a message instead of fetching a very large text file', () => {
    const fetchSpy = stubServer('n/a');
    window.__CONFIG__ = {
      ...window.__CONFIG__,
      contentLength: String(5 * 1024 * 1024),
    } as DownloadConfig;

    render(<DownloadPage />);
    expect(screen.getByText(/too large to preview/)).toBeInTheDocument();
    expect(getCalls(fetchSpy)).toHaveLength(0);
  });

  it('never prints "limit" next to an equal-looking size', () => {
    vi.spyOn(global, 'fetch');
    window.__CONFIG__ = {
      ...window.__CONFIG__,
      contentLength: String(1024 * 1024 + 1),
    } as DownloadConfig;

    render(<DownloadPage />);
    const text = screen.getByText(/too large to preview/).textContent;
    expect(text).toContain('1,048,577 bytes, limit 1,048,576 bytes');
  });

  it('shows an extensionless text file as text', async () => {
    stubServer(
      'n/a',
      () =>
        ({
          ok: true,
          arrayBuffer: () => Promise.resolve(new TextEncoder().encode('just words\n').buffer),
          text: () => Promise.resolve('just words\n'),
        }) as Response
    );
    window.__CONFIG__ = {
      ...window.__CONFIG__,
      filename: 'NOTES',
      contentType: 'application/octet-stream',
      contentLength: '11',
      previewType: undefined,
    } as DownloadConfig;

    render(<DownloadPage />);
    await waitFor(() => expect(screen.getByText('just words')).toBeInTheDocument());
  });

  it('keeps the generic card for an extensionless binary file', async () => {
    stubServer(
      'n/a',
      () =>
        ({
          ok: true,
          arrayBuffer: () =>
            Promise.resolve(new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 0, 1, 2]).buffer),
        }) as Response
    );
    window.__CONFIG__ = {
      ...window.__CONFIG__,
      filename: 'blob',
      contentType: 'application/octet-stream',
      contentLength: '7',
      previewType: undefined,
    } as DownloadConfig;

    render(<DownloadPage />);
    await waitFor(() =>
      expect(screen.getByText('Preview not available for this file type')).toBeInTheDocument()
    );
  });

  describe('files with a download limit', () => {
    const configure = (over: Partial<DownloadConfig>) => {
      window.__CONFIG__ = {
        ...window.__CONFIG__,
        previewType: undefined,
        ...over,
      } as DownloadConfig;
    };
    const text = () => ({ ok: true, text: () => Promise.resolve('# Title\n') }) as Response;

    it('does not GET a limited markdown file until the visitor asks', async () => {
      const spy = stubServer('1', text);
      configure({ filename: 'notes.md', contentType: 'text/markdown' });
      render(<DownloadPage />);
      const button = await screen.findByRole('button', { name: /uses one download/ });
      expect(screen.getByText(/has a download limit/)).toBeInTheDocument();
      expect(getCalls(spy)).toHaveLength(0);
      expect(screen.getByRole('link', { name: /Download/ })).toBeInTheDocument();

      fireEvent.click(button);
      expect(await screen.findByRole('heading', { name: 'Title' })).toBeInTheDocument();
      expect(getCalls(spy)).toHaveLength(1);
    });

    it('does not load a limited image until the visitor asks', async () => {
      const spy = stubServer('3');
      configure({ filename: 'pic.png', contentType: 'image/png' });
      render(<DownloadPage />);
      fireEvent.click(await screen.findByRole('button', { name: /uses one download/ }));
      expect(await screen.findByRole('img')).toBeInTheDocument();
      expect(getCalls(spy)).toHaveLength(0);
    });

    it('treats a missing header as limited', async () => {
      const spy = stubServer(null, text);
      configure({ filename: 'notes.md', contentType: 'text/markdown' });
      render(<DownloadPage />);
      expect(await screen.findByText(/Could not check/)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /uses one download/ })).toBeInTheDocument();
      expect(getCalls(spy)).toHaveLength(0);
    });

    it('treats a failed HEAD as limited', async () => {
      const spy = vi.spyOn(global, 'fetch').mockRejectedValue(new Error('offline'));
      configure({ filename: 'notes.md', contentType: 'text/markdown' });
      render(<DownloadPage />);
      expect(await screen.findByRole('button', { name: /uses one download/ })).toBeInTheDocument();
      expect(spy).toHaveBeenCalledTimes(1);
    });

    it('does not sniff an extensionless limited file', async () => {
      const spy = stubServer('1', text);
      configure({ filename: 'NOTES', contentType: 'application/octet-stream', contentLength: '8' });
      render(<DownloadPage />);
      expect(await screen.findByRole('button', { name: /uses one download/ })).toBeInTheDocument();
      expect(getCalls(spy)).toHaveLength(0);
    });

    it.each([
      ['video', 'clip.mp4', 'video/mp4'],
      ['audio', 'song.mp3', 'audio/mpeg'],
    ])('offers no preview at all for limited %s', async (_k, filename, contentType) => {
      const spy = stubServer('2');
      configure({ filename, contentType });
      const { container } = render(<DownloadPage />);
      expect(await screen.findByText(/no preview/)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /uses one download/ })).toBeNull();
      expect(container.querySelector('video, audio')).toBeNull();
      expect(getCalls(spy)).toHaveLength(0);
    });

    it('needs no HEAD result to show a generic file', () => {
      vi.spyOn(global, 'fetch').mockImplementation(() => new Promise(() => {}));
      configure({ filename: 'blob.bin', contentType: 'application/octet-stream' });
      render(<DownloadPage />);
      expect(screen.getByText('Preview not available for this file type')).toBeInTheDocument();
    });
  });
});
