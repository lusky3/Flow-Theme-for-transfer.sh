import type { ComponentType } from 'react';
import { useLoadBody } from '../../hooks/useLoadBody';
import { useOfficeRun, type OfficeResult, type OfficeRunner } from '../../hooks/useOfficeRun';
import { MAX_OFFICE_BYTES } from '../../lib/preview';
import type { OfficeFormat } from '../../lib/office/office';
import { GenericPreview } from './GenericPreview';
import { PreviewLoading } from './PreviewContainer';
import type { ViewerProps } from './registry';

const TOO_BIG = `this file is larger than ${MAX_OFFICE_BYTES / (1024 * 1024)} MB.`;

/** What a viewer of the read file is given. */
export interface OfficeViewProps<R> {
  readonly result: R;
  readonly filename: string;
}

interface LoaderProps<F extends OfficeRunner> extends ViewerProps {
  readonly format: OfficeFormat;
  /** Reads the bytes in a worker. */
  readonly run: F;
  /** Shows what was read. */
  readonly view: ComponentType<OfficeViewProps<OfficeResult<F>>>;
}

interface RunProps<F extends OfficeRunner> extends LoaderProps<F> {
  readonly bytes: Uint8Array;
}

function Run<F extends OfficeRunner>({
  bytes,
  format,
  run,
  view: View,
  filename,
  contentType,
}: RunProps<F>) {
  const state = useOfficeRun(bytes, format, run);
  if (state.status === 'working') return <PreviewLoading />;
  if (state.status === 'failed') {
    return <GenericPreview filename={filename} contentType={contentType} reason={state.reason} />;
  }
  return <View result={state.result} filename={filename} />;
}

/**
 * The part that Word and Excel viewers share: one GET, the size cap, then the worker that reads the
 * file. Whatever fails is the "Preview not available" card with its reason.
 */
export function OfficeLoader<F extends OfficeRunner>(props: LoaderProps<F>) {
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
