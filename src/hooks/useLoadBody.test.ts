import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { useLoadBody } from './useLoadBody';
import { GONE_REASON, UNREACHABLE_REASON } from './useLoadFailure';

const reply = (status: number, body = 'x') =>
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(body, { status }));

describe('useLoadBody', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('is loading until the answer arrives', () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise(() => undefined));
    const { result } = renderHook(() => useLoadBody('/id/f', 'text'));
    expect(result.current).toEqual({ status: 'loading' });
  });

  it('returns text', async () => {
    reply(200, 'hello');
    const { result } = renderHook(() => useLoadBody('/id/f', 'text'));
    await waitFor(() => expect(result.current).toEqual({ status: 'ready', data: 'hello' }));
  });

  it('returns bytes', async () => {
    reply(200, 'abc');
    const { result } = renderHook(() => useLoadBody('/id/f', 'bytes'));
    await waitFor(() => expect(result.current.status).toBe('ready'));
    const state = result.current;
    expect(state.status === 'ready' && Array.from(state.data)).toEqual([97, 98, 99]);
  });

  it.each([404, 410])('says gone on %i and calls onGone once', async (status) => {
    const spy = reply(status);
    const onGone = vi.fn();
    const { result } = renderHook(() => useLoadBody('/id/f', 'text', onGone));
    await waitFor(() => expect(result.current).toEqual({ status: 'failed', reason: GONE_REASON }));
    expect(onGone).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('says unreachable on a 500, without onGone', async () => {
    reply(500);
    const onGone = vi.fn();
    const { result } = renderHook(() => useLoadBody('/id/f', 'text', onGone));
    await waitFor(() =>
      expect(result.current).toEqual({ status: 'failed', reason: UNREACHABLE_REASON })
    );
    expect(onGone).not.toHaveBeenCalled();
  });

  it('says unreachable when there is no answer', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('network'));
    const { result } = renderHook(() => useLoadBody('/id/f', 'text'));
    await waitFor(() =>
      expect(result.current).toEqual({ status: 'failed', reason: UNREACHABLE_REASON })
    );
  });

  it('sends one GET, and no second one when onGone changes', async () => {
    const spy = reply(200, 'hi');
    const { result, rerender } = renderHook(({ cb }) => useLoadBody('/id/f', 'text', cb), {
      initialProps: { cb: () => undefined },
    });
    await waitFor(() => expect(result.current.status).toBe('ready'));
    rerender({ cb: () => undefined });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0][1]?.method).toBeUndefined();
    expect(result.current).toEqual({ status: 'ready', data: 'hi' });
  });

  it('aborts on unmount and ignores a late answer', async () => {
    let signal: AbortSignal | null | undefined;
    const late: { resolve?: (response: Response) => void } = {};
    const promise = new Promise<Response>((done) => {
      late.resolve = done;
    });
    vi.spyOn(globalThis, 'fetch').mockImplementation((...args) => {
      signal = args[1]?.signal;
      return promise;
    });
    const onGone = vi.fn();
    const { unmount } = renderHook(() => useLoadBody('/id/f', 'text', onGone));
    await waitFor(() => expect(signal).toBeDefined());
    unmount();
    expect(signal?.aborted).toBe(true);
    late.resolve?.(new Response('', { status: 404 }));
    await new Promise((r) => setTimeout(r, 0));
    expect(onGone).not.toHaveBeenCalled();
  });

  it('aborts and shows loading when url changes', () => {
    const signals: (AbortSignal | null | undefined)[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation((...args) => {
      signals.push(args[1]?.signal);
      return new Promise<Response>(() => undefined);
    });
    const { result, rerender } = renderHook(({ url }) => useLoadBody(url, 'text'), {
      initialProps: { url: '/id/a' },
    });
    rerender({ url: '/id/b' });
    expect(signals[0]?.aborted).toBe(true);
    expect(signals[1]?.aborted).toBe(false);
    expect(result.current.status).toBe('loading');
  });
});
