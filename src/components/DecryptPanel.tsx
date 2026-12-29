import { useId, useState, type Dispatch } from 'react';
import { Lock, Unlock } from 'lucide-react';
import { PasswordField } from './PasswordField';
import { MAX_DECRYPT_BYTES, curlCommand, toHeaderValue, validatePassword } from '../lib/password';
import { saveBlob } from '../lib/saveBlob';
import { copyText } from '../lib/clipboard';

export interface Decrypted {
  blob: Blob;
  contentType: string;
}

interface DecryptPanelProps {
  readonly url: string;
  readonly absoluteUrl: string;
  readonly filename: string;
  readonly size: number;
  /** The file has a download limit (or the limit could not be checked). */
  readonly limited: boolean;
  /** `true` when the page learned about the password only from the URL hint, which anyone can add. */
  readonly fromHint: boolean;
  readonly onDecrypted: Dispatch<Decrypted>;
  /** Called after a request that the server may have counted as a download. */
  readonly onAttempt: (failed: boolean) => void;
  /** The file used its last download: keep the last error on screen, but do not offer another try. */
  readonly gone?: boolean;
  readonly onNotEncrypted: () => void;
}

function formatMB(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function describeFailure(res: Response): string {
  if (res.status === 404 || res.status === 410) {
    return 'This file is no longer available.';
  }
  if (res.status === 500) {
    return 'Wrong password, or the file could not be decrypted. Check the password and try again.';
  }
  return `The server answered ${res.status}. The file was not decrypted.`;
}

type Outcome = { decrypted: Decrypted } | { failure: string };

/** One GET with the password. A wrong password costs a download on a limited file. */
async function requestDecrypted(url: string, password: string, filename: string): Promise<Outcome> {
  try {
    const res = await fetch(url, { headers: { 'X-Decrypt-Password': toHeaderValue(password) } });
    if (!res.ok) return { failure: describeFailure(res) };
    const blob = await res.blob();
    const contentType = res.headers.get('Content-Type') ?? 'application/octet-stream';
    saveBlob(blob, filename);
    return { decrypted: { blob, contentType } };
  } catch {
    return { failure: 'The request failed. Check your connection and try again.' };
  }
}

function CurlHelp({ command, open }: { readonly command: string; readonly open: boolean }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    if (!(await copyText(command))) return;
    setCopied(true);
    setTimeout(() => {
      setCopied(false);
    }, 2000);
  };
  return (
    <details open={open} className="text-sm">
      <summary className="cursor-pointer font-medium">Use curl instead</summary>
      <p className="mt-2 text-gray-600 dark:text-gray-400">
        Set <code>PASSWORD</code> first, for example with <code>read -rs PASSWORD</code>, so it does
        not end up in your shell history.
      </p>
      <div className="mt-2 flex items-start gap-2">
        <code className="block flex-1 min-w-0 break-all bg-gray-200 dark:bg-gray-800 rounded p-2">
          {command}
        </code>
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => {
            void copy();
          }}
        >
          {copied ? 'Copied!' : 'Copy'}
        </button>
      </div>
    </details>
  );
}

interface DecryptFormProps {
  readonly url: string;
  readonly filename: string;
  readonly limited: boolean;
  readonly limitNoteId: string;
  readonly onDecrypted: Dispatch<Decrypted>;
  readonly onAttempt: (failed: boolean) => void;
  readonly gone?: boolean;
}

function DecryptForm(props: DecryptFormProps) {
  const { url, filename, limited, limitNoteId } = props;
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [failure, setFailure] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    const problem = validatePassword(password);
    setError(problem);
    setFailure(undefined);
    if (problem) return;
    setBusy(true);
    const outcome = await requestDecrypted(url, password, filename);
    if ('decrypted' in outcome) {
      setPassword('');
      props.onDecrypted(outcome.decrypted);
    } else {
      setFailure(outcome.failure);
    }
    setBusy(false);
    props.onAttempt(!('decrypted' in outcome));
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
      className="space-y-3"
    >
      <PasswordField
        id="decrypt-password"
        label="Password"
        value={password}
        onChange={setPassword}
        error={error}
        describedBy={limited ? limitNoteId : undefined}
      />
      {limited && (
        <p id={limitNoteId} className="text-sm text-amber-700 dark:text-amber-400">
          This file has a download limit. A wrong password still uses up one download.
        </p>
      )}
      {failure && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {failure}
        </p>
      )}
      <button type="submit" disabled={busy || props.gone} className="btn btn-primary">
        <Unlock className="w-4 h-4" aria-hidden="true" />
        {busy ? 'Decrypting...' : 'Decrypt and download'}
      </button>
    </form>
  );
}

export function DecryptPanel(props: DecryptPanelProps) {
  const { url, absoluteUrl, filename, size, limited, fromHint } = props;
  const noteId = useId();
  const tooBig = size > MAX_DECRYPT_BYTES;
  const curl = curlCommand(absoluteUrl, filename);

  return (
    <section
      aria-labelledby={`${noteId}-title`}
      className="bg-gray-100 dark:bg-gray-900 rounded-lg p-6 space-y-4"
    >
      <h2 id={`${noteId}-title`} className="flex items-center gap-2 text-lg font-semibold">
        <Lock className="w-5 h-5" aria-hidden="true" />
        This file has a password
      </h2>
      {fromHint && (
        <p className="text-sm text-gray-600 dark:text-gray-400">
          The link says this file is password protected.{' '}
          <button type="button" onClick={props.onNotEncrypted} className="underline">
            It is not: show it normally
          </button>
        </p>
      )}
      <p className="text-sm text-gray-600 dark:text-gray-400">
        No preview is loaded until you enter the password. Downloading the file without it gives
        encrypted PGP text.
      </p>

      {tooBig ? (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          This file is too large to decrypt in the browser ({formatMB(size)}, limit{' '}
          {formatMB(MAX_DECRYPT_BYTES)}): the browser holds the whole file in memory. Use curl
          instead.
        </p>
      ) : (
        <DecryptForm
          url={url}
          filename={filename}
          limited={limited}
          limitNoteId={`${noteId}-limit`}
          onDecrypted={props.onDecrypted}
          onAttempt={props.onAttempt}
          gone={props.gone}
        />
      )}

      <CurlHelp command={curl} open={tooBig} />
    </section>
  );
}
