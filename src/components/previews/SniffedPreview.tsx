import { useEffect, useState } from 'react';
import { looksLikeText } from '../../lib/preview';
import { CodeView } from './CodePreview';
import { GenericPreview } from './GenericPreview';
import { PreviewLoading } from './PreviewContainer';

interface SniffedPreviewProps {
  readonly url: string;
  readonly filename: string;
  readonly contentType: string;
}

const SAMPLE_BYTES = 4096;

type Sniffed = { url: string; text: string | null };

/**
 * Sniff and show with a single request: transfer.sh counts every GET toward
 * Max-Downloads, so a second request (or a Range probe) could use up the
 * file. The caller only renders this for files within the preview size cap.
 * The first few KB must be clearly UTF-8 text before anything is shown, and
 * it is shown as escaped text, never as HTML.
 */
async function loadText(url: string, signal: AbortSignal): Promise<string | null> {
  try {
    const res = await fetch(url, { signal });
    if (!res.ok) return null;
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (!looksLikeText(bytes.subarray(0, SAMPLE_BYTES))) return null;
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

export function SniffedPreview({ url, filename, contentType }: SniffedPreviewProps) {
  const [result, setResult] = useState<Sniffed | null>(null);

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
  if (result.text) return <CodeView code={result.text} filename={filename} />;
  return <GenericPreview filename={filename} contentType={contentType} />;
}
