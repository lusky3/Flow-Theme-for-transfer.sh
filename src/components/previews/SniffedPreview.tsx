import { lazy, Suspense, useMemo } from 'react';
import { useReportPgp } from '../../hooks/useReportPgp';
import { useLoadBody } from '../../hooks/useLoadBody';
import { looksLikeText } from '../../lib/preview';
import { GenericPreview } from './GenericPreview';
import { PreviewLoading } from './PreviewContainer';
import { ViewerBoundary } from './PreviewViewer';

const CodeView = lazy(() => import('./CodePreview').then((m) => ({ default: m.CodeView })));

interface SniffedPreviewProps {
  readonly url: string;
  readonly filename: string;
  readonly contentType: string;
  readonly onPgp?: () => void;
  readonly onGone?: () => void;
}

/**
 * Sniff and show with a single request: transfer.sh counts every GET toward
 * Max-Downloads, so a second request (or a Range probe) could use up the
 * file. The caller only renders this for files within the preview size cap.
 * The whole file must be clearly UTF-8 text before anything is shown, and
 * it is shown as escaped text, never as HTML.
 */
function decodeText(bytes: Uint8Array): string | null {
  if (!looksLikeText(bytes)) return null;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

export function SniffedPreview({ url, filename, contentType, onPgp, onGone }: SniffedPreviewProps) {
  const body = useLoadBody(url, 'bytes', onGone);
  const bytes = body.status === 'ready' ? body.data : null;
  const text = useMemo(() => (bytes ? decodeText(bytes) : null), [bytes]);
  useReportPgp(text, onPgp);

  if (body.status === 'loading') return <PreviewLoading variant="dark" />;
  const card = (
    <GenericPreview
      filename={filename}
      contentType={contentType}
      reason={
        body.status === 'failed'
          ? body.reason
          : text
            ? 'the viewer failed to load or run.'
            : undefined
      }
    />
  );
  if (!text) return card;
  return (
    <ViewerBoundary fallback={card}>
      <Suspense fallback={<PreviewLoading variant="dark" />}>
        <CodeView code={text} filename={filename} />
      </Suspense>
    </ViewerBoundary>
  );
}
