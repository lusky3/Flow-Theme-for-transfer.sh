import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useReportPgp } from '../../hooks/useReportPgp';
import { GONE_REASON, UNREACHABLE_REASON } from '../../hooks/useLoadFailure';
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

type Outcome = 'text' | 'not-text' | 'gone' | 'failed';
type Sniffed = { url: string; text: string | null; outcome: Outcome };

/**
 * Sniff and show with a single request: transfer.sh counts every GET toward
 * Max-Downloads, so a second request (or a Range probe) could use up the
 * file. The caller only renders this for files within the preview size cap.
 * The whole file must be clearly UTF-8 text before anything is shown, and
 * it is shown as escaped text, never as HTML. The response status tells a failed
 * request (no HEAD needed) from content that is not text.
 */
async function loadText(url: string, signal: AbortSignal): Promise<Omit<Sniffed, 'url'>> {
  try {
    const res = await fetch(url, { signal });
    if (res.status === 404 || res.status === 410) return { text: null, outcome: 'gone' };
    if (!res.ok) return { text: null, outcome: 'failed' };
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (!looksLikeText(bytes)) return { text: null, outcome: 'not-text' };
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), outcome: 'text' };
  } catch {
    return { text: null, outcome: 'failed' };
  }
}

function cardReason(result: Sniffed): string | undefined {
  if (result.outcome === 'gone') return GONE_REASON;
  if (result.outcome === 'failed') return UNREACHABLE_REASON;
  return result.text ? 'the viewer failed to load or run.' : undefined;
}

export function SniffedPreview({ url, filename, contentType, onPgp, onGone }: SniffedPreviewProps) {
  const [result, setResult] = useState<Sniffed | null>(null);
  const onGoneRef = useRef(onGone);
  useEffect(() => {
    onGoneRef.current = onGone;
  });
  useReportPgp(result?.url === url ? result.text : null, onPgp);

  useEffect(() => {
    const controller = new AbortController();
    void loadText(url, controller.signal).then((loaded) => {
      if (controller.signal.aborted) return;
      setResult({ url, ...loaded });
      if (loaded.outcome === 'gone') onGoneRef.current?.();
    });
    return () => {
      controller.abort();
    };
  }, [url]);

  if (result?.url !== url) return <PreviewLoading variant="dark" />;
  const card = (
    <GenericPreview filename={filename} contentType={contentType} reason={cardReason(result)} />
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
