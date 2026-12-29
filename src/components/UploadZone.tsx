import { useState, useCallback, useRef } from 'react';
import { Upload, X, CheckCircle, AlertCircle, FileIcon, Loader2, Copy, Check } from 'lucide-react';
import { getConfig, sitePath } from '../types/config';
import { copyText } from '../lib/clipboard';
import { createId } from '../lib/id';
import { PasswordField } from './PasswordField';
import { toHeaderValue, validatePassword, withEncryptedHint } from '../lib/password';
import {
  describeLimits,
  hasErrors,
  toLimits,
  validateLimits,
  MAX_DAYS,
  MAX_DOWNLOADS,
  type UploadLimits,
} from '../lib/uploadOptions';

interface UploadedFile {
  id: string;
  name: string;
  size: number;
  progress: number;
  status: 'uploading' | 'complete' | 'error';
  url?: string;
  deletionToken?: string;
  error?: string;
  limits: UploadLimits;
  encrypted: boolean;
}

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 Bytes';
  const k = 1024;
  const sizes = ['Bytes', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return Number.parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
}

interface CopyButtonProps {
  readonly text: string;
  readonly label?: string;
  readonly className?: string;
}

function CopyButton({ text, label, className = '' }: CopyButtonProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!(await copyText(text))) return;
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <button
      onClick={handleCopy}
      aria-label={copied ? 'Copied!' : `Copy ${label || 'to clipboard'}`}
      className={`inline-flex items-center gap-1 hover:text-primary-600 dark:hover:text-primary-400 transition-colors ${className}`}
    >
      {copied ? (
        <Check className="w-3 h-3 text-green-500" aria-hidden="true" />
      ) : (
        <Copy className="w-3 h-3" aria-hidden="true" />
      )}
    </button>
  );
}

/** Percent-encode a file name for use as one URL path segment. */
export function encodeFileName(name: string): string {
  return encodeURIComponent(name).replaceAll(
    /[!'()*]/g,
    (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase()
  );
}

interface UploadResult {
  url: string;
  deletionToken?: string;
}

function createFileUploader(
  file: File,
  limits: UploadLimits,
  password: string | undefined,
  onProgress: (progress: number) => void
): Promise<UploadResult> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();

    xhr.upload.addEventListener('progress', (e) => {
      if (e.lengthComputable) {
        onProgress(Math.round((e.loaded / e.total) * 100));
      }
    });

    xhr.onload = () => {
      if (xhr.status === 200) {
        const url = xhr.responseText.trim();
        const deletionToken = xhr.getResponseHeader('X-Url-Delete')?.split('/').pop();
        resolve({ url, deletionToken });
      } else {
        reject(new Error(`Upload failed (${xhr.status})`));
      }
    };

    xhr.onerror = () => reject(new Error('Upload failed'));

    xhr.open('PUT', './' + encodeFileName(file.name), true);
    if (password !== undefined) {
      xhr.setRequestHeader('X-Encrypt-Password', toHeaderValue(password));
    }
    if (limits.maxDays !== undefined) xhr.setRequestHeader('Max-Days', String(limits.maxDays));
    if (limits.maxDownloads !== undefined) {
      xhr.setRequestHeader('Max-Downloads', String(limits.maxDownloads));
    }
    xhr.send(file);
  });
}

interface FileItemProps {
  readonly file: UploadedFile;
  readonly onRemove: (id: string) => void;
}

/** The link to hand out: files with a password carry a hint so the download page asks for it first. */
function shareUrl(file: UploadedFile & { url?: string }): string {
  const url = file.url ?? '';
  return file.encrypted ? withEncryptedHint(url) : url;
}

