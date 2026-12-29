import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { DownloadPage } from './Download';
import type { DownloadConfig } from '../types/config';

type Head = { downloads?: string; days?: string; status?: number };

/** HEAD answers come from the queue, the last one repeating. */
function stubHead(...answers: Head[]) {
  let i = 0;
  return vi.spyOn(global, 'fetch').mockImplementation((_input, init) => {
    if (init?.method !== 'HEAD') return Promise.resolve({ ok: true } as Response);
    const a = answers[Math.min(i++, answers.length - 1)];
    const headers = new Headers();
    if (a.downloads !== undefined) headers.set('X-Remaining-Downloads', a.downloads);
    if (a.days !== undefined) headers.set('X-Remaining-Days', a.days);
    const status = a.status ?? 200;
    return Promise.resolve({ ok: status < 400, status, headers } as Response);
  });
}

const heads = (spy: ReturnType<typeof stubHead>) =>
  spy.mock.calls.filter(([, init]) => init?.method === 'HEAD');

describe('DownloadPage limits', () => {
  const originalConfig = window.__CONFIG__;

  beforeEach(() => {
    window.__CONFIG__ = {
      webAddress: 'https://transfer.sh/',
      hostname: 'transfer.sh',
      filename: 'blob.bin',
      contentType: 'application/octet-stream',
      contentLength: '10',
      downloadUrl: 'https://transfer.sh/abc123/blob.bin',
    } as DownloadConfig;
  });

  afterEach(() => {
    window.__CONFIG__ = originalConfig;
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('shows downloads and days left', async () => {
    stubHead({ downloads: '3', days: '12' });
    render(<DownloadPage />);
    expect(await screen.findByText('3 downloads left')).toBeInTheDocument();
    expect(screen.getByText(/Expires in 12 days/)).toBeInTheDocument();
  });

  it('uses the singular for one', async () => {
    stubHead({ downloads: '1', days: '1' });
    render(<DownloadPage />);
    expect(await screen.findByText('1 download left')).toBeInTheDocument();
    expect(screen.getByText(/Expires in 1 day\b/)).toBeInTheDocument();
  });

  it('shows only what is limited', async () => {
    stubHead({ downloads: 'n/a', days: '7' });
    render(<DownloadPage />);
    expect(await screen.findByText(/Expires in 7 days/)).toBeInTheDocument();
    expect(screen.queryByText(/download.* left/)).toBeNull();
  });

  it('shows nothing when both are n/a', async () => {
    const spy = stubHead({ downloads: 'n/a', days: 'n/a' });
    render(<DownloadPage />);
    await act(() => Promise.resolve());
    expect(heads(spy)).toHaveLength(1);
    expect(screen.getByTestId('limits-notice')).toBeEmptyDOMElement();
  });

  it('says clearly when no downloads are left', async () => {
    stubHead({ downloads: '0', days: '3' });
    render(<DownloadPage />);
    expect(await screen.findByText('No downloads left')).toBeInTheDocument();
  });

  it('says clearly when the file is gone and offers no preview', async () => {
    stubHead({ status: 404 });
    render(<DownloadPage />);
    expect(await screen.findByText(/no longer available/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /uses one download/ })).toBeNull();
  });

  it('reads the limits again after a download', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const spy = stubHead({ downloads: '2' }, { downloads: '1' });
    render(<DownloadPage />);
    expect(await screen.findByText('2 downloads left')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('link', { name: /Download/ }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(heads(spy)).toHaveLength(2);
    expect(await screen.findByText('1 download left')).toBeInTheDocument();
  });

  it('reads the limits again after an approved preview', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    window.__CONFIG__ = {
      ...window.__CONFIG__,
      filename: 'pic.png',
      contentType: 'image/png',
    } as DownloadConfig;
    const spy = stubHead({ downloads: '3' }, { downloads: '2' });
    render(<DownloadPage />);
    fireEvent.click(await screen.findByRole('button', { name: /uses one download/ }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(heads(spy)).toHaveLength(2);
    expect(await screen.findByText('2 downloads left')).toBeInTheDocument();
  });
});
