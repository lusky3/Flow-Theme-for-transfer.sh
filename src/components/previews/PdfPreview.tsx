import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Maximize2, ZoomIn, ZoomOut } from 'lucide-react';
import { useLoadBody } from '../../hooks/useLoadBody';
import {
  loadPdfjs,
  documentOptions,
  isViewerFailure,
  type PdfDocument,
  type PdfLib,
} from '../../lib/pdfEngine';
import {
  MAX_PDF_PAGES,
  MAX_ZOOM,
  MIN_ZOOM,
  OPEN_TIMEOUT_MS,
  TimeoutError,
  ZOOM_STEP,
  nextZoom,
  renderPage,
  withTimeout,
  type RenderedPage,
} from '../../lib/pdfRender';
import { GenericPreview } from './GenericPreview';
import { PreviewLoading } from './PreviewContainer';

interface PdfPreviewProps {
  readonly url: string;
  readonly filename: string;
  readonly contentType?: string;
  readonly onGone?: () => void;
}

interface Failure {
  readonly reason: string;
  readonly note?: string;
}

type Opened =
  | { readonly status: 'opening' }
  | { readonly status: 'ready'; readonly pdf: PdfDocument; readonly lib: PdfLib }
  | ({ readonly status: 'failed' } & Failure);

const PASSWORD_FAILURE: Failure = {
  reason: 'this PDF is protected with its own password.',
  note: 'This PDF needs a password. Download it to open it.',
};

function describeOpenError(error: unknown): Failure {
  const name = error instanceof Error ? error.name : '';
  if (isViewerFailure(error)) return { reason: 'the PDF viewer could not be loaded.' };
  if (name === 'PasswordException') return PASSWORD_FAILURE;
  if (error instanceof TimeoutError) return { reason: 'the PDF took too long to open.' };
  if (name === 'InvalidPDFException' || name === 'FormatError') {
    return { reason: 'the file is damaged or is not a PDF.' };
  }
  return { reason: 'the PDF viewer could not open this file.' };
}

/** Opens the document from bytes already in the page. PDF.js is never given the address. */
function useOpenedPdf(bytes: Uint8Array): Opened {
  const [opened, setOpened] = useState<{ bytes: Uint8Array; state: Opened } | null>(null);

  useEffect(() => {
    let cancelled = false;
    let task: { destroy: () => Promise<void> } | null = null;
    const settle = (state: Opened) => {
      if (!cancelled) setOpened({ bytes, state });
    };
    void (async () => {
      try {
        const lib = await loadPdfjs();
        // PDF.js may hand the buffer to its worker and empty it: give it a copy.
        const loading = lib.getDocument(documentOptions(bytes.slice()));
        task = loading;
        const pdf = await withTimeout(loading.promise, OPEN_TIMEOUT_MS, () => {
          void loading.destroy();
        });
        if (pdf.numPages > MAX_PDF_PAGES) {
          void loading.destroy();
          settle({
            status: 'failed',
            reason: `the PDF has more than ${MAX_PDF_PAGES.toLocaleString('en-US')} pages.`,
          });
        } else {
          settle({ status: 'ready', pdf, lib });
        }
      } catch (error) {
        settle({ status: 'failed', ...describeOpenError(error) });
      }
    })();
    return () => {
      cancelled = true;
      void task?.destroy();
    };
  }, [bytes]);

  return opened?.bytes === bytes ? opened.state : { status: 'opening' };
}

export function PdfPreview({ url, filename, contentType = '', onGone }: PdfPreviewProps) {
  const body = useLoadBody(url, 'bytes', onGone);
  if (body.status === 'loading') return <PreviewLoading />;
  if (body.status === 'failed') {
    return <GenericPreview filename={filename} contentType={contentType} reason={body.reason} />;
  }
  return <PdfDocumentView bytes={body.data} filename={filename} contentType={contentType} />;
}

interface DocumentViewProps {
  readonly bytes: Uint8Array;
  readonly filename: string;
  readonly contentType: string;
}

function PdfDocumentView({ bytes, filename, contentType }: DocumentViewProps) {
  const opened = useOpenedPdf(bytes);
  if (opened.status === 'opening') return <PreviewLoading />;
  if (opened.status === 'failed') {
    return (
      <GenericPreview
        filename={filename}
        contentType={contentType}
        reason={opened.reason}
        note={opened.note}
      />
    );
  }
  return <PdfPages pdf={opened.pdf} lib={opened.lib} filename={filename} />;
}

/** The width available to a page, followed as the window or the container changes. */
function useWidth(el: HTMLElement | null): number {
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!el) return;
    const measure = () => {
      // The padding of the scroller is not available to the page.
      setWidth(Math.max(0, Math.floor(el.clientWidth - 32)));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => {
      observer.disconnect();
    };
  }, [el]);
  return width;
}

interface PagesProps {
  readonly pdf: PdfDocument;
  readonly lib: PdfLib;
  readonly filename: string;
}

type Zoom = number | 'fit';

type KeyAction = 'next' | 'previous' | 'zoomIn' | 'zoomOut' | 'fit';

