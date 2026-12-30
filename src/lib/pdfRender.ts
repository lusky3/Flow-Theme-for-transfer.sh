import type { PdfDocument, PdfLib, PdfPage } from './pdfEngine';

/** Pixels in one page canvas: a phone gets much less than a desktop, so a large page cannot exhaust its memory. */
export const MAX_CANVAS_PIXELS = 16_000_000;
export const MAX_CANVAS_PIXELS_PHONE = 4_000_000;
/** A PDF with more pages than this is not offered. */
export const MAX_PDF_PAGES = 2000;
export const OPEN_TIMEOUT_MS = 30_000;
export const RENDER_TIMEOUT_MS = 20_000;

export const MIN_ZOOM = 0.5;
export const MAX_ZOOM = 3;
export const ZOOM_STEP = 0.25;

export class TimeoutError extends Error {}

/** Rejects with a TimeoutError when the work takes longer than `ms`, and runs `onTimeout` to stop it. */
export function withTimeout<T>(work: Promise<T>, ms: number, onTimeout: () => void): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      onTimeout();
      reject(new TimeoutError('timed out'));
    }, ms);
  });
  return Promise.race([work, limit]).finally(() => {
    clearTimeout(timer);
  });
}

/** A device-pixel ratio that keeps the canvas within `maxPixels`. */
export function canvasOutputScale(
  width: number,
  height: number,
  ratio: number,
  maxPixels: number
): number {
  const wanted = Math.max(ratio, 1);
  const area = width * height * wanted * wanted;
  return area > maxPixels ? Math.sqrt(maxPixels / (width * height)) : wanted;
}

export function clampZoom(zoom: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

const LINK_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);

/** The address of a link in a PDF, only when it is http, https or mailto. Anything else does nothing. */
export function safeLinkUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  try {
    const url = new URL(raw);
    return LINK_PROTOCOLS.has(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

export function isPhone(): boolean {
  return globalThis.matchMedia?.('(max-width: 640px), (pointer: coarse)').matches === true;
}

interface Annotation {
  subtype?: string;
  rect?: number[];
  url?: string;
  unsafeUrl?: string;
  dest?: unknown;
}

type Viewport = ReturnType<PdfPage['getViewport']>;

async function pageIndexOf(pdf: PdfDocument, dest: unknown): Promise<number | null> {
  try {
    const resolved = typeof dest === 'string' ? await pdf.getDestination(dest) : dest;
    if (!Array.isArray(resolved)) return null;
    const target: unknown = resolved[0];
    if (typeof target === 'number') return target;
    return target && typeof target === 'object'
      ? await pdf.getPageIndex(target as Parameters<PdfDocument['getPageIndex']>[0])
      : null;
  } catch {
    return null;
  }
}

function linkBox(a: HTMLAnchorElement, rect: number[], viewport: Viewport) {
  const [a0, b0, c0, d0, e0, f0] = viewport.transform;
  const at = (x: number, y: number) => [a0 * x + c0 * y + e0, b0 * x + d0 * y + f0];
  const [x1, y1] = at(rect[0], rect[1]);
  const [x2, y2] = at(rect[2], rect[3]);
  a.style.left = `${Math.min(x1, x2)}px`;
  a.style.top = `${Math.min(y1, y2)}px`;
  a.style.width = `${Math.abs(x2 - x1)}px`;
  a.style.height = `${Math.abs(y2 - y1)}px`;
}

/** Link boxes over the page. External links open in a new tab with no opener; inner links turn the page. */
export async function buildLinks(
  pdf: PdfDocument,
  page: PdfPage,
  viewport: Viewport,
  goTo: (pageNumber: number) => void
): Promise<HTMLElement> {
  const layer = document.createElement('div');
  layer.className = 'pdf-link-layer';
  const annotations = (await page.getAnnotations()) as Annotation[];
  for (const note of annotations) {
    if (note.subtype !== 'Link' || !note.rect) continue;
    const external = safeLinkUrl(note.url ?? note.unsafeUrl);
    if (!external && note.dest == null) continue;
    const a = document.createElement('a');
    linkBox(a, note.rect, viewport);
    if (external) {
      a.href = external;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.setAttribute('aria-label', `Link to ${external}`);
    } else {
      a.href = '#';
      a.setAttribute('aria-label', 'Link to another page');
      a.addEventListener('click', (event) => {
        event.preventDefault();
        void pageIndexOf(pdf, note.dest).then((index) => {
          if (index !== null) goTo(index + 1);
        });
      });
    }
    layer.append(a);
  }
  return layer;
}

export interface RenderedPage {
  /** The finished page, for the caller to put on screen. */
  readonly element: HTMLElement;
  /** The scale the page was drawn at, as a share of its natural size. */
  readonly scale: number;
  /** Stops the drawing and frees the page. */
  readonly dispose: () => void;
}

interface RenderOptions {
  readonly pdf: PdfDocument;
  readonly lib: PdfLib;
  readonly pageNumber: number;
  /** A fixed zoom, or null to fit the page to `width`. */
  readonly zoom: number | null;
  readonly width: number;
  readonly goTo: (pageNumber: number) => void;
  /** Aborted when the page is no longer wanted: the drawing is stopped. */
  readonly signal: AbortSignal;
}

/** A canvas for the viewport, no larger than the pixel cap of the device. */
function makeCanvas(viewport: Viewport) {
  const cap = isPhone() ? MAX_CANVAS_PIXELS_PHONE : MAX_CANVAS_PIXELS;
  const ratio = canvasOutputScale(
    viewport.width,
    viewport.height,
    globalThis.devicePixelRatio || 1,
    cap
  );
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(viewport.width * ratio));
  canvas.height = Math.max(1, Math.floor(viewport.height * ratio));
  canvas.style.width = `${Math.floor(viewport.width)}px`;
  canvas.style.height = `${Math.floor(viewport.height)}px`;
  canvas.setAttribute('aria-hidden', 'true');
  return { canvas, ratio };
}

/** Draws one page, its text layer and its links off screen. */
export async function renderPage(options: RenderOptions): Promise<RenderedPage | null> {
  const { pdf, lib, pageNumber, zoom, width, goTo, signal } = options;
  const page = await pdf.getPage(pageNumber);
  const stage = document.createElement('div');
  stage.className = 'pdf-page';
  const dispose = () => {
    stage.replaceChildren();
    page.cleanup();
  };
  try {
    const natural = page.getViewport({ scale: 1 });
    const scale = clampZoom(zoom ?? (width > 0 ? width / natural.width : 1));
    const viewport = page.getViewport({ scale });
    const { canvas, ratio } = makeCanvas(viewport);

    const task = page.render({
      canvas,
      viewport,
      transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0],
    });
    const stop = () => {
      void task.cancel();
    };
    signal.addEventListener('abort', stop, { once: true });
    await withTimeout(task.promise, RENDER_TIMEOUT_MS, () => {
      stop();
    }).finally(() => {
      signal.removeEventListener('abort', stop);
    });
    if (signal.aborted) {
      dispose();
      return null;
    }

    const text = document.createElement('div');
    text.className = 'pdf-text-layer';
    stage.style.setProperty('--total-scale-factor', String(scale));
    stage.style.width = canvas.style.width;
    stage.style.height = canvas.style.height;
    stage.replaceChildren(canvas, text);
    await new lib.TextLayer({
      textContentSource: page.streamTextContent(),
      container: text,
      viewport,
    }).render();
    if (!signal.aborted) stage.append(await buildLinks(pdf, page, viewport, goTo));
    return { element: stage, scale, dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}
