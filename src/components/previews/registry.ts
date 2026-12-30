import type { ComponentType } from 'react';
import { MAX_PDF_PREVIEW_BYTES, MAX_TEXT_PREVIEW_BYTES, type PreviewKind } from '../../lib/preview';

/** What every viewer is given. A viewer reads only the props it needs. */
export interface ViewerProps {
  readonly url: string;
  readonly filename: string;
  readonly contentType: string;
  /** Called when the loaded text turns out to be PGP armour, i.e. an encrypted file. */
  readonly onPgp?: () => void;
  /** Called when a failed request shows the file is gone, so the page can refresh its limits. */
  readonly onGone?: () => void;
}

export interface ViewerSpec {
  /** Loads the viewer code. Heavy viewers keep their code out of the page until it is needed. */
  readonly load: () => Promise<{ default: ComponentType<ViewerProps> }>;
  /** Largest file the viewer is offered, or null when it streams the file and needs no cap. */
  readonly maxBytes: number | null;
  /** True when the viewer may request the file more than once (a media player seeks with ranges). */
  readonly multiRequest: boolean;
}

/**
 * The one place that says how each kind of preview is shown. The page, for
 * normal and for decrypted files alike, asks this registry instead of naming
 * viewers, so a new kind of preview is one entry.
 */
export const VIEWERS: Record<Exclude<PreviewKind, 'generic'>, ViewerSpec> = {
  image: {
    load: () => import('./ImagePreview').then((m) => ({ default: m.ImagePreview })),
    maxBytes: null,
    multiRequest: false,
  },
  video: {
    load: () => import('./VideoPreview').then((m) => ({ default: m.VideoPreview })),
    maxBytes: null,
    multiRequest: true,
  },
  audio: {
    load: () => import('./AudioPreview').then((m) => ({ default: m.AudioPreview })),
    maxBytes: null,
    multiRequest: true,
  },
  code: {
    load: () => import('./CodePreview').then((m) => ({ default: m.CodePreview })),
    maxBytes: MAX_TEXT_PREVIEW_BYTES,
    multiRequest: false,
  },
  markdown: {
    load: () => import('./MarkdownPreview').then((m) => ({ default: m.MarkdownPreview })),
    maxBytes: MAX_TEXT_PREVIEW_BYTES,
    multiRequest: false,
  },
  pdf: {
    load: () => import('./PdfPreview').then((m) => ({ default: m.PdfPreview })),
    maxBytes: MAX_PDF_PREVIEW_BYTES,
    multiRequest: false,
  },
};

const BY_KIND = new Map<string, ViewerSpec>(Object.entries(VIEWERS));

export function viewerFor(kind: PreviewKind): ViewerSpec | null {
  return BY_KIND.get(kind) ?? null;
}

/** The largest file the kind's viewer is offered, or null when it has no cap. */
export function previewCap(kind: PreviewKind): number | null {
  return viewerFor(kind)?.maxBytes ?? null;
}

/** True when a file of this size is over the viewer's cap. */
export function overCap(kind: PreviewKind, size: number): boolean {
  const max = viewerFor(kind)?.maxBytes;
  return max != null && size > max;
}

/** True for a viewer that may fetch the file repeatedly. */
export function isMultiRequest(kind: PreviewKind): boolean {
  return viewerFor(kind)?.multiRequest ?? false;
}
