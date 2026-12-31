import { useEffect, useState } from 'react';
import { useLoadBody } from '../../hooks/useLoadBody';
import { MAX_PHOTO_BYTES } from '../../lib/preview';
import {
  PhotoError,
  failureReason,
  isBigTiff,
  pixelLimit,
  readHeicHeader,
  readTiffHeader,
  sniffPhoto,
  type PhotoHeader,
  type PhotoKind,
} from '../../lib/photo';
import { isPhone } from '../../lib/pdfRender';
import { decodeInWorker } from '../../lib/photoRun';
import { GenericPreview } from './GenericPreview';
import { ImageViewer } from './ImagePreview';
import { PreviewLoading } from './PreviewContainer';
import type { ViewerProps } from './registry';

type Shown =
  | { readonly status: 'working' }
  | { readonly status: 'ready'; readonly src: string; readonly pages: number }
  | { readonly status: 'failed'; readonly reason: string };

const TOO_BIG = `this photo is larger than ${MAX_PHOTO_BYTES / (1024 * 1024)} MB.`;

/** True when the browser itself can show the picture at this address. */
function browserShows(src: string): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const probe = new Image();
    probe.addEventListener('load', () => {
      resolve(true);
    });
    probe.addEventListener('error', () => {
      resolve(false);
    });
    probe.src = src;
  });
}

function headerOf(kind: PhotoKind, bytes: Uint8Array): PhotoHeader | null {
  if (kind.format === 'tiff') return readTiffHeader(bytes);
  return kind.format === 'heic' ? readHeicHeader(bytes) : null;
}

/** A reason to refuse the file from what its header says, before anything decodes it. */
function refusal(kind: PhotoKind, header: PhotoHeader | null, phone: boolean): string | null {
  if (kind.format === 'tiff' && !header) return failureReason('damaged');
  if (header && header.width * header.height > pixelLimit(phone)) {
    return failureReason('too-large', header.width * header.height, phone);
  }
  return null;
}

function reasonOf(error: unknown, phone: boolean): string {
  if (!(error instanceof PhotoError)) return failureReason('damaged');
  return failureReason(
    error.code,
    error.pixels,
    error.code === 'too-large' ? phone : false,
    error.detail
  );
}

/** What is shown when the viewer was closed before an answer: nothing, and the page ignores it. */
const STOPPED: Shown = { status: 'working' };

/** True when the viewer was closed, so that nothing more is started. */
const isStopped = (signal: AbortSignal): boolean => signal.aborted;

/** The worker decodes the same bytes. The picture it makes is revoked with the others. */
async function decodeShown(
  kind: PhotoKind,
  bytes: Uint8Array,
  signal: AbortSignal,
  owned: string[],
  pages: number
): Promise<Shown> {
  if (kind.format === 'other') return { status: 'failed', reason: failureReason('damaged') };
  try {
    const decoded = await decodeInWorker(kind.format, bytes, signal);
    if (isStopped(signal)) return STOPPED;
    const src = URL.createObjectURL(decoded.blob);
    owned.push(src);
    return { status: 'ready', src, pages };
  } catch (error) {
    return { status: 'failed', reason: reasonOf(error, isPhone()) };
  }
}

/**
 * Shows a photo that is already in the page: the browser first, through a blob address (some show
 * HEIC or TIFF themselves), then a Web Worker that decodes the same bytes. The blob addresses are
 * revoked when they are no longer needed, and the worker is stopped on unmount.
 */
async function show(bytes: Uint8Array, signal: AbortSignal, owned: string[]): Promise<Shown> {
  if (isBigTiff(bytes)) {
    return { status: 'failed', reason: failureReason('unsupported-kind', 0, false, 'BigTIFF') };
  }
  const kind = sniffPhoto(bytes);
  if (!kind) return { status: 'failed', reason: failureReason('damaged') };
  const header = headerOf(kind, bytes);
  const refused = refusal(kind, header, isPhone());
  if (refused) return { status: 'failed', reason: refused };
  const own = URL.createObjectURL(new Blob([bytes as BlobPart], { type: kind.mime }));
  owned.push(own);
  const pages = header?.pages ?? 1;
  const shownByBrowser = await browserShows(own);
  if (shownByBrowser && !isStopped(signal)) return { status: 'ready', src: own, pages };
  URL.revokeObjectURL(own);
  // the viewer was closed while the browser was trying: nothing more is started
  return isStopped(signal) ? STOPPED : decodeShown(kind, bytes, signal, owned, pages);
}

function useShown(bytes: Uint8Array): Shown {
  const [shown, setShown] = useState<{ bytes: Uint8Array; state: Shown } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const owned: string[] = [];
    void show(bytes, controller.signal, owned).then((state) => {
      if (!controller.signal.aborted) setShown({ bytes, state });
    });
    return () => {
      controller.abort();
      for (const address of owned) URL.revokeObjectURL(address);
    };
  }, [bytes]);
  return shown?.bytes === bytes ? shown.state : { status: 'working' };
}

function PhotoView({
  bytes,
  filename,
  contentType,
}: {
  readonly bytes: Uint8Array;
  readonly filename: string;
  readonly contentType: string;
}) {
  const [broken, setBroken] = useState<string | null>(null);
  const shown = useShown(bytes);
  if (shown.status === 'working') return <PreviewLoading />;
  const reason =
    shown.status === 'failed'
      ? shown.reason
      : broken === shown.src
        ? 'the browser could not show this photo.'
        : null;
  if (reason)
    return <GenericPreview filename={filename} contentType={contentType} reason={reason} />;
  if (shown.status !== 'ready') return null;
  return (
    <div className="space-y-2">
      <ImageViewer
        src={shown.src}
        filename={filename}
        onError={() => {
          setBroken(shown.src);
        }}
      />
      {shown.pages > 1 && (
        <output className="block text-sm text-gray-600 dark:text-gray-400">
          This file has {shown.pages.toLocaleString('en-US')} pages. The first is shown.
        </output>
      )}
    </div>
  );
}

/** An iPhone photo (HEIC or HEIF) or a TIFF: one GET, then the same viewer as any other picture. */
export function PhotoPreview({ url, filename, contentType, onGone }: ViewerProps) {
  const body = useLoadBody(url, 'bytes', onGone);
  if (body.status === 'loading') return <PreviewLoading />;
  const card = (reason: string) => (
    <GenericPreview filename={filename} contentType={contentType} reason={reason} />
  );
  if (body.status === 'failed') return card(body.reason);
  if (body.data.length > MAX_PHOTO_BYTES) return card(TOO_BIG);
  return <PhotoView bytes={body.data} filename={filename} contentType={contentType} />;
}
