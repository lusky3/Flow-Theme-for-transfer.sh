import { Download, Copy, Check, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Header } from '../components/Header';
import { Footer } from '../components/Footer';
import { SniffedPreview } from '../components/previews/SniffedPreview';
import { PreviewViewer } from '../components/previews/PreviewViewer';
import {
  isMultiRequest,
  overCap,
  overLimitedCap,
  previewCap,
} from '../components/previews/registry';
import { GenericPreview } from '../components/previews/GenericPreview';
import { getConfig, type DownloadConfig } from '../types/config';
import { useTheme } from '../hooks/useTheme';
import { useDownloadLimits } from '../hooks/useDownloadLimits';
import { PreviewLoading } from '../components/previews/PreviewContainer';
import { copyText } from '../lib/clipboard';
import { DecryptPanel, type Decrypted } from '../components/DecryptPanel';
import { formatBytes } from '../lib/format';
import { hasEncryptedHint } from '../lib/password';
import {
  resolvePreviewKind,
  getExtension,
  type PreviewKind,
  resolveDownloadUrl,
  shouldSniffText,
  MAX_TEXT_PREVIEW_BYTES,
  toDirectDownloadUrl,
} from '../lib/preview';

/** Time for the server to count a download before the limits are read again. */
const REFRESH_DELAY_MS = 1500;

type Encrypted = 'unknown' | 'yes' | 'no';

const RASTER_IMAGES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif']);

/** Raster extensions, for a decrypted image whose stored type says nothing. Never SVG. */
const RASTER_BY_EXTENSION = new Map([
  ['png', 'image/png'],
  ['jpg', 'image/jpeg'],
  ['jpeg', 'image/jpeg'],
  ['gif', 'image/gif'],
  ['webp', 'image/webp'],
  ['avif', 'image/avif'],
]);

const UNSTORED_TYPES = new Set(['', 'application/octet-stream']);

interface DecryptedViewProps {
  readonly decrypted: Decrypted;
  readonly filename: string;
}

/**
 * The decrypted bytes go through the same preview components as any file, via
 * a blob URL that only they read. Nothing is navigated to, and HTML and SVG are
 * only ever shown as source text or not at all.
 */
/** The raster image type for a file name, only when the stored type is empty or generic. */
function rasterByName(type: string, ext: string): string | undefined {
  return UNSTORED_TYPES.has(type) ? RASTER_BY_EXTENSION.get(ext) : undefined;
}

/** What may be shown for a decrypted file: never SVG, only raster images, and text only up to the cap. */
function decryptedPreviewKind(type: string, filename: string, size: number): PreviewKind {
  const ext = getExtension(filename);
  if (type.includes('svg') || ext === 'svg') return 'generic';
  const kind = resolvePreviewKind({ filename, contentType: type, contentLength: String(size) });
  if (kind === 'image')
    return RASTER_IMAGES.has(type) || rasterByName(type, ext) ? kind : 'generic';
  if (overCap(kind, size)) return 'generic';
  return kind;
}

function DecryptedView({ decrypted, filename }: DecryptedViewProps) {
  const stored = decrypted.contentType.split(';')[0].trim().toLowerCase();
  const shown = decryptedPreviewKind(stored, filename, decrypted.blob.size);
  // An image with no stored type is shown by its extension, with the matching type.
  const type =
    shown === 'image' && !RASTER_IMAGES.has(stored)
      ? (rasterByName(stored, getExtension(filename)) ?? stored)
      : stored;
  const blobType = shown === 'code' || shown === 'markdown' ? 'text/plain' : type;
  const url = useMemo(
    () =>
      shown === 'generic'
        ? ''
        : URL.createObjectURL(new Blob([decrypted.blob], { type: blobType })),
    [decrypted.blob, blobType, shown]
  );
  useEffect(
    () => () => {
      if (url) URL.revokeObjectURL(url);
    },
    [url]
  );

  return (
    <PreviewViewer
      kind={shown}
      url={url}
      filename={filename}
      contentType={type}
      size={decrypted.blob.size}
    />
  );
}

interface PreviewPlan {
  readonly kind: PreviewKind;
  readonly size: number;
  readonly tooLarge: boolean;
  readonly sniff: boolean;
  /** True when showing the preview makes a GET of the file, which the server counts. */
  readonly fetchesFile: boolean;
}