function FileItem({ file, onRemove }: FileItemProps) {
  return (
    <li className="flex items-center gap-3 p-3 bg-gray-50 dark:bg-gray-900 rounded-lg">
      <FileIcon className="w-5 h-5 text-gray-400 shrink-0" aria-hidden="true" />

      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          {file.status === 'complete' && file.url ? (
            <>
              <a
                href={shareUrl(file)}
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium truncate text-primary-600 dark:text-primary-400 hover:underline"
              >
                {file.name}
              </a>
              <CopyButton text={shareUrl(file)} label="link" className="text-gray-400" />
            </>
          ) : (
            <span className="font-medium truncate">{file.name}</span>
          )}
          <span className="text-xs text-gray-500 shrink-0">{formatBytes(file.size)}</span>
        </div>

        {file.status === 'uploading' && (
          <progress
            className="mt-1 h-1.5 w-full rounded-full overflow-hidden [&::-webkit-progress-bar]:bg-gray-200 dark:[&::-webkit-progress-bar]:bg-gray-700 [&::-webkit-progress-value]:bg-primary-500 [&::-moz-progress-bar]:bg-primary-500"
            value={file.progress}
            max={100}
            aria-label={`Upload progress: ${file.progress}%`}
          />
        )}

        {file.status !== 'error' && (
          <p className="text-xs text-gray-500 mt-1">
            {describeLimits(file.limits)}
            {file.encrypted && ' · Password protected (share the password separately)'}
          </p>
        )}

        {file.status === 'complete' && file.deletionToken && (
          <p className="text-xs text-gray-500 mt-1 flex items-center gap-1">
            Deletion token:{' '}
            <code className="bg-gray-200 dark:bg-gray-800 px-1 rounded">{file.deletionToken}</code>
            <CopyButton text={file.deletionToken} label="deletion token" />
          </p>
        )}

        {file.status === 'error' && <p className="text-xs text-red-500 mt-1">{file.error}</p>}
      </div>

      <div className="shrink-0">
        {file.status === 'uploading' && (
          <Loader2 className="w-5 h-5 text-primary-500 animate-spin" aria-hidden="true" />
        )}
        {file.status === 'complete' && (
          <CheckCircle className="w-5 h-5 text-green-500" aria-hidden="true" />
        )}
        {file.status === 'error' && (
          <AlertCircle className="w-5 h-5 text-red-500" aria-hidden="true" />
        )}
      </div>

      <button
        onClick={() => onRemove(file.id)}
        aria-label="Remove file"
        className="p-1 text-gray-400 hover:text-gray-600 dark:hover:text-gray-300"
      >
        <X className="w-4 h-4" />
      </button>
    </li>
  );
}

interface FileListProps {
  readonly files: UploadedFile[];
  readonly onRemove: (id: string) => void;
  readonly downloadAllBase: string | null;
  readonly archiveHasEncrypted: boolean;
}

function FileList({ files, onRemove, downloadAllBase, archiveHasEncrypted }: FileListProps) {
  return (
    <ul className="space-y-2 list-none" aria-label="Uploaded files">
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {files.some((f) => f.status === 'uploading') &&
          `Uploading ${files.filter((f) => f.status === 'uploading').length} file(s)`}
        {files.some((f) => f.status === 'complete') &&
          `${files.filter((f) => f.status === 'complete').length} file(s) uploaded successfully`}
        {files.some((f) => f.status === 'error') &&
          `${files.filter((f) => f.status === 'error').length} file(s) failed to upload`}
      </div>
      {files.map((file) => (
        <FileItem key={file.id} file={file} onRemove={onRemove} />
      ))}

      {downloadAllBase && (
        <li className="flex flex-wrap gap-2 pt-2 list-none">
          <a href={`${downloadAllBase}.zip`} className="btn btn-secondary text-sm">
            Download all as ZIP
          </a>
          <a href={`${downloadAllBase}.tar.gz`} className="btn btn-secondary text-sm">
            Download all as TAR.GZ
          </a>
          {archiveHasEncrypted && (
            <p className="basis-full text-xs text-gray-500 dark:text-gray-400">
              The archive holds password-protected files as encrypted PGP text, not as the original
              files. Open them on their own download pages, or decrypt them with gpg.
            </p>
          )}
        </li>
      )}
    </ul>
  );
}

interface UploadOptionsProps {
  readonly open: boolean;
  readonly onToggle: (_open: boolean) => void;
  readonly days: string;
  readonly downloads: string;
  readonly onDays: (_v: string) => void;
  readonly onDownloads: (_v: string) => void;
  readonly errors: { days?: string; downloads?: string };
  readonly password: string;
  readonly onPassword: (_v: string) => void;
  readonly passwordError?: string;
  readonly rejected: boolean;
}

