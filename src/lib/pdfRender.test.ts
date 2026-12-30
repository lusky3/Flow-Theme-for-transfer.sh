import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  TimeoutError,
  buildLinks,
  renderPage,
  canvasOutputScale,
  clampZoom,
  safeLinkUrl,
  withTimeout,
} from './pdfRender';
import type { PdfDocument, PdfLib, PdfPage } from './pdfEngine';

describe('safeLinkUrl', () => {
  it.each(['https://example.com/a?b=1', 'http://example.com', 'mailto:me@example.com'])(
    'lets %s through',
    (url) => {
      expect(safeLinkUrl(url)).not.toBeNull();
    }
  );

  it.each([
    'javascript:alert(1)',
    'JaVaScRiPt:alert(1)',
    'data:text/html,<b>x</b>',
    'file:///etc/passwd',
    'ftp://example.com',
    'blob:http://example.com/1',
    'vbscript:x',
    '//example.com',
    'not a url',
    '',
  ])('blocks %j', (url) => {
    expect(safeLinkUrl(url)).toBeNull();
  });

  it('blocks values that are not text', () => {
    expect(safeLinkUrl(undefined)).toBeNull();
    expect(safeLinkUrl(42)).toBeNull();
    expect(safeLinkUrl({ toString: () => 'https://example.com' })).toBeNull();
  });
});

describe('canvasOutputScale', () => {
  it('keeps the device ratio when the canvas is small enough', () => {
    expect(canvasOutputScale(600, 800, 2, 16_000_000)).toBe(2);
    expect(canvasOutputScale(600, 800, 0.5, 16_000_000)).toBe(1);
  });

  it('shrinks the canvas to the pixel cap', () => {
    const scale = canvasOutputScale(1000, 2000, 3, 4_000_000);
    expect(1000 * 2000 * scale * scale).toBeLessThanOrEqual(4_000_000 + 1);
    expect(scale).toBeLessThan(3);
  });
});

describe('clampZoom', () => {
  it('stays between half size and triple size', () => {
    expect(clampZoom(0.1)).toBe(0.5);
    expect(clampZoom(1.25)).toBe(1.25);
    expect(clampZoom(10)).toBe(3);
  });
});

describe('withTimeout', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('passes the result through and stops the timer', async () => {
    const stop = vi.fn();
    await expect(withTimeout(Promise.resolve(7), 1000, stop)).resolves.toBe(7);
    expect(stop).not.toHaveBeenCalled();
  });

  it('stops the work and rejects when it takes too long', async () => {
    vi.useFakeTimers();
    const stop = vi.fn();
    const result = withTimeout(new Promise(() => undefined), 1000, stop);
    const caught = expect(result).rejects.toBeInstanceOf(TimeoutError);
    await vi.advanceTimersByTimeAsync(1000);
    await caught;
    expect(stop).toHaveBeenCalledTimes(1);
  });
});

const page = (annotations: object[]) =>
  ({ getAnnotations: () => Promise.resolve(annotations) }) as unknown as PdfPage;

describe('buildLinks', () => {
  const viewport = { transform: [1, 0, 0, -1, 0, 800] } as never;
  const pdf = {
    getDestination: () => Promise.resolve([{ num: 5, gen: 0 }]),
    getPageIndex: () => Promise.resolve(4),
  } as unknown as PdfDocument;

  it('makes external links that open in a new tab without an opener', async () => {
    const layer = await buildLinks(
      pdf,
      page([{ subtype: 'Link', rect: [10, 700, 110, 720], url: 'https://example.com/' }]),
      viewport,
      vi.fn()
    );
    const a = layer.querySelector('a');
    expect(a?.getAttribute('href')).toBe('https://example.com/');
    expect(a?.getAttribute('target')).toBe('_blank');
    expect(a?.getAttribute('rel')).toBe('noopener noreferrer');
    expect(a?.style.left).toBe('10px');
    expect(a?.style.top).toBe('80px');
    expect(a?.style.width).toBe('100px');
    expect(a?.style.height).toBe('20px');
  });

  it('drops links with other schemes and annotations that are not links', async () => {
    const layer = await buildLinks(
      pdf,
      page([
        { subtype: 'Link', rect: [0, 0, 1, 1], url: 'javascript:alert(1)' },
        { subtype: 'Link', rect: [0, 0, 1, 1], unsafeUrl: 'file:///etc/passwd' },
        { subtype: 'Widget', rect: [0, 0, 1, 1], url: 'https://example.com/' },
        { subtype: 'Link', url: 'https://example.com/' },
      ]),
      viewport,
      vi.fn()
    );
    expect(layer.querySelectorAll('a')).toHaveLength(0);
  });

  it('turns to the page an inner link points at', async () => {
    const goTo = vi.fn();
    const layer = await buildLinks(
      pdf,
      page([{ subtype: 'Link', rect: [0, 0, 5, 5], dest: 'chapter2' }]),
      viewport,
      goTo
    );
    const a = layer.querySelector('a');
    expect(a?.getAttribute('target')).toBeNull();
    a?.click();
    await vi.waitFor(() => {
      expect(goTo).toHaveBeenCalledWith(5);
    });
  });
});