const KEY_ACTIONS = new Map<string, KeyAction>([
  ['PageDown', 'next'],
  ['PageUp', 'previous'],
  ['+', 'zoomIn'],
  ['=', 'zoomIn'],
  ['-', 'zoomOut'],
  ['0', 'fit'],
]);

/** The arrows turn pages only while the page does not scroll sideways. */
const ARROW_ACTIONS = new Map<string, KeyAction>([
  ['ArrowRight', 'next'],
  ['ArrowLeft', 'previous'],
]);

/** What a key does in the viewer. */
function keyAction(key: string, sideways: boolean): KeyAction | undefined {
  return KEY_ACTIONS.get(key) ?? (sideways ? undefined : ARROW_ACTIONS.get(key));
}

interface ToolbarProps {
  readonly pageNumber: number;
  readonly total: number;
  readonly scale: number;
  readonly fit: boolean;
  readonly goTo: (pageNumber: number) => void;
  readonly zoomBy: (delta: number) => void;
  readonly fitWidth: () => void;
}

function ToolbarButton(props: {
  readonly label: string;
  readonly onClick: () => void;
  readonly disabled?: boolean;
  readonly pressed?: boolean;
  readonly children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={props.onClick}
      disabled={props.disabled}
      aria-pressed={props.pressed}
      className="btn btn-ghost p-2"
      title={props.label}
      aria-label={props.label}
    >
      {props.children}
    </button>
  );
}

function PdfToolbar({ pageNumber, total, scale, fit, goTo, zoomBy, fitWidth }: ToolbarProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const commitDraft = () => {
    const n = Number.parseInt(draft ?? '', 10);
    if (Number.isFinite(n)) goTo(n);
    setDraft(null);
  };
  return (
    <div className="flex flex-wrap items-center gap-2" role="toolbar" aria-label="PDF controls">
      <ToolbarButton
        label="Previous page"
        onClick={() => {
          goTo(pageNumber - 1);
        }}
        disabled={pageNumber <= 1}
      >
        <ChevronLeft className="w-4 h-4" />
      </ToolbarButton>
      <div className="flex items-center gap-1 text-sm text-gray-600 dark:text-gray-300">
        <input
          aria-label="Page number"
          type="text"
          inputMode="numeric"
          value={draft ?? String(pageNumber)}
          onChange={(e) => {
            setDraft(e.target.value);
          }}
          onBlur={commitDraft}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commitDraft();
          }}
          className="w-14 px-2 py-1 text-center border border-gray-300 dark:border-gray-700 rounded-md bg-white dark:bg-gray-800"
        />
        <span>of {total}</span>
      </div>
      <ToolbarButton
        label="Next page"
        onClick={() => {
          goTo(pageNumber + 1);
        }}
        disabled={pageNumber >= total}
      >
        <ChevronRight className="w-4 h-4" />
      </ToolbarButton>
      <span className="mx-1 h-5 border-l border-gray-300 dark:border-gray-700" aria-hidden="true" />
      <ToolbarButton
        label="Zoom out"
        onClick={() => {
          zoomBy(-ZOOM_STEP);
        }}
        disabled={scale <= MIN_ZOOM}
      >
        <ZoomOut className="w-4 h-4" />
      </ToolbarButton>
      <span className="text-sm text-gray-500 dark:text-gray-400" aria-live="polite">
        {Math.round(scale * 100)}%
      </span>
      <ToolbarButton
        label="Zoom in"
        onClick={() => {
          zoomBy(ZOOM_STEP);
        }}
        disabled={scale >= MAX_ZOOM}
      >
        <ZoomIn className="w-4 h-4" />
      </ToolbarButton>
      <ToolbarButton label="Fit to width" onClick={fitWidth} pressed={fit}>
        <Maximize2 className="w-4 h-4" />
      </ToolbarButton>
    </div>
  );
}

const DRAW_FAILURE = 'This page could not be drawn. Other pages may still work.';

interface DrawingOptions {
  readonly pdf: PdfDocument;
  readonly lib: PdfLib;
  readonly pageNumber: number;
  readonly zoom: Zoom;
  readonly width: number;
  readonly goTo: (pageNumber: number) => void;
  readonly host: React.RefObject<HTMLElement | null>;
}

/**
 * Only the page on screen exists. A new page is drawn off screen and swapped into `host`, so the old
 * one stays until then and is freed as it is replaced, and with the viewer. A page that cannot be
 * drawn leaves `failed` set for that page and zoom only: the visitor can go on to another page.
 */