const INPUT_CLASS =
  'w-full px-3 py-2 border rounded-lg bg-white dark:bg-gray-800 border-gray-300 dark:border-gray-700 aria-[invalid=true]:border-red-500';

interface NumberFieldProps {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly onChange: (_v: string) => void;
  readonly error?: string;
  readonly max: number;
}

function NumberField({ id, label, value, onChange, error, max }: NumberFieldProps) {
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium mb-1">
        {label}
      </label>
      <input
        id={id}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
        }}
        placeholder="No limit"
        maxLength={String(max).length + 2}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        className={INPUT_CLASS}
      />
      {error && (
        <p id={`${id}-error`} className="text-xs text-red-600 dark:text-red-400 mt-1">
          {error}
        </p>
      )}
    </div>
  );
}

function PasswordOption(props: {
  readonly password: string;
  readonly onPassword: (_v: string) => void;
  readonly error?: string;
}) {
  const insecure = globalThis.location.protocol !== 'https:';
  return (
    <div className="pb-4">
      <PasswordField
        id="opt-password"
        label="Password (optional)"
        value={props.password}
        onChange={props.onPassword}
        error={props.error}
        autoComplete="new-password"
        describedBy="opt-password-help"
      />
      <div
        id="opt-password-help"
        className="text-xs text-gray-500 dark:text-gray-400 mt-1 space-y-1"
      >
        <p>
          The server encrypts the file with this password, so the server sees both the password and
          the file while it is uploaded. Anyone who opens the link needs the password. Share it
          separately, not in the link.
        </p>
        {insecure && (
          <p className="text-red-600 dark:text-red-400 font-medium">
            This page is not using HTTPS: the password and the file are sent unencrypted and can be
            read on the way.
          </p>
        )}
      </div>
    </div>
  );
}

function UploadOptions(props: UploadOptionsProps) {
  const { open, onToggle, errors, rejected } = props;
  return (
    <details
      open={open}
      onToggle={(e) => {
        onToggle((e.currentTarget as HTMLDetailsElement).open);
      }}
      className="rounded-lg border border-gray-200 dark:border-gray-800 px-4 py-2"
    >
      <summary className="cursor-pointer text-sm font-medium py-1">Options</summary>
      <div className="grid gap-4 sm:grid-cols-2 pt-3 pb-2">
        <NumberField
          id="opt-days"
          label="Expires after (days)"
          value={props.days}
          onChange={props.onDays}
          error={errors.days}
          max={MAX_DAYS}
        />
        <NumberField
          id="opt-downloads"
          label="Maximum downloads"
          value={props.downloads}
          onChange={props.onDownloads}
          error={errors.downloads}
          max={MAX_DOWNLOADS}
        />
      </div>
      <PasswordOption
        password={props.password}
        onPassword={props.onPassword}
        error={props.passwordError}
      />
      <p className="text-xs text-gray-500 dark:text-gray-400 pb-2">
        Leave a field empty for no limit. Options apply to files you add after setting them. The
        server may also delete files earlier than you ask, so do not rely on a file being kept for
        the full time.
      </p>
      {rejected && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400 pb-2">
          Nothing was uploaded. Fix the options above and add the files again.
        </p>
      )}
    </details>
  );
}