describe('renderPage', () => {
  const viewportFor = (scale: number) => ({
    width: 600 * scale,
    height: 800 * scale,
    transform: [scale, 0, 0, -scale, 0, 800 * scale],
  });

  function fake(renderPromise: Promise<void> = Promise.resolve()) {
    const cancel = vi.fn(() => Promise.resolve());
    const cleanup = vi.fn();
    const render = vi.fn(() => ({ promise: renderPromise, cancel }));
    const pageProxy = {
      getViewport: ({ scale }: { scale: number }) => viewportFor(scale),
      render,
      cleanup,
      streamTextContent: () => 'stream',
      getAnnotations: () => Promise.resolve([]),
    };
    const pdf = { getPage: () => Promise.resolve(pageProxy) } as unknown as PdfDocument;
    const textRender = vi.fn(() => Promise.resolve());
    const lib = {
      TextLayer: class {
        render = textRender;
      },
    } as unknown as PdfLib;
    return { pdf, lib, render, cancel, cleanup, textRender };
  }

  const base = { goTo: vi.fn(), signal: new AbortController().signal };

  it('fits the page to the width and builds the page, text layer and link layer', async () => {
    const { pdf, lib, render, textRender } = fake();
    const page = await renderPage({ ...base, pdf, lib, pageNumber: 1, zoom: null, width: 300 });
    expect(page?.scale).toBe(0.5);
    expect(page?.element.querySelector('canvas')).not.toBeNull();
    expect(page?.element.querySelector('.pdf-text-layer')).not.toBeNull();
    expect(page?.element.querySelector('.pdf-link-layer')).not.toBeNull();
    expect(page?.element.style.getPropertyValue('--total-scale-factor')).toBe('0.5');
    expect(render).toHaveBeenCalledTimes(1);
    expect(textRender).toHaveBeenCalledTimes(1);
  });

  it('uses a fixed zoom, kept within bounds', async () => {
    const { pdf, lib } = fake();
    const page = await renderPage({ ...base, pdf, lib, pageNumber: 1, zoom: 9, width: 300 });
    expect(page?.scale).toBe(3);
  });

  it('frees the page when disposed', async () => {
    const { pdf, lib, cleanup } = fake();
    const page = await renderPage({ ...base, pdf, lib, pageNumber: 1, zoom: 1, width: 300 });
    page?.dispose();
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(page?.element.childElementCount).toBe(0);
  });

  it('returns nothing and frees the page when it was dropped while drawing', async () => {
    const { pdf, lib, cleanup } = fake();
    const abort = new AbortController();
    abort.abort();
    const page = await renderPage({
      ...base,
      signal: abort.signal,
      pdf,
      lib,
      pageNumber: 1,
      zoom: 1,
      width: 300,
    });
    expect(page).toBeNull();
    expect(cleanup).toHaveBeenCalledTimes(1);
  });

  it('cancels the drawing when the page is dropped', async () => {
    let finish: () => void = () => undefined;
    const { pdf, lib, cancel } = fake(
      new Promise<void>((resolve) => {
        finish = resolve;
      })
    );
    const abort = new AbortController();
    const result = renderPage({
      ...base,
      signal: abort.signal,
      pdf,
      lib,
      pageNumber: 1,
      zoom: 1,
      width: 300,
    });
    await vi.waitFor(() => {
      expect(cancel).not.toHaveBeenCalled();
    });
    abort.abort();
    expect(cancel).toHaveBeenCalledTimes(1);
    finish();
    expect(await result).toBeNull();
  });

  it('frees the page and passes on the error when drawing fails', async () => {
    const { pdf, lib, cleanup } = fake(Promise.reject(new Error('draw')));
    await expect(
      renderPage({ ...base, pdf, lib, pageNumber: 1, zoom: 1, width: 300 })
    ).rejects.toThrow('draw');
    expect(cleanup).toHaveBeenCalledTimes(1);
  });
});
