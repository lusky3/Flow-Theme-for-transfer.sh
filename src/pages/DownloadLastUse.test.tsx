import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { DownloadPage } from './Download';
import type { DownloadConfig } from '../types/config';

const MIB = 1024 * 1024;

interface Server {
  /** Remaining downloads in each HEAD answer; 'gone' is a 404. The last one repeats. */
  heads: string[];
  /** What a GET with the right password returns. */
  plain?: { body: string; type: string };
  /** A GET with a password answers 500 (wrong password). */
  wrong?: boolean;
}

function stub(s: Server) {
  let i = 0;
  const gets: string[] = [];
  vi.spyOn(global, 'fetch').mockImplementation((input, init) => {
    if (init?.method === 'HEAD') {
      const a = s.heads[Math.min(i++, s.heads.length - 1)];
      if (a === 'gone') return Promise.resolve({ ok: false, status: 404 } as Response);
      const headers = new Headers({ 'X-Remaining-Downloads': a });
      return Promise.resolve({ ok: true, status: 200, headers } as Response);
    }
    gets.push(String(input));
    if (s.plain && !s.wrong) {
      return Promise.resolve({
        ok: true,
        status: 200,
        headers: new Headers({ 'Content-Type': s.plain.type }),
        blob: () => Promise.resolve(new Blob([s.plain?.body ?? ''])),
        text: () => Promise.resolve(s.plain?.body ?? ''),
      } as Response);
    }
    return Promise.resolve({ ok: false, status: 500, headers: new Headers() } as Response);
  });
  return { gets };
}

function configure(over: Partial<DownloadConfig>) {
  window.__CONFIG__ = {
    webAddress: 'https://transfer.sh/',
    hostname: 'transfer.sh',
    filename: 'pic.png',
    contentType: 'image/png',
    contentLength: '100',
    downloadUrl: 'https://transfer.sh/abc/pic.png',
    ...over,
  } as DownloadConfig;
}

const settle = () =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(2000);
  });

describe('content on screen when it uses the last download', () => {
  const original = window.__CONFIG__;

  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    globalThis.URL.createObjectURL = vi.fn(() => 'blob:mock');
    globalThis.URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
  });

  afterEach(() => {
    window.__CONFIG__ = original;
    window.location.hash = '';
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('keeps an approved preview, mounted and not fetched again, once the file is gone', async () => {
    configure({});
    const { gets } = stub({ heads: ['1', 'gone'] });
    const { container } = render(<DownloadPage />);
    fireEvent.click(await screen.findByRole('button', { name: /uses one download/ }));
    await screen.findByTitle('Zoom in');
    const selector = 'img[src="https://transfer.sh/abc/pic.png"]';
    await waitFor(() => expect(container.querySelector(selector)).not.toBeNull());
    const img = container.querySelector(selector);
    // Zoom state proves the viewer is not remounted.
    fireEvent.click(screen.getByTitle('Zoom in'));
    await settle();
    expect(screen.getByText(/no longer available/)).toBeInTheDocument();
    expect(container.querySelector('img[src="https://transfer.sh/abc/pic.png"]')).toBe(img);
    expect(screen.getByText('125%')).toBeInTheDocument();
    expect(gets).toHaveLength(0);
  });

  it('keeps a preview of an unlimited file that is deleted after a download click', async () => {
    configure({});
    stub({ heads: ['n/a', 'gone'] });
    const { container } = render(<DownloadPage />);
    await screen.findByTitle('Zoom in');
    const img = container.querySelector('img');
    fireEvent.click(screen.getByRole('link', { name: /Download/ }));
    await settle();
    expect(screen.getByText(/no longer available/)).toBeInTheDocument();
    expect(container.querySelector('img')).toBe(img);
  });

  it('shows only the notice for a file that is gone on arrival, with no GET', async () => {
    configure({});
    const { gets } = stub({ heads: ['gone'] });
    const { container } = render(<DownloadPage />);
    expect(await screen.findByText(/no longer available/)).toBeInTheDocument();
    await settle();
    expect(container.querySelector('img')).toBeNull();
    expect(screen.queryByRole('button', { name: /uses one download/ })).toBeNull();
    expect(gets).toHaveLength(0);
  });

  it('keeps a decrypted preview once the file is gone', async () => {
    window.location.hash = '#encrypted';
    configure({ filename: 'note.md', contentType: 'text/plain' });
    stub({ heads: ['1', 'gone'], plain: { body: '# Secret title', type: 'text/markdown' } });
    render(<DownloadPage />);
    fireEvent.change(await screen.findByLabelText('Password'), { target: { value: 'right' } });
    fireEvent.click(screen.getByRole('button', { name: 'Decrypt and download' }));
    expect(await screen.findByRole('heading', { name: 'Secret title' })).toBeInTheDocument();
    await settle();
    expect(screen.getByText(/no longer available/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Secret title' })).toBeInTheDocument();
  });

  it('shows a decrypted image from an encrypted file over 1 MiB', async () => {
    window.location.hash = '#encrypted';
    configure({ filename: 'pic.png', contentType: 'text/plain', contentLength: String(2 * MIB) });
    stub({ heads: ['n/a'], plain: { body: 'png-bytes', type: 'image/png' } });
    const { container } = render(<DownloadPage />);
    expect(screen.queryByText(/too large to preview/)).toBeNull();
    fireEvent.change(await screen.findByLabelText('Password'), { target: { value: 'right' } });
    fireEvent.click(screen.getByRole('button', { name: 'Decrypt and download' }));
    await screen.findByTitle('Zoom in');
    await waitFor(() => expect(container.querySelector('img[src="blob:mock"]')).not.toBeNull());
  });

  it('says why a wrong password failed even though it used the last download', async () => {
    window.location.hash = '#encrypted';
    configure({ filename: 'note.txt', contentType: 'text/plain' });
    stub({ heads: ['1', 'gone'], wrong: true });
    render(<DownloadPage />);
    fireEvent.change(await screen.findByLabelText('Password'), { target: { value: 'wrong' } });
    fireEvent.click(screen.getByRole('button', { name: 'Decrypt and download' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Wrong password/);
    await settle();
    expect(screen.getByText(/no longer available/)).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(/Wrong password/);
    expect(screen.getByRole('button', { name: 'Decrypt and download' })).toBeDisabled();
  });

  it('shows no password form for an encrypted file that is gone on arrival', async () => {
    window.location.hash = '#encrypted';
    configure({ filename: 'note.txt', contentType: 'text/plain' });
    stub({ heads: ['gone'] });
    render(<DownloadPage />);
    expect(await screen.findByText(/no longer available/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Password')).toBeNull();
  });
});