function usePageDrawing({ pdf, lib, pageNumber, zoom, width, goTo, host }: DrawingOptions) {
  const [scale, setScale] = useState(1);
  const [failedAt, setFailedAt] = useState<string | null>(null);
  const shown = useRef<RenderedPage | null>(null);
  const position = `${pageNumber}:${zoom}:${width}`;

  useEffect(() => {
    const target = host.current;
    if (!target || width === 0) return;
    const abort = new AbortController();
    const fixed = zoom === 'fit' ? null : zoom;
    void renderPage({ pdf, lib, pageNumber, zoom: fixed, width, goTo, signal: abort.signal })
      .then((page) => {
        if (!page) return;
        if (abort.signal.aborted) {
          page.dispose();
          return;
        }
        const previous = shown.current;
        shown.current = page;
        target.replaceChildren(page.element);
        previous?.dispose();
        setScale(page.scale);
        setFailedAt(null);
      })
      .catch(() => {
        if (abort.signal.aborted) return;
        // The page that was on screen is not this page: take it away.
        target.replaceChildren();
        shown.current?.dispose();
        shown.current = null;
        setFailedAt(`${pageNumber}:${zoom}:${width}`);
      });
    return () => {
      abort.abort();
    };
  }, [pdf, lib, pageNumber, zoom, width, goTo, host]);

  useEffect(
    () => () => {
      shown.current?.dispose();
      shown.current = null;
    },
    []
  );

  return { scale, failed: failedAt === position };
}

interface KeyControls {
  readonly pageNumber: number;
  readonly goTo: (pageNumber: number) => void;
  readonly zoomBy: (delta: number) => void;
  readonly setZoom: React.Dispatch<React.SetStateAction<Zoom>>;
}

/** A key handler for the page area that runs the action a key stands for. */
function viewerKeyHandler({ pageNumber, goTo, zoomBy, setZoom }: KeyControls) {
  const actions = new Map<KeyAction, () => void>([
    [
      'next',
      () => {
        goTo(pageNumber + 1);
      },
    ],
    [
      'previous',
      () => {
        goTo(pageNumber - 1);
      },
    ],
    [
      'zoomIn',
      () => {
        zoomBy(ZOOM_STEP);
      },
    ],
    [
      'zoomOut',
      () => {
        zoomBy(-ZOOM_STEP);
      },
    ],
    [
      'fit',
      () => {
        setZoom('fit');
      },
    ],
  ]);
  return (event: React.KeyboardEvent<HTMLElement>) => {
    if (event.target !== event.currentTarget) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const el = event.currentTarget;
    const action = keyAction(event.key, el.scrollWidth > el.clientWidth);
    if (!action) return;
    event.preventDefault();
    actions.get(action)?.();
  };
}

interface PageAreaProps {
  readonly label: string;
  readonly scrollerRef: React.RefCallback<HTMLElement>;
  readonly hostRef: React.RefObject<HTMLDivElement | null>;
  readonly onKeyDown: React.KeyboardEventHandler<HTMLElement>;
  /** Shown in place of the page when it could not be drawn. */
  readonly failure: string | null;
}

/** The scrolling area the page is drawn into. */
function PdfPageArea({ label, scrollerRef, hostRef, onKeyDown, failure }: PageAreaProps) {
  return (
    <>
      {/* A scrollable area has to take focus for the keyboard to scroll it and to turn pages. */}
      {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions */}
      <section
        ref={scrollerRef}
        aria-label={label}
        // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex
        tabIndex={0}
        onKeyDown={onKeyDown}
        className="overflow-auto bg-gray-100 dark:bg-gray-900 rounded-lg p-4 max-h-[75vh] min-h-[200px] focus-visible:outline-2 focus-visible:outline-blue-500"
      >
        <div ref={hostRef} data-testid="pdf-page-host" />
        {failure && (
          <p role="alert" className="text-center text-sm text-gray-600 dark:text-gray-300 py-8">
            {failure}
          </p>
        )}
      </section>
    </>
  );
}

/** Which page is shown and at what zoom. */
function useViewPosition(total: number) {
  const [pageNumber, setPageNumber] = useState(1);
  const [zoom, setZoom] = useState<Zoom>('fit');
  const goTo = useCallback(
    (n: number) => {
      setPageNumber(Math.min(total, Math.max(1, n)));
    },
    [total]
  );
  return { pageNumber, goTo, zoom, setZoom };
}

function PdfPages({ pdf, lib, filename }: PagesProps) {
  const total = pdf.numPages;
  const { pageNumber, goTo, zoom, setZoom } = useViewPosition(total);
  const [scroller, setScroller] = useState<HTMLElement | null>(null);
  const host = useRef<HTMLDivElement>(null);
  const width = useWidth(scroller);
  const { scale: shownScale, failed } = usePageDrawing({
    pdf,
    lib,
    pageNumber,
    zoom,
    width,
    goTo,
    host,
  });

  const zoomBy = (delta: number) => {
    const next = nextZoom(shownScale, delta);
    if (next !== null) setZoom(next);
  };

  const onKeyDown = viewerKeyHandler({ pageNumber, goTo, zoomBy, setZoom });

  return (
    <div className="space-y-4">
      <PdfToolbar
        pageNumber={pageNumber}
        total={total}
        scale={shownScale}
        fit={zoom === 'fit'}
        goTo={goTo}
        zoomBy={zoomBy}
        fitWidth={() => {
          setZoom('fit');
        }}
      />

      <PdfPageArea
        label={`PDF: ${filename}, page ${pageNumber} of ${total}`}
        scrollerRef={setScroller}
        hostRef={host}
        onKeyDown={onKeyDown}
        failure={failed ? DRAW_FAILURE : null}
      />
      <p className="sr-only" aria-live="polite">
        Page {pageNumber} of {total}
      </p>
    </div>
  );
}
