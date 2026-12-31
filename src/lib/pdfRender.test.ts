import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  TimeoutError,
  buildLinks,
  renderPage,
  MAX_CANVAS_SIDE,
  canvasOutputScale,
  fitScale,
  nextZoom,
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

describe('canvas sides', () => {
  it('caps each side as well as the area', () => {
    // 200 x 40,000 css px is only 8 million pixels, but the long side is over the limit
    const ratio = canvasOutputScale(200, 40_000, 1, 16_000_000);
    expect(40_000 * ratio).toBeLessThanOrEqual(MAX_CANVAS_SIDE);
    expect(canvasOutputScale(200, 40_000, 2, 16_000_000) * 40_000).toBeLessThanOrEqual(
      MAX_CANVAS_SIDE
    );
  });

  it('leaves a canvas within both limits alone', () => {
    expect(canvasOutputScale(600, 800, 2, 16_000_000)).toBe(2);
  });
});

describe('fitScale', () => {
  it('goes below the zoom minimum, so a wide slide fits a phone', () => {
    expect(fitScale(960, 326)).toBeCloseTo(0.34, 2);
  });

  it('stops at the zoom maximum, and never fits to nothing', () => {
    expect(fitScale(100, 1000)).toBe(3);
    expect(fitScale(1_000_000, 300)).toBe(0.01);
    expect(fitScale(600, 0)).toBe(1);
  });
});

