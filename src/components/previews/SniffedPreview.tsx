import { useEffect, useState } from 'react';
import { looksLikeText } from '../../lib/preview';
import { CodePreview } from './CodePreview';
import { GenericPreview } from './GenericPreview';
import { PreviewLoading } from './PreviewContainer';

interface SniffedPreviewProps {
  readonly url: string;
  readonly filename: string;
  readonly contentType: string;
}

const SAMPLE_BYTES = 4096;

/**
 * For a file the name and content type cannot classify: look at the first
 * few KB and show it as plain highlighted text only when it is clearly text.
 * Anything else keeps the generic card. Text is never rendered as HTML.
 */
export function SniffedPreview({ url, filename, contentType }: SniffedPreviewProps) {
  const [result, setResult] = useState<{ url: string; isText: boolean } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch(url, { headers: { Range: `bytes=0-${SAMPLE_BYTES - 1}` }, signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) return false;
        const sample = new Uint8Array(await res.arrayBuffer()).subarray(0, SAMPLE_BYTES);
        return looksLikeText(sample);
      })
      .catch(() => false)
      .then((isText) => {
        if (!controller.signal.aborted) setResult({ url, isText });
      });
    return () => controller.abort();
  }, [url]);

  if (result?.url !== url) return <PreviewLoading variant="dark" />;
  if (result.isText) return <CodePreview url={url} filename={filename} />;
  return <GenericPreview filename={filename} contentType={contentType} />;
}
