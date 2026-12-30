import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, fireEvent, screen, waitFor, act } from '@testing-library/react';
import { ImagePreview } from './ImagePreview';
import { VideoPreview } from './VideoPreview';
import { AudioPreview } from './AudioPreview';

const viewers = [
  [
    'image',
    'img',
    (url: string, onGone?: () => void) => (
      <ImagePreview url={url} filename="f.png" onGone={onGone} />
    ),
  ],
  [
    'video',
    'video',
    (url: string, onGone?: () => void) => (
      <VideoPreview url={url} contentType="video/mp4" filename="f.mp4" onGone={onGone} />
    ),
  ],
  [
    'audio',
    'audio',
    (url: string, onGone?: () => void) => (
      <AudioPreview url={url} filename="f.mp3" onGone={onGone} />
    ),
  ],
] as const;

afterEach(() => {
  vi.restoreAllMocks();
});

describe.each(viewers)('%s viewer: why the file failed', (_name, tag, make) => {
  const answer = (status: number) =>
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: status < 400, status } as Response);

  it.each([404, 410])('says the file is gone on %i and refreshes the limits', async (status) => {
    const spy = answer(status);
    const onGone = vi.fn();
    const { container } = render(make('/id/f', onGone));
    fireEvent.error(container.querySelector(tag) as Element);
    expect(await screen.findByText(/this file is no longer available/)).toBeInTheDocument();
    expect(onGone).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0][1]).toMatchObject({ method: 'HEAD' });
  });

  it('says the file could not be loaded on a 500, and does not refresh the limits', async () => {
    answer(500);
    const onGone = vi.fn();
    const { container } = render(make('/id/f', onGone));
    fireEvent.error(container.querySelector(tag) as Element);
    expect(await screen.findByText(/the file could not be loaded/)).toBeInTheDocument();
    expect(onGone).not.toHaveBeenCalled();
  });

  it('says the file could not be loaded when there is no answer', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('network'));
    const { container } = render(make('/id/f'));
    fireEvent.error(container.querySelector(tag) as Element);
    expect(await screen.findByText(/the file could not be loaded/)).toBeInTheDocument();
  });

  it('keeps the format message when the HEAD is OK', async () => {
    answer(200);
    const { container } = render(make('/id/f'));
    fireEvent.error(container.querySelector(tag) as Element);
    expect(await screen.findByText(/the browser could not load or/)).toBeInTheDocument();
  });

  it('sends no request for a blob: URL and keeps the format message', async () => {
    const spy = answer(404);
    const { container } = render(make('blob:http://x/1'));
    fireEvent.error(container.querySelector(tag) as Element);
    expect(await screen.findByText(/the browser could not load or/)).toBeInTheDocument();
    expect(spy).not.toHaveBeenCalled();
  });

  it('ignores an answer that arrives after unmounting', async () => {
    let resolve: (r: Response) => void = () => undefined;
    let signal: AbortSignal | null | undefined;
    vi.spyOn(globalThis, 'fetch').mockImplementation((...args) => {
      signal = args[1]?.signal;
      return new Promise<Response>((r) => {
        resolve = r;
      });
    });
    const onGone = vi.fn();
    const { container, unmount } = render(make('/id/f', onGone));
    fireEvent.error(container.querySelector(tag) as Element);
    await waitFor(() => expect(signal).toBeDefined());
    unmount();
    expect(signal?.aborted).toBe(true);
    await act(() => {
      resolve({ ok: false, status: 404 } as Response);
      return Promise.resolve();
    });
    expect(onGone).not.toHaveBeenCalled();
  });

  it('ignores an answer for a url that has been replaced', async () => {
    let resolve: (r: Response) => void = () => undefined;
    vi.spyOn(globalThis, 'fetch').mockImplementation(
      () =>
        new Promise<Response>((r) => {
          resolve = r;
        })
    );
    const onGone = vi.fn();
    const { container, rerender } = render(make('/id/f', onGone));
    fireEvent.error(container.querySelector(tag) as Element);
    rerender(make('/id/g', onGone));
    await act(() => {
      resolve({ ok: false, status: 404 } as Response);
      return Promise.resolve();
    });
    expect(onGone).not.toHaveBeenCalled();
    expect(screen.queryByText(/no longer available/)).toBeNull();
    expect(container.querySelector(tag)).not.toBeNull();
  });
});
