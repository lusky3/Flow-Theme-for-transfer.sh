import { useCallback, useState } from 'react';
import { useArchiveListing } from '../../hooks/useArchiveListing';
import { useLoadBody } from '../../hooks/useLoadBody';
import { memorySource, rangeSource } from '../../lib/archive/rangeSource';
import { streamOfBytes } from '../../lib/archive/reader';
import { listStream } from '../../lib/archive/stream';
import {
  ArchiveFormatError,
  DEFAULT_LIMITS,
  HttpStatusError,
  type ArchiveListing,
} from '../../lib/archive/types';
import { listZip } from '../../lib/archive/zip';
import { MAX_LIMITED_ARCHIVE_BYTES, archiveFamily } from '../../lib/preview';
import { ArchiveList } from './ArchiveList';
import { GenericPreview } from './GenericPreview';
import { PreviewLoading } from './PreviewContainer';
import type { ViewerProps } from './registry';

type Family = 'zip' | 'tar';

interface CommonProps {
  readonly filename: string;
  readonly contentType: string;
  readonly onGone?: () => void;
}

interface ListedProps extends CommonProps {
  readonly list: (signal: AbortSignal) => Promise<ArchiveListing>;
}

/** Runs the listing and shows how it went: loading, the list, or the card with the reason. */
function Listed({ list, filename, contentType, onGone }: ListedProps) {
  const state = useArchiveListing(list, DEFAULT_LIMITS.timeoutMs, onGone);
  if (state.status === 'loading') return <PreviewLoading />;
  if (state.status === 'failed') {
    return <GenericPreview filename={filename} contentType={contentType} reason={state.reason} />;
  }
  return <ArchiveList listing={state.listing} filename={filename} />;
}

/** The file from the server as a stream, started once; the body is cancelled when the list is done. */
async function fetchStream(url: string, signal: AbortSignal): Promise<ReadableStream<Uint8Array>> {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new HttpStatusError(res.status);
  if (!res.body) throw new ArchiveFormatError('the server sent no data.');
  return res.body;
}

interface SourceProps extends CommonProps {
  readonly url: string;
  readonly family: Family;
  readonly size: number;
}

/** A file with no download limit: a ZIP is read from its end in a few range requests, a TAR as a stream. */
function Streamed({ url, family, size, filename, ...rest }: SourceProps) {
  const list = useCallback(
    async (signal: AbortSignal) =>
      family === 'zip'
        ? listZip(rangeSource(url, size, signal), DEFAULT_LIMITS)
        : listStream(await fetchStream(url, signal), filename, DEFAULT_LIMITS, signal),
    [url, family, size, filename]
  );
  return <Listed list={list} filename={filename} {...rest} />;
}

/** A file with a download limit, or one already in memory (decrypted): one full load, then the same readers. */
function Whole({ url, family, filename, contentType, onGone }: Omit<SourceProps, 'size'>) {
  const body = useLoadBody(url, 'bytes', onGone);
  if (body.status === 'loading') return <PreviewLoading />;
  if (body.status === 'failed') {
    return <GenericPreview filename={filename} contentType={contentType} reason={body.reason} />;
  }
  return (
    <WholeListed
      bytes={body.data}
      family={family}
      filename={filename}
      contentType={contentType}
      onGone={onGone}
    />
  );
}

function WholeListed({
  bytes,
  family,
  ...rest
}: CommonProps & { readonly bytes: Uint8Array; readonly family: Family }) {
  const list = useCallback(
    (signal: AbortSignal) =>
      family === 'zip'
        ? listZip(memorySource(bytes), DEFAULT_LIMITS)
        : listStream(streamOfBytes(bytes), rest.filename, DEFAULT_LIMITS, signal),
    [bytes, family, rest.filename]
  );
  return <Listed list={list} {...rest} />;
}

/**
 * The names, sizes and dates of what is inside a ZIP, TAR or gzip file. Nothing is unpacked. A file
 * with no download limit is read in a few small parts; one with a limit (or one that is already in
 * the page as a `blob:` address) is read with one GET, and only when it is small.
 */
export function ArchivePreview({
  url,
  filename,
  contentType,
  size,
  limited = false,
  onGone,
}: ViewerProps) {
  // Whether to read in parts is decided once: a file that then uses its last download stays listed.
  const [whole] = useState(() => limited || url.startsWith('blob:'));
  const family = archiveFamily(filename);
  const known = size !== undefined && Number.isFinite(size) && size >= 0;
  const card = (reason: string) => (
    <GenericPreview filename={filename} contentType={contentType} reason={reason} />
  );
  if (!family) return card('this is not a kind of archive that can be listed.');
  if (whole && !url.startsWith('blob:') && !(known && size <= MAX_LIMITED_ARCHIVE_BYTES)) {
    return card('this file has a download limit and is too large to list (over 25 MB).');
  }
  if (whole) {
    return (
      <Whole
        url={url}
        family={family}
        filename={filename}
        contentType={contentType}
        onGone={onGone}
      />
    );
  }
  if (!known || size === 0) return card('the size of the file is not known.');
  return (
    <Streamed
      url={url}
      family={family}
      size={size}
      filename={filename}
      contentType={contentType}
      onGone={onGone}
    />
  );
}
