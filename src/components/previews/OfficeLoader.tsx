import type { ReactNode } from 'react';
import { useLoadBody } from '../../hooks/useLoadBody';
import { useOfficeRun } from '../../hooks/useOfficeRun';
import { MAX_OFFICE_BYTES } from '../../lib/preview';
import type { OfficeFormat } from '../../lib/office/office';
import { GenericPreview } from './GenericPreview';
import { PreviewLoading } from './PreviewContainer';
import type { ViewerProps } from './registry';

const TOO_BIG = `this file is larger than ${MAX_OFFICE_BYTES / (1024 * 1024)} MB.`;

interface LoaderProps<R> extends ViewerProps {
  readonly format: OfficeFormat;
  /** Reads the bytes in a worker. A function of the module, so that it never changes. */
  readonly run: (bytes: Uint8Array, signal: AbortSignal) => Promise<R>;
  readonly children: (result: R) => ReactNode;
}

interface RunProps<R> extends LoaderProps<R> {
  readonly bytes: Uint8Array;
}

function Run<R>({ bytes, format, run, children, filename, contentType }: RunProps<R>) {
  const state = useOfficeRun(bytes, format, run);
  if (state.status === 'working') return <PreviewLoading />;
  if (state.status === 'failed') {
    return <GenericPreview filename={filename} contentType={contentType} reason={state.reason} />;
  }
  return <>{children(state.result)}</>;
}

/**
 * The part that Word and Excel viewers share: one GET, the size cap, then the worker that reads the
 * file. Whatever fails is the "Preview not available" card with its reason.
 */
export function OfficeLoader<R>(props: LoaderProps<R>) {
  const { url, filename, contentType, onGone } = props;
  const body = useLoadBody(url, 'bytes', onGone);
  const card = (reason: string) => (
    <GenericPreview filename={filename} contentType={contentType} reason={reason} />
  );
  if (body.status === 'loading') return <PreviewLoading />;
  if (body.status === 'failed') return card(body.reason);
  if (body.data.length > MAX_OFFICE_BYTES) return card(TOO_BIG);
  return <Run {...props} bytes={body.data} />;
}