describe('nextZoom', () => {
  it('zooms in from a fit below the minimum', () => {
    expect(nextZoom(0.34, 0.25)).toBe(0.5);
    expect(nextZoom(1, 0.25)).toBe(1.25);
  });

  it('zooms out in steps, and does nothing at the minimum', () => {
    expect(nextZoom(1, -0.25)).toBe(0.75);
    expect(nextZoom(0.6, -0.25)).toBe(0.5);
    expect(nextZoom(0.34, -0.25)).toBeNull();
    expect(nextZoom(0.5, -0.25)).toBeNull();
  });

  it('stops at the maximum', () => {
    expect(nextZoom(3, 0.25)).toBe(3);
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

describe('renderPage', () => {
  const base = { goTo: vi.fn(), signal: new AbortController().signal };

  it('fits the page to the width and builds the page, text layer and link layer', async () => {
    const { pdf, lib, render, textRender } = fake();
    const drawn = await renderPage({ ...base, pdf, lib, pageNumber: 1, zoom: null, width: 300 });
    expect(drawn?.scale).toBe(0.5);
    expect(drawn?.element.querySelector('canvas')).not.toBeNull();
    expect(drawn?.element.querySelector('.pdf-text-layer')).not.toBeNull();
    expect(drawn?.element.querySelector('.pdf-link-layer')).not.toBeNull();
    expect(drawn?.element.style.getPropertyValue('--total-scale-factor')).toBe('0.5');
    expect(render).toHaveBeenCalledTimes(1);
    expect(textRender).toHaveBeenCalledTimes(1);
  });

  it('fits a wide page to a narrow space instead of stopping at half size', async () => {
    const { pdf, lib } = fake();
    const drawn = await renderPage({ ...base, pdf, lib, pageNumber: 1, zoom: null, width: 150 });
    expect(drawn?.scale).toBe(0.25);
    expect(drawn?.element.style.width).toBe('150px');
  });

  it('shows the page without its text layer when the layer fails', async () => {
    const { pdf, lib, textRender } = fake();
    textRender.mockRejectedValue(new Error('text'));
    const drawn = await renderPage({ ...base, pdf, lib, pageNumber: 1, zoom: 1, width: 300 });
    expect(drawn?.element.querySelector('canvas')).not.toBeNull();
    expect(drawn?.element.querySelector('.pdf-link-layer')).not.toBeNull();
  });

  it('shows the page without its text layer when the layer is too slow', async () => {
    vi.useFakeTimers();
    const { pdf } = fake();
    const cancelled = vi.fn();
    const slow = {
      TextLayer: class {
        render = () => new Promise<void>(() => undefined);
        cancel = cancelled;
      },
    } as unknown as PdfLib;
    const result = renderPage({ ...base, pdf, lib: slow, pageNumber: 1, zoom: 1, width: 300 });
    await vi.advanceTimersByTimeAsync(10_000);
    const drawn = await result;
    expect(cancelled).toHaveBeenCalledTimes(1);
    expect(drawn?.element.querySelector('canvas')).not.toBeNull();
    vi.useRealTimers();
  });

  it('shows the page without its links when they cannot be read', async () => {
    const { pdf, lib } = fake();
    const page = await pdf.getPage(1);
    vi.spyOn(page, 'getAnnotations').mockRejectedValue(new Error('annots'));
    const drawn = await renderPage({ ...base, pdf, lib, pageNumber: 1, zoom: 1, width: 300 });
    expect(drawn?.element.querySelector('.pdf-link-layer')).toBeNull();
    expect(drawn?.element.querySelector('canvas')).not.toBeNull();
  });

  it('uses a fixed zoom, kept within bounds', async () => {
    const { pdf, lib } = fake();
    const drawn = await renderPage({ ...base, pdf, lib, pageNumber: 1, zoom: 9, width: 300 });
    expect(drawn?.scale).toBe(3);
  });

  it('frees the page when disposed', async () => {
    const { pdf, lib, cleanup } = fake();
    const drawn = await renderPage({ ...base, pdf, lib, pageNumber: 1, zoom: 1, width: 300 });
    drawn?.dispose();
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(drawn?.element.childElementCount).toBe(0);
  });

  it('returns nothing and frees the page when it was dropped while drawing', async () => {
    const { pdf, lib, cleanup } = fake();
    const abort = new AbortController();
    abort.abort();
    const drawn = await renderPage({
      ...base,
      signal: abort.signal,
      pdf,
      lib,
      pageNumber: 1,
      zoom: 1,
      width: 300,
    });
    expect(drawn).toBeNull();
    expect(cleanup).toHaveBeenCalledTimes(1);
  });

  it('cancels the drawing when the page is dropped', async () => {
    const gate: { finish: () => void } = { finish: () => undefined };
    const { pdf, lib, cancel } = fake(
      new Promise<void>((resolve) => {
        gate.finish = resolve;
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
    gate.finish();
    expect(await result).toBeNull();
  });

  it('frees the page and passes on the error when drawing fails', async () => {
    const { pdf, lib, cleanup } = fake(Promise.reject(new Error('draw')));
    await expect(
      renderPage({ ...base, pdf, lib, pageNumber: 1, zoom: 1, width: 300 })
    ).rejects.toThrow('draw');
    expect(cleanup).toHaveBeenCalledTimes(1);
  });

  it('draws at the device ratio with a transform, and never fits to a hidden (zero) width', async () => {
    vi.stubGlobal('devicePixelRatio', 2);
    const { pdf, lib, render } = fake();
    const drawn = await renderPage({ ...base, pdf, lib, pageNumber: 1, zoom: null, width: 0 });
    expect(drawn?.scale).toBe(1);
    expect(render).toHaveBeenCalledWith(expect.objectContaining({ transform: [2, 0, 0, 2, 0, 0] }));
    vi.unstubAllGlobals();
  });

  it('uses the smaller canvas cap on a phone', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    vi.stubGlobal('devicePixelRatio', 3);
    const { pdf, lib } = fake();
    const drawn = await renderPage({ ...base, pdf, lib, pageNumber: 1, zoom: 3, width: 300 });
    const canvas = drawn?.element.querySelector('canvas');
    expect((canvas?.width ?? 0) * (canvas?.height ?? 0)).toBeLessThanOrEqual(4_000_000);
    vi.unstubAllGlobals();
  });

  it('leaves out the links when the page was dropped while its text was being laid out', async () => {
    const { pdf } = fake();
    const abort = new AbortController();
    const dropping = {
      TextLayer: class {
        render = () => {
          abort.abort();
          return Promise.resolve();
        };
      },
    } as unknown as PdfLib;
    const drawn = await renderPage({
      ...base,
      signal: abort.signal,
      pdf,
      lib: dropping,
      pageNumber: 1,
      zoom: 1,
      width: 300,
    });
    expect(drawn?.element.querySelector('.pdf-link-layer')).toBeNull();
  });

  it('stops a drawing that takes too long and reports it', async () => {
    vi.useFakeTimers();
    const { pdf, lib, cancel } = fake(new Promise<void>(() => undefined));
    const result = renderPage({ ...base, pdf, lib, pageNumber: 1, zoom: 1, width: 300 });
    const caught = expect(result).rejects.toBeInstanceOf(TimeoutError);
    await vi.advanceTimersByTimeAsync(20_000);
    await caught;
    expect(cancel).toHaveBeenCalled();
    vi.useRealTimers();
  });

  it('falls back to a ratio of 1 when the device reports none', async () => {
    vi.stubGlobal('devicePixelRatio', 0);
    const { pdf, lib, render } = fake();
    await renderPage({ ...base, pdf, lib, pageNumber: 1, zoom: 1, width: 300 });
    expect(render).toHaveBeenCalledWith(expect.objectContaining({ transform: undefined }));
    vi.unstubAllGlobals();
  });
});

describe('inner links', () => {
  const link = [{ subtype: 'Link', rect: [0, 0, 5, 5], dest: 'x' }];
  const viewport = { transform: [1, 0, 0, 1, 0, 0] } as never;

  async function clickWith(
    resolved: unknown,
    getPageIndex: () => Promise<number> = () => Promise.resolve(2)
  ) {
    const goTo = vi.fn();
    const pdf = {
      getDestination: () => Promise.resolve(resolved),
      getPageIndex,
    } as unknown as PdfDocument;
    const layer = await buildLinks(pdf, page(link), viewport, goTo);
    layer.querySelector('a')?.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    return goTo;
  }

  it('turns to a page given as a number', async () => {
    expect(await clickWith([4])).toHaveBeenCalledWith(5);
  });

  it('turns to the page of a reference', async () => {
    expect(await clickWith([{ num: 1, gen: 0 }])).toHaveBeenCalledWith(3);
  });

  it.each([
    ['a destination that is not a list', 'oops'],
    ['a list that starts with nothing', [null]],
  ])('does nothing for %s', async (_name, resolved) => {
    expect(await clickWith(resolved)).not.toHaveBeenCalled();
  });

  it('does nothing when the page cannot be found', async () => {
    const goTo = await clickWith([{ num: 1, gen: 0 }], () => Promise.reject(new Error('gone')));
    expect(goTo).not.toHaveBeenCalled();
  });

  it('accepts a destination that is already a list', async () => {
    const goTo = vi.fn();
    const pdf = { getPageIndex: () => Promise.resolve(0) } as unknown as PdfDocument;
    const layer = await buildLinks(
      pdf,
      page([{ subtype: 'Link', rect: [0, 0, 5, 5], dest: [{ num: 3, gen: 0 }] }]),
      viewport,
      goTo
    );
    layer.querySelector('a')?.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(goTo).toHaveBeenCalledWith(1);
  });
});
