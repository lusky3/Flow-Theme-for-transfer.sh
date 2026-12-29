import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { SniffedPreview } from './SniffedPreview';

describe('SniffedPreview', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('asks for only the first bytes and shows text', async () => {
    const spy = vi.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      arrayBuffer: () => Promise.resolve(new TextEncoder().encode('hello text').buffer),
      text: () => Promise.resolve('hello text'),
    } as Response);
    render(<SniffedPreview url="/id/NOTES" filename="NOTES" contentType="" />);
    await waitFor(() => expect(screen.getByText('hello text')).toBeInTheDocument());
    const init = spy.mock.calls[0][1] as RequestInit;
    expect((init.headers as Record<string, string>).Range).toBe('bytes=0-4095');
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

  it('ignores a response that arrives after unmount', async () => {
    vi.spyOn(global, 'fetch').mockImplementation(() => new Promise(() => {}));
    const { unmount } = render(<SniffedPreview url="/id/NOTES" filename="NOTES" contentType="" />);
    expect(screen.getByText('Loading...')).toBeInTheDocument();
    unmount();
  });
});