/** What the preview of this file needs. Shared by renderPreview and the loaded-content check. */
function planPreview(config: DownloadConfig): PreviewPlan {
  const kind = resolvePreviewKind(config);
  const size = Number.parseInt(config.contentLength, 10);
  const tooLarge = overCap(kind, size);
  const sniff = shouldSniffText(config) && size <= MAX_TEXT_PREVIEW_BYTES;
  return { kind, size, tooLarge, sniff, fetchesFile: kind !== 'generic' || sniff };
}

function plural(n: string, one: string, many: string): string {
  return `${n} ${n === '1' ? one : many}`;
}

interface LimitsNoticeProps {
  readonly status: string;
  readonly remainingDownloads: string | null;
  readonly remainingDays: string | null;
}

function DownloadsLeft({ value }: { readonly value: string }) {
  const none = value === '0';
  return (
    <li className={none ? 'font-medium text-red-600 dark:text-red-400' : undefined}>
      {none ? 'No downloads left' : `${plural(value, 'download', 'downloads')} left`}
    </li>
  );
}

function DaysLeft({ value }: { readonly value: string }) {
  return (
    <li>
      {value === '0' ? 'Expires within a day' : `Expires in ${plural(value, 'day', 'days')}`}
      <span className="sr-only">, the server may remove it sooner</span>
    </li>
  );
}

/** What the server says is left. The server may also purge files early, so expiry is never a promise. */
function LimitsNotice({ status, remainingDownloads, remainingDays }: LimitsNoticeProps) {
  let content: React.ReactNode = null;
  if (status === 'gone') {
    content = (
      <p className="font-medium text-red-600 dark:text-red-400">
        This file is no longer available. It has used its last download, expired or been deleted.
      </p>
    );
  } else if (remainingDownloads !== null || remainingDays !== null) {
    content = (
      <ul className="list-none flex flex-wrap gap-x-4 gap-y-1">
        {remainingDownloads !== null && <DownloadsLeft value={remainingDownloads} />}
        {remainingDays !== null && <DaysLeft value={remainingDays} />}
      </ul>
    );
  }
  return (
    <div
      aria-live="polite"
      aria-label="Time and downloads left"
      className="mt-2 text-sm text-gray-600 dark:text-gray-300"
      data-testid="limits-notice"
    >
      {content}
    </div>
  );
}

