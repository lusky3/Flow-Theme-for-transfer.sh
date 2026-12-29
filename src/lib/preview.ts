import type { DownloadConfig } from '../types/config';

export type PreviewKind = 'image' | 'video' | 'audio' | 'markdown' | 'code' | 'generic';

/** Text previews are fetched into the page, so cap the size. */
export const MAX_TEXT_PREVIEW_BYTES = 1024 * 1024;

const CODE_EXTENSIONS = new Set([
  'js',
  'mjs',
  'cjs',
  'jsx',
  'ts',
  'tsx',
  'py',
  'rb',
  'go',
  'rs',
  'java',
  'c',
  'cpp',
  'cc',
  'h',
  'hpp',
  'cs',
  'php',
  'swift',
  'kt',
  'scala',
  'sh',
  'bash',
  'zsh',
  'fish',
  'ps1',
  'sql',
  'html',
  'htm',
  'css',
  'scss',
  'less',
  'json',
  'xml',
  'yaml',
  'yml',
  'toml',
  'ini',
  'conf',
  'log',
  'txt',
  'csv',
  'dockerfile',
  'makefile',
  'lua',
  'pl',
  'r',
  'diff',
  'patch',
  'svelte',
  'vue',
]);

const CODE_CONTENT_TYPES = [
  'application/json',
  'application/xml',
  'application/javascript',
  'application/x-javascript',
  'application/x-sh',
  'application/x-yaml',
  'application/yaml',
  'application/toml',
  'application/sql',
  'application/x-httpd-php',
];

export function getExtension(filename: string): string {
  const base = filename.split('/').pop() ?? filename;
  const dot = base.lastIndexOf('.');
  return dot === -1 ? base.toLowerCase() : base.slice(dot + 1).toLowerCase();
}

/**
 * The server picks a template from the content type alone and has no code
 * template, so the client decides from content type and file name.
 * Markdown is rendered; other text and known code types are shown as
 * highlighted source (HTML is only ever shown as source, never rendered).
 */
function mediaKind(type: string): PreviewKind | null {
  if (type.startsWith('image/')) return 'image';
  if (type.startsWith('video/')) return 'video';
  if (type.startsWith('audio/')) return 'audio';
  return null;
}

function isMarkdown(type: string, ext: string): boolean {
  return type === 'text/markdown' || type === 'text/x-markdown' || ['md', 'markdown'].includes(ext);
}

function isCode(type: string, ext: string): boolean {
  return (
    type.startsWith('text/') ||
    CODE_CONTENT_TYPES.includes(type) ||
    CODE_EXTENSIONS.has(ext) ||
    type.endsWith('+json') ||
    type.endsWith('+xml')
  );
}

export function resolvePreviewKind(
  config: Pick<DownloadConfig, 'filename' | 'contentType' | 'previewType'>
): PreviewKind {
  // Explicit override, used by the demo pages for the GitHub Pages site.
  if (config.previewType && config.previewType !== 'sandbox') return config.previewType;

  const type = (config.contentType || '').split(';')[0].trim().toLowerCase();
  const ext = getExtension(config.filename || '');

  const media = mediaKind(type);
  if (media) return media;
  if (isMarkdown(type, ext)) return 'markdown';
  return isCode(type, ext) ? 'code' : 'generic';
}

const UNKNOWN_TYPES = new Set(['', 'application/octet-stream', 'binary/octet-stream']);

/**
 * A file with no extension and no useful content type (a README, a log, a
 * script without `.sh`) cannot be classified from its name. Such files are
 * worth sniffing, and only those: the sniffed bytes must decode as UTF-8
 * without NUL or control bytes before they are ever shown as text.
 */
export function shouldSniffText(
  config: Pick<DownloadConfig, 'filename' | 'contentType' | 'previewType'>
): boolean {
  if (config.previewType) return false;
  const type = (config.contentType || '').split(';')[0].trim().toLowerCase();
  const path = config.filename || '';
  const name = path.slice(path.lastIndexOf('/') + 1);
  return UNKNOWN_TYPES.has(type) && !name.includes('.') && resolvePreviewKind(config) === 'generic';
}

const ALLOWED_CONTROLS = new Set([0x09, 0x0a, 0x0c, 0x0d]); // tab, LF, FF, CR

/** NUL, the other C0 controls and DEL never occur in text. */
function isBadByte(b: number): boolean {
  return b === 0x7f || (b < 0x20 && !ALLOWED_CONTROLS.has(b));
}

/** True when the sample looks like UTF-8 text: valid UTF-8, no NUL, no stray control characters. */
export function looksLikeText(bytes: Uint8Array): boolean {
  if (bytes.length === 0) return false;
  if (bytes.some(isBadByte)) return false;
  try {
    // stream: a sample cut in the middle of a character is not an error
    new TextDecoder('utf-8', { fatal: true }).decode(bytes, { stream: true });
    return true;
  } catch {
    return false;
  }
}

export function isTextKind(kind: PreviewKind): boolean {
  return kind === 'markdown' || kind === 'code';
}

/**
 * transfer.sh builds `.URL` from the decoded file name, so a name containing
 * `#`, `?` or `%` yields a broken URL (`/token/a#b.txt` points at `/token/a`).
 * The page itself is served from the correct, encoded address, so prefer that
 * when its last path segment decodes to the file name. The result is a
 * same-origin path (no scheme), which also works for plain-http installs.
 */
export function resolveDownloadUrl(
  config: Pick<DownloadConfig, 'filename' | 'downloadUrl'>
): string {
  const loc = globalThis.location;
  if (!loc) return config.downloadUrl;
  const last = loc.pathname.split('/').pop() ?? '';
  try {
    if (decodeURIComponent(last) === config.filename) return loc.pathname;
  } catch {
    // malformed escape: fall back to the server-provided URL
  }
  return config.downloadUrl;
}

/**
 * The address that always answers with the file itself. transfer.sh sends the
 * preview page to any request that asks for text/html, and WebKit asks for
 * text/html when it saves a link with a download attribute, so the plain file
 * address would save the preview page instead of the file there.
 * `<base>/<token>/<name>` becomes `<base>/download/<token>/<name>`.
 */
export function toDirectDownloadUrl(fileUrl: string): string {
  const match = /^(.*)\/([^/?#]+\/[^/?#]+)([?#].*)?$/.exec(fileUrl);
  if (!match) return fileUrl;
  return `${match[1]}/download/${match[2]}${match[3] ?? ''}`;
}
