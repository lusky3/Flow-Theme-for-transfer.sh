import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, act } from '@testing-library/react';
import { SniffedPreview } from './SniffedPreview';

describe('SniffedPreview', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('shows text', async () => {
    vi.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      arrayBuffer: () => Promise.resolve(new TextEncoder().encode('hello text').buffer),
    } as Response);
    render(<SniffedPreview url="/id/NOTES" filename="NOTES" contentType="" />);
    await waitFor(() => expect(screen.getByText('hello text')).toBeInTheDocument());
  });

  it('shows the card when the file ends in half a character', async () => {
    // The sniff accepts a sample cut inside a character; the whole file must decode cleanly.
    const bytes = new Uint8Array([0x61, 0x62, 0xe2, 0x82]);
    vi.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      arrayBuffer: () => Promise.resolve(bytes.buffer),
    } as Response);
    render(<SniffedPreview url="/id/CUT" filename="CUT" contentType="" />);
    await waitFor(() => expect(screen.getByText(/Preview not available/)).toBeInTheDocument());
    expect(screen.queryByText(/the viewer failed/)).toBeNull();
  });

  it('treats a NUL byte after the first 4 KB as binary', async () => {
    const bytes = new Uint8Array(5000).fill(0x61);
    bytes[4500] = 0;
    vi.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      arrayBuffer: () => Promise.resolve(bytes.buffer),
    } as Response);
    render(<SniffedPreview url="/id/DATA" filename="DATA" contentType="" />);
    await waitFor(() => expect(screen.getByText(/Preview not available/)).toBeInTheDocument());
  });

  it('falls back to the generic card when the request fails', async () => {
    vi.spyOn(global, 'fetch').mockRejectedValue(new Error('offline'));
    render(<SniffedPreview url="/id/NOTES" filename="NOTES" contentType="" />);
    await waitFor(() => expect(screen.getByText(/Preview not available/)).toBeInTheDocument());
  });

  it('falls back to the generic card on an error status', async () => {
    vi.spyOn(global, 'fetch').mockResolvedValue({ ok: false } as Response);
    render(<SniffedPreview url="/id/NOTES" filename="NOTES" contentType="" />);
    await waitFor(() => expect(screen.getByText(/Preview not available/)).toBeInTheDocument());
  });

  it('makes exactly one request (Max-Downloads counts every GET)', async () => {
    const spy = vi.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      arrayBuffer: () => Promise.resolve(new TextEncoder().encode('once only').buffer),
    } as Response);
    render(<SniffedPreview url="/id/NOTES" filename="NOTES" contentType="" />);
    await waitFor(() => expect(screen.getByText('once only')).toBeInTheDocument());
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('ignores a response that arrives after unmount', () => {
    vi.spyOn(global, 'fetch').mockImplementation(() => new Promise<Response>(() => undefined));
    const { unmount } = render(<SniffedPreview url="/id/NOTES" filename="NOTES" contentType="" />);
    expect(screen.getByText('Loading...')).toBeInTheDocument();
    unmount();
  });

  it('ignores a response that arrives after unmount', async () => {
    let finish: ((response: Response) => void) | undefined;
    vi.spyOn(global, 'fetch').mockReturnValue(
      new Promise<Response>((resolve) => {
        finish = resolve;
      })
    );
    const { unmount } = render(<SniffedPreview url="/id/NOTES" filename="NOTES" contentType="" />);
    unmount();
    await act(() => {
      finish?.({
        ok: true,
        arrayBuffer: () => Promise.resolve(new TextEncoder().encode('late').buffer),
      } as Response);
      return Promise.resolve();
    });
    expect(screen.queryByText('late')).toBeNull();
  });

  it.each([404, 410])(
    'says the file is gone on %i without a HEAD and refreshes the limits',
    async (status) => {
      const spy = vi.spyOn(global, 'fetch').mockResolvedValue({ ok: false, status } as Response);
      const onGone = vi.fn();
      render(<SniffedPreview url="/id/NOTES" filename="NOTES" contentType="" onGone={onGone} />);
      expect(await screen.findByText(/this file is no longer available/)).toBeInTheDocument();
      expect(onGone).toHaveBeenCalledTimes(1);
      expect(spy).toHaveBeenCalledTimes(1);
    }
  );

  it('says the file could not be loaded on a 500 or a dropped connection', async () => {
    const spy = vi.spyOn(global, 'fetch').mockResolvedValue({ ok: false, status: 500 } as Response);
    const first = render(<SniffedPreview url="/id/NOTES" filename="NOTES" contentType="" />);
    expect(await screen.findByText(/the file could not be loaded/)).toBeInTheDocument();
    first.unmount();
    spy.mockRejectedValue(new TypeError('network'));
    render(<SniffedPreview url="/id/NOTES" filename="NOTES" contentType="" />);
    expect(await screen.findByText(/the file could not be loaded/)).toBeInTheDocument();
    expect(screen.queryByText(/for this file type/)).toBeNull();
  });

  it('keeps the file type message for content that is not text', async () => {
    vi.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      arrayBuffer: () => Promise.resolve(new Uint8Array([0, 1, 2]).buffer),
    } as Response);
    render(<SniffedPreview url="/id/DATA" filename="DATA" contentType="" />);
    expect(await screen.findByText(/Preview not available for this file type/)).toBeInTheDocument();
  });
});
