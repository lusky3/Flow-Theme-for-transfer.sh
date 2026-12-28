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