/** `<id>/<file>` of an upload URL, without the origin or the path prefix the server adds. */
function archiveEntry(url: string, webAddress: string): string {
  const prefix = sitePath(webAddress);
  const { pathname } = new URL(url);
  return pathname.startsWith(prefix) ? pathname.slice(prefix.length) : pathname.replace(/^\//, '');
}

export function UploadZone() {
  const [isDragging, setIsDragging] = useState(false);
  const [files, setFiles] = useState<UploadedFile[]>([]);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [days, setDays] = useState('');
  const [downloads, setDownloads] = useState('');
  const [password, setPassword] = useState('');
  const [rejected, setRejected] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const config = getConfig();

  const updateFile = useCallback((id: string, updates: Partial<UploadedFile>) => {
    setFiles((prev) => prev.map((f) => (f.id === id ? { ...f, ...updates } : f)));
  }, []);

  const uploadFile = useCallback(
    async (file: File, limits: UploadLimits, secret: string | undefined) => {
      const id = createId();
      const uploadedFile: UploadedFile = {
        id,
        name: file.name,
        size: file.size,
        progress: 0,
        status: 'uploading',
        limits,
        encrypted: secret !== undefined,
      };

      setFiles((prev) => [...prev, uploadedFile]);

      try {
        const result = await createFileUploader(file, limits, secret, (progress) => {
          updateFile(id, { progress });
        });
        updateFile(id, {
          status: 'complete',
          url: result.url,
          deletionToken: result.deletionToken,
          progress: 100,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Upload failed';
        updateFile(id, { status: 'error', error: message });
      }
    },
    [updateFile]
  );

  const errors = validateLimits({ days, downloads });
  const passwordError = password === '' ? undefined : validatePassword(password);
  const invalid = hasErrors(errors) || passwordError !== undefined;

  const handleFiles = useCallback(
    (fileList: FileList | null) => {
      if (!fileList) return;
      if (invalid) {
        // Nothing is sent with options the server would ignore.
        setOptionsOpen(true);
        setRejected(true);
        return;
      }
      setRejected(false);
      const limits = toLimits({ days, downloads });
      const secret = password === '' ? undefined : password;
      Array.from(fileList).forEach((f) => void uploadFile(f, limits, secret));
    },
    [uploadFile, invalid, days, downloads, password]
  );

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setIsDragging(false);
      handleFiles(e.dataTransfer.files);
    },
    [handleFiles]
  );

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  }, []);

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
  }, []);

  const removeFile = useCallback((id: string) => {
    setFiles((prev) => prev.filter((f) => f.id !== id));
  }, []);

  const completedFiles = files.filter(
    (f): f is UploadedFile & { url: string } => f.status === 'complete' && f.url !== undefined
  );
  const downloadAllBase =
    completedFiles.length > 1
      ? `${sitePath(config.webAddress)}(${completedFiles.map((f) => archiveEntry(f.url, config.webAddress)).join(',')})`
      : null;

  return (
    <div className="space-y-4">
      <UploadOptions
        open={optionsOpen}
        onToggle={setOptionsOpen}
        days={days}
        downloads={downloads}
        onDays={setDays}
        onDownloads={setDownloads}
        errors={errors}
        password={password}
        onPassword={setPassword}
        passwordError={passwordError}
        rejected={rejected && invalid}
      />

      <button
        type="button"
        onDrop={handleDrop}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onClick={() => fileInputRef.current?.click()}
        aria-label="Upload files by dropping them here or clicking to browse"
        className={`
          relative w-full border-2 border-dashed rounded-xl p-8 text-center cursor-pointer transition-all
          ${
            isDragging
              ? 'border-primary-500 bg-primary-50 dark:bg-primary-950/20'
              : 'border-gray-300 dark:border-gray-700 hover:border-primary-400 dark:hover:border-primary-600'
          }
        `}
      >
        <input
          ref={fileInputRef}
          type="file"
          multiple
          onChange={(e) => handleFiles(e.target.files)}
          className="hidden"
          aria-label="File input"
        />

        <Upload
          className={`w-12 h-12 mx-auto mb-4 ${isDragging ? 'text-primary-500' : 'text-gray-400'}`}
          aria-hidden="true"
        />

        <p className="text-lg font-medium mb-1">
          {isDragging ? 'Drop files here' : 'Drag & drop files here'}
        </p>
        <p className="text-sm text-gray-500 dark:text-gray-400">
          or <span className="text-primary-600 dark:text-primary-400">browse</span> to upload
        </p>
      </button>

      {files.length > 0 && (
        <FileList
          files={files}
          onRemove={removeFile}
          downloadAllBase={downloadAllBase}
          archiveHasEncrypted={completedFiles.some((f) => f.encrypted)}
        />
      )}
    </div>
  );
}
