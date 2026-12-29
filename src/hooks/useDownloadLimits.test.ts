import { describe, it, expect, vi, afterEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { useDownloadLimits } from './useDownloadLimits';

function headResponse(
  headers: Record<string, string>,
  ok = true,
  status = ok ? 200 : 500
): Response {
  return { ok, status, headers: new Headers(headers) } as Response;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('useDownloadLimits', () => {
  it('sends one HEAD and reports checking until it settles', async () => {
    const spy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(
        headResponse({ 'X-Remaining-Downloads': 'n/a', 'X-Remaining-Days': 'n/a' })
      );
    const { result } = renderHook(() => useDownloadLimits('/id/file.md'));
    expect(result.current.status).toBe('checking');
    await waitFor(() => expect(result.current.status).toBe('unlimited'));
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0][1]).toMatchObject({ method: 'HEAD' });
    expect(result.current.remainingDownloads).toBeNull();
    expect(result.current.remainingDays).toBeNull();
  });

  it('reports a numeric limit and the remaining days', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      headResponse({ 'X-Remaining-Downloads': '1', 'X-Remaining-Days': '13' })
    );
    const { result } = renderHook(() => useDownloadLimits('/id/file.md'));
    await waitFor(() => expect(result.current.status).toBe('limited'));
    expect(result.current.remainingDownloads).toBe('1');
    expect(result.current.remainingDays).toBe('13');
  });

  it('treats a missing header as unknown', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(headResponse({}));
    const { result } = renderHook(() => useDownloadLimits('/id/file.md'));
    await waitFor(() => expect(result.current.status).toBe('unknown'));
  });

  it('treats a garbage header as unknown', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      headResponse({ 'X-Remaining-Downloads': 'soon', 'X-Remaining-Days': '-1' })
    );
    const { result } = renderHook(() => useDownloadLimits('/id/file.md'));
    await waitFor(() => expect(result.current.status).toBe('unknown'));
    expect(result.current.remainingDays).toBeNull();
  });

  it('treats an error status as unknown even with a header', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      headResponse({ 'X-Remaining-Downloads': 'n/a' }, false)
    );
    const { result } = renderHook(() => useDownloadLimits('/id/file.md'));
    await waitFor(() => expect(result.current.status).toBe('unknown'));
  });

  it('treats a network failure as unknown', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));
    const { result } = renderHook(() => useDownloadLimits('/id/file.md'));
    await waitFor(() => expect(result.current.status).toBe('unknown'));
  });

  it('returns to checking when the url changes and ignores a stale response', async () => {
    const spy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(headResponse({ 'X-Remaining-Downloads': '2' }));
    const { result, rerender } = renderHook(({ u }) => useDownloadLimits(u), {
      initialProps: { u: '/a/x' },
    });
    await waitFor(() => expect(result.current.status).toBe('limited'));
    spy.mockResolvedValue(headResponse({ 'X-Remaining-Downloads': 'n/a' }));
    rerender({ u: '/b/y' });
    expect(result.current.status).toBe('checking');
    await waitFor(() => expect(result.current.status).toBe('unlimited'));
  });

  it('reports gone on 404 and 410', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(headResponse({}, false, 404));
    const { result } = renderHook(() => useDownloadLimits('/id/file.md'));
    await waitFor(() => expect(result.current.status).toBe('gone'));
  });

  it('refresh checks again and keeps the last values while waiting', async () => {
    let finish: ((response: Response) => void) | undefined;
    const spy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        headResponse({ 'X-Remaining-Downloads': '2', 'X-Remaining-Days': '5' })
      )
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            finish = resolve;
          })
      );
    const { result } = renderHook(() => useDownloadLimits('/id/file.md'));
    await waitFor(() => expect(result.current.remainingDownloads).toBe('2'));
    act(() => {
      result.current.refresh();
    });
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(2));
    expect(result.current.status).toBe('limited');
    expect(result.current.remainingDownloads).toBe('2');
    await act(() => {
      finish?.(headResponse({ 'X-Remaining-Downloads': '1', 'X-Remaining-Days': '5' }));
      return Promise.resolve();
    });
    await waitFor(() => expect(result.current.remainingDownloads).toBe('1'));
  });
});
