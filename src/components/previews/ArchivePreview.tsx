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
  type ListTask,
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
  readonly list: ListTask;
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

/** What is already in memory was downloaded by the page's own single GET: only decompression is limited. */
const IN_MEMORY_LIMITS = { ...DEFAULT_LIMITS, maxDownloadBytes: Number.MAX_SAFE_INTEGER };

function WholeListed({
  bytes,
  family,
  ...rest
}: CommonProps & { readonly bytes: Uint8Array; readonly family: Family }) {
  const list = useCallback(
    (signal: AbortSignal) =>
      family === 'zip'
        ? listZip(memorySource(bytes), IN_MEMORY_LIMITS)
        : listStream(streamOfBytes(bytes), rest.filename, IN_MEMORY_LIMITS, signal),
    [bytes, family, rest.filename]
  );
  return <Listed list={list} {...rest} />;
}

type Plan =
  | { readonly how: 'card'; readonly reason: string }
  | { readonly how: 'whole' }
  | { readonly how: 'parts'; readonly size: number };

const TOO_LARGE = 'this file has a download limit and is too large to list (over 25 MB).';

/** A size the server sent, and a file that is not empty. */
function isKnown(size: number | undefined): size is number {
  return size !== undefined && Number.isFinite(size) && size > 0;
}

/** A file with a download limit is read whole, so only a small one. */
function limitedPlan(size: number | undefined): Plan {
  return isKnown(size) && size <= MAX_LIMITED_ARCHIVE_BYTES
    ? { how: 'whole' }
    : { how: 'card', reason: TOO_LARGE };
}

/** How to read the file, from what is known of it: in parts, in one GET, or not at all. */
function plan(whole: boolean, url: string, family: Family | null, size: number | undefined): Plan {
  if (!family) return { how: 'card', reason: 'this is not a kind of archive that can be listed.' };
  if (url.startsWith('blob:')) return { how: 'whole' };
  if (whole) return limitedPlan(size);
  return isKnown(size)
    ? { how: 'parts', size }
    : { how: 'card', reason: 'the size of the file is not known.' };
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
  const [whole] = useState(() => limited);
  const family = archiveFamily(filename);
  const how = plan(whole, url, family, size);
  const common = { filename, contentType, onGone };
  if (how.how === 'card') {
    return <GenericPreview filename={filename} contentType={contentType} reason={how.reason} />;
  }
  if (how.how === 'whole') return <Whole url={url} family={family as Family} {...common} />;
  return <Streamed url={url} family={family as Family} size={how.size} {...common} />;
}
