import { lazy, Suspense, useEffect, useState } from 'react';
import { useReportPgp } from '../../hooks/useReportPgp';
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
}

type Sniffed = { url: string; text: string | null };

/**
 * Sniff and show with a single request: transfer.sh counts every GET toward
 * Max-Downloads, so a second request (or a Range probe) could use up the
 * file. The caller only renders this for files within the preview size cap.
 * The whole file must be clearly UTF-8 text before anything is shown, and
 * it is shown as escaped text, never as HTML.
 */
async function loadText(url: string, signal: AbortSignal): Promise<string | null> {
  try {
    const res = await fetch(url, { signal });
    if (!res.ok) return null;
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (!looksLikeText(bytes)) return null;
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

export function SniffedPreview({ url, filename, contentType, onPgp }: SniffedPreviewProps) {
  const [result, setResult] = useState<Sniffed | null>(null);
  useReportPgp(result?.url === url ? result.text : null, onPgp);

  useEffect(() => {
    const controller = new AbortController();
    void loadText(url, controller.signal).then((text) => {
      if (!controller.signal.aborted) setResult({ url, text });
    });
    return () => {
      controller.abort();
    };
  }, [url]);

  if (result?.url !== url) return <PreviewLoading variant="dark" />;
  const card = (
    <GenericPreview
      filename={filename}
      contentType={contentType}
      reason={result.text ? 'the viewer failed to load or run.' : undefined}
    />
  );
  if (!result.text) return card;
  return (
    <ViewerBoundary fallback={card}>
      <Suspense fallback={<PreviewLoading variant="dark" />}>
        <CodeView code={result.text} filename={filename} />
      </Suspense>
    </ViewerBoundary>
  );
}
