import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { zip } from '../test/archives';
import type { DownloadConfig } from '../types/config';
import { DownloadPage } from './Download';

const ZIP = zip({ 'a.txt': 'hello', 'dir/b.txt': '0123456789' }, ['a.txt', 'dir']);

/** HEAD says how many downloads are left; GET gives the archive whole, or the part asked for. */
function serve(remaining: string) {
  const gets: (string | null)[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation((_url, init) => {
    if (init?.method === 'HEAD') {
      const headers = new Headers({ 'X-Remaining-Downloads': remaining });
      return Promise.resolve({ ok: true, status: 200, headers } as Response);
    }
    const range = new Headers(init?.headers).get('Range');
    gets.push(range);
    const match = range ? /^bytes=(\d+)-(\d+)$/.exec(range) : null;
    if (match) {
      const part = new Uint8Array(ZIP.slice(Number(match[1]), Number(match[2]) + 1));
      return Promise.resolve(new Response(part, { status: 206 }));
    }
    return Promise.resolve(new Response(new Uint8Array(ZIP), { status: 200 }));
  });
  return gets;
}

describe('DownloadPage with an archive', () => {
  const original = window.__CONFIG__;

  beforeEach(() => {
    window.__CONFIG__ = {
      webAddress: 'https://transfer.sh/',
      hostname: 'transfer.sh',
      filename: 'a.zip',
      contentType: 'application/zip',
      contentLength: String(ZIP.length),
      downloadUrl: 'https://transfer.sh/abc123/a.zip',
    } as DownloadConfig;
  });

  afterEach(() => {
    window.__CONFIG__ = original;
    vi.restoreAllMocks();
  });

  it('lists an unlimited archive with range requests only', async () => {
    const gets = serve('n/a');
    render(<DownloadPage />);
    expect(await screen.findByText('dir/b.txt')).toBeInTheDocument();
    expect(gets.length).toBeGreaterThan(0);
    expect(gets.every((range) => range?.startsWith('bytes='))).toBe(true);
  });

  it('asks before listing a limited archive, then uses exactly one GET', async () => {
    const gets = serve('3');
    render(<DownloadPage />);
    const button = await screen.findByRole('button', { name: /uses one download/ });
    expect(gets).toEqual([]);
    fireEvent.click(button);
    expect(await screen.findByText('dir/b.txt')).toBeInTheDocument();
    expect(gets).toEqual([null]);
  });

  it('shows the card, with no offer to load it, for a limited archive over 25 MB', async () => {
    const gets = serve('3');
    window.__CONFIG__ = {
      ...window.__CONFIG__,
      contentLength: String(26 * 1024 * 1024),
    } as DownloadConfig;
    render(<DownloadPage />);
    expect(
      await screen.findByText(/download limit and is too large to preview/)
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /uses one download/ })).toBeNull();
    expect(gets).toEqual([]);
    expect(screen.getByRole('link', { name: /Download/ })).toBeInTheDocument();
  });

  it('lists a very large unlimited archive', async () => {
    serve('n/a');
    window.__CONFIG__ = {
      ...window.__CONFIG__,
      contentLength: String(ZIP.length),
    } as DownloadConfig;
    render(<DownloadPage />);
    expect(await screen.findByText(/3 entries/)).toBeInTheDocument();
  });
});