export function DownloadPage() {
  useTheme();
  const config = getConfig<DownloadConfig>();
  const downloadUrl = resolveDownloadUrl(config);
  const absoluteUrl = new URL(downloadUrl, globalThis.location.href).href;
  const limits = useDownloadLimits(downloadUrl);
  const [previewApproved, setPreviewApproved] = useState(false);
  const { refresh } = limits;
  const [encrypted, setEncrypted] = useState<Encrypted>(() =>
    hasEncryptedHint(globalThis.location.hash) ? 'yes' : 'unknown'
  );
  const [fromHint] = useState(() => hasEncryptedHint(globalThis.location.hash));
  const [decrypted, setDecrypted] = useState<Decrypted | null>(null);
  const [passwordFailed, setPasswordFailed] = useState(false);
  // Set once a preview that fetches the file is on screen, so it can stay there if the
  // file then uses its last download.
  const [contentLoaded, setContentLoaded] = useState(false);
  const markEncrypted = () => {
    setEncrypted('yes');
  };

  // An approved preview is a GET, which the server counts: read the limits again.
  useEffect(() => {
    if (!previewApproved) return;
    const timer = setTimeout(refresh, REFRESH_DELAY_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [previewApproved, refresh]);

  const clickTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(
    () => () => {
      clearTimeout(clickTimer.current);
    },
    []
  );
  const handleDownloadClick = () => {
    clearTimeout(clickTimer.current);
    clickTimer.current = setTimeout(refresh, REFRESH_DELAY_MS);
  };
  const [copied, setCopied] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [deletionToken, setDeletionToken] = useState('');
  const [deleteStatus, setDeleteStatus] = useState<'idle' | 'loading' | 'success' | 'error'>(
    'idle'
  );

  const handleCopy = async () => {
    if (!(await copyText(absoluteUrl))) return;
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleDelete = async () => {
    if (!deletionToken) return;

    setDeleteStatus('loading');
    try {
      const response = await fetch(`${downloadUrl}/${deletionToken}`, {
        method: 'DELETE',
      });

      if (response.ok) {
        setDeleteStatus('success');
        // The file is gone now: read the limits again so the notice says so.
        refresh();
      } else {
        setDeleteStatus('error');
      }
    } catch {
      setDeleteStatus('error');
    }
  };

  const renderLimitedNotice = (kind: PreviewKind) => {
    const player = isMultiRequest(kind);
    const reason =
      limits.status === 'limited'
        ? 'This file has a download limit.'
        : 'Could not check whether this file has a download limit.';
    return (
      <output className="block bg-gray-100 dark:bg-gray-900 rounded-lg p-8 text-center text-gray-600 dark:text-gray-400">
        <span className="block mb-4">
          {reason}{' '}
          {player
            ? 'A player can request the file several times, so there is no preview. Use the Download button to get it.'
            : 'Loading a preview uses one download.'}
        </span>
        {!player && (
          <button
            type="button"
            onClick={() => {
              setPreviewApproved(true);
            }}
            className="btn btn-secondary"
          >
            Preview anyway (uses one download)
          </button>
        )}
      </output>
    );
  };

  const gone = limits.status === 'gone';
  const plan = planPreview(config);

  const renderPreview = () => {
    const { kind, size, tooLarge, sniff, fetchesFile } = plan;

    // A file with a password is not fetched until it is decrypted. The size of the
    // encrypted file says nothing about the decrypted one, which is checked in DecryptedView.
    if (encrypted === 'yes') {
      return decrypted ? <DecryptedView decrypted={decrypted} filename={config.filename} /> : null;
    }

    if (tooLarge) {
      let sizeLabel = formatBytes(size);
      // tooLarge means the viewer has a cap.
      const cap = previewCap(kind) as number;
      let limitLabel = formatBytes(cap);
      if (sizeLabel === limitLabel) {
        // Rounding hid the difference ("1 MB, limit 1 MB"): show exact bytes.
        sizeLabel = `${size.toLocaleString('en-US')} bytes`;
        limitLabel = `${cap.toLocaleString('en-US')} bytes`;
      }
      return (
        <output className="bg-gray-100 dark:bg-gray-900 rounded-lg p-8 text-center text-gray-600 dark:text-gray-400">
          This file is too large to preview ({sizeLabel}, limit {limitLabel}). Use the Download
          button to get it.
        </output>
      );
    }

    // A file that was gone on arrival shows the notice only. Content already loaded stays,
    // the same element in the same place, so it is neither fetched again nor remounted.
    if (gone && !contentLoaded) return null;

    // Every preview below makes at least one GET, which counts as a download.
    if (!gone) {
      if (fetchesFile && limits.status === 'checking') return <PreviewLoading />;
      if (fetchesFile && limits.status !== 'unlimited' && overLimitedCap(kind, size)) {
        return (
          <GenericPreview
            filename={config.filename}
            contentType={config.contentType}
            reason="this file has a download limit and is too large to preview (over 25 MB)."
          />
        );
      }
      if (fetchesFile && limits.status !== 'unlimited' && !previewApproved) {
        return renderLimitedNotice(kind);
      }
    }

    if (kind === 'generic' && sniff) {
      return (
        <SniffedPreview
          url={downloadUrl}
          filename={config.filename}
          contentType={config.contentType}
          onPgp={markEncrypted}
          onGone={refresh}
        />
      );
    }
    return (
      <PreviewViewer
        kind={kind}
        url={downloadUrl}
        filename={config.filename}
        contentType={config.contentType}
        size={size}
        limited={limits.status !== 'unlimited'}
        onPgp={markEncrypted}
        onGone={refresh}
      />
    );
  };

  // True while a preview that fetches the file is mounted (see renderPreview).
  const fetchesNow =
    encrypted !== 'yes' &&
    !plan.tooLarge &&
    plan.fetchesFile &&
    (limits.status === 'unlimited' || previewApproved) &&
    !gone;
  // Remembered by adjusting state during render, so the next render can keep the content.
  if (fetchesNow && !contentLoaded) setContentLoaded(true);

  const renderDeleteModalContent = () => {
    if (deleteStatus === 'success') {
      return (
        <div className="text-center py-4">
          <Check className="w-12 h-12 mx-auto mb-2 text-green-500" />
          <p>File deleted successfully</p>
        </div>
      );
    }

    return (
      <>
        <p className="text-gray-600 dark:text-gray-400 mb-4">
          Enter the deletion token to permanently delete this file.
        </p>

        <input
          type="text"
          value={deletionToken}
          onChange={(e) => setDeletionToken(e.target.value)}
          placeholder="Deletion token"
          className="w-full px-3 py-2 border border-gray-300 dark:border-gray-700 rounded-lg bg-white dark:bg-gray-800 mb-4"
        />

        {deleteStatus === 'error' && (
          <p className="text-red-500 text-sm mb-4">
            Failed to delete file. Please check your deletion token.
          </p>
        )}

        <div className="flex gap-3 justify-end">
          <button onClick={() => setShowDeleteModal(false)} className="btn btn-ghost">
            Cancel
          </button>
          <button
            onClick={handleDelete}
            disabled={!deletionToken || deleteStatus === 'loading'}
            className="btn bg-red-600 text-white hover:bg-red-700"
          >
            {deleteStatus === 'loading' ? 'Deleting...' : 'Delete'}
          </button>
        </div>
      </>
    );
  };

  return (
    <div className="min-h-screen flex flex-col">
      <Header showUploadLink />

      <main id="main-content" className="flex-1 py-8">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
          {/* File Info */}
          <div className="mb-6">
            <h1 className="text-2xl font-bold mb-2 break-all">{config.filename}</h1>
            <div className="flex flex-wrap items-center gap-4 text-sm text-gray-500 dark:text-gray-400">
              <span>{config.contentType}</span>
              <span>{formatBytes(Number.parseInt(config.contentLength, 10) || 0)}</span>
            </div>
            <LimitsNotice
              status={limits.status}
              remainingDownloads={limits.remainingDownloads}
              remainingDays={limits.remainingDays}
            />
          </div>

          {/* Preview */}
          <div className="mb-6">{renderPreview()}</div>

          {encrypted === 'yes' && (!gone || passwordFailed) && !decrypted && (
            <div className="mb-6">
              <DecryptPanel
                url={downloadUrl}
                absoluteUrl={absoluteUrl}
                filename={config.filename}
                size={Number.parseInt(config.contentLength, 10) || 0}
                limited={limits.status !== 'unlimited'}
                fromHint={fromHint}
                onDecrypted={setDecrypted}
                gone={gone}
                onAttempt={(failed) => {
                  if (failed) setPasswordFailed(true);
                  setTimeout(refresh, REFRESH_DELAY_MS);
                }}
                onNotEncrypted={() => {
                  setEncrypted('no');
                }}
              />
            </div>
          )}
          {encrypted === 'unknown' && config.contentType.toLowerCase().startsWith('text/plain') && (
            <p className="mb-6 text-sm text-gray-600 dark:text-gray-400">
              Does this file need a password?{' '}
              <button type="button" onClick={markEncrypted} className="underline">
                This file has a password
              </button>
            </p>
          )}

          {/* Actions */}
          <div className="flex flex-wrap gap-3">
            <a
              href={toDirectDownloadUrl(downloadUrl)}
              download={config.filename}
              onClick={handleDownloadClick}
              className="btn btn-primary"
            >
              <Download className="w-4 h-4" />
              {encrypted === 'yes' ? 'Download encrypted file' : 'Download'}
            </a>

            <button onClick={handleCopy} className="btn btn-secondary">
              {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
              {copied ? 'Copied!' : 'Copy Link'}
            </button>

            <button
              onClick={() => setShowDeleteModal(true)}
              className="btn btn-ghost text-red-600 dark:text-red-400"
            >
              <Trash2 className="w-4 h-4" />
              Delete
            </button>
          </div>
        </div>
      </main>

      {/* Delete Modal */}
      {showDeleteModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50">
          <div className="bg-white dark:bg-gray-900 rounded-xl p-6 max-w-md w-full shadow-xl">
            <h2 className="text-xl font-semibold mb-4">Delete File</h2>
            {renderDeleteModalContent()}
          </div>
        </div>
      )}

      <Footer />
    </div>
  );
}
