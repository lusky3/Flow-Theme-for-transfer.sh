import type { DownloadConfig } from '../types/config';

export type PreviewKind =
  | 'image'
  | 'video'
  | 'audio'
  | 'markdown'
  | 'code'
  | 'table'
  | 'notebook'
  | 'pdf'
  | 'photo'
  | 'word'
  | 'sheet'
  | 'font'
  | 'model'
  | 'archive'
  | 'generic';

/** A notebook holds its images inside the file, so it may be larger than other text. */
export const MAX_NOTEBOOK_BYTES = 10 * 1024 * 1024;

/** Text previews are fetched into the page, so cap the size. */
export const MAX_TEXT_PREVIEW_BYTES = 1024 * 1024;

/** A PDF is loaded into the page and drawn by a script, so cap the size. */
export const MAX_PDF_PREVIEW_BYTES = 25 * 1024 * 1024;

/** An iPhone photo or a TIFF is read whole and decoded in the page, so cap the size. */
export const MAX_PHOTO_BYTES = 30 * 1024 * 1024;

/** A Word or Excel file is read whole, unpacked and turned into HTML or a table in a worker, so cap the size. */
export const MAX_OFFICE_BYTES = 10 * 1024 * 1024;

/** A font is read whole and given to the browser to load, so cap the size. */
export const MAX_FONT_BYTES = 10 * 1024 * 1024;

/** A 3D model is read whole and parsed in a worker, so cap the size (and, for the viewer, the triangles). */
export const MAX_MODEL_BYTES = 25 * 1024 * 1024;

/**
 * A file with a download limit is listed from one whole GET, so only a small archive is offered.
 * An unlimited one is read in parts and has no cap.
 */
export const MAX_LIMITED_ARCHIVE_BYTES = 25 * 1024 * 1024;

const words = (list: string) => new Set(list.split(/\s+/).filter(Boolean));

/**
 * Names (the extension, or the whole name for files such as `Makefile` and
 * dotfiles such as `.bashrc`, which have no extension) shown as source text.
 */
const CODE_EXTENSIONS = words(`
  js mjs cjs jsx ts mts cts tsx py pyw pyi rb go rs java c cpp cc cxx h hpp hh hxx cs php swift
  kt kts scala sbt sh bash zsh fish ksh ps1 psm1 bat cmd sql html htm xhtml css scss sass less
  json jsonc json5 jsonl ndjson geojson webmanifest ipynb xml xsd xsl xslt plist gpx kml rss atom
  yaml yml toml ini cfg conf config properties env log txt text csv tsv diff patch svelte vue astro
  dockerfile makefile mk cmake gradle groovy gvy dart ex exs erl hrl hs lhs elm clj cljs cljc edn
  lisp scm rkt ml mli fs fsx fsi vb nim zig jl lua pl pm t r rmd tcl vim el asm s v sv vhd vhdl
  tf tfvars hcl proto graphql gql sol tex sty cls bib srt vtt ass ssa sub adoc asciidoc rst org
  textile nix tsv gitignore gitattributes gitmodules dockerignore npmignore editorconfig npmrc
  nvmrc prettierrc eslintrc babelrc browserslistrc bashrc zshrc profile bash_profile zprofile
  gltf inputrc vimrc gemfile rakefile procfile vagrantfile justfile brewfile podfile cartfile
  lock sum mod ignore
`);

/** Extensions that are never text, so their bytes are not worth sniffing. */
const BINARY_EXTENSIONS = words(`
  zip tar gz tgz bz2 tbz xz txz zst lz lzma 7z rar cab iso img dmg pkg deb rpm apk ipa msi exe dll
  so dylib bin dat o a obj class jar war ear pyc pyo wasm pdf doc docx xls xlsx ppt pptx odt ods odp
  pages numbers key epub mobi woff woff2 ttf otf eot sqlite sqlite3 db mdb accdb psd ai sketch blend
  fbx stl glb torrent pak vmdk vdi qcow2 pcap
`);

/** ZIP files under other names: the listing reads the central directory. */
const ZIP_EXTENSIONS = words('zip jar apk war xpi whl cbz');
/** TAR, gzipped TAR and plain gzip files. */
const TAR_EXTENSIONS = words('tar tgz gz');

const IMAGE_EXTENSIONS = words(
  'png jpg jpeg jpe jfif gif webp avif bmp ico cur svg tif tiff heic heif jxl psd'
);
const VIDEO_EXTENSIONS = words('mp4 m4v mov mkv webm avi ogv mpg mpeg wmv flv 3gp 3g2 m2ts');
const AUDIO_EXTENSIONS = words('mp3 wav ogg oga opus flac aac m4a weba wma aiff aif mid midi');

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

const UNKNOWN_TYPES = new Set(['', 'application/octet-stream', 'binary/octet-stream']);

/**
 * Types the server hands out for the wrong reason: Go reads the host's own
 * type list, which names `.dart` and `.srt` files after unrelated formats.
 * They say nothing about the content, so the file name decides.
 */
const MISLEADING_TYPES = new Set(['application/vnd.dart', 'application/x-subrip']);

/** TypeScript files that hosts also list as MPEG transport streams. */
const TS_EXTENSIONS = new Set(['ts', 'mts', 'cts']);

/**
 * Types a `.ts`, `.mts` or `.cts` file can arrive with: the MPEG transport stream type, the Qt
 * Linguist type that Debian and the official Docker image list for `.ts`, no usable type, and
 * the Docker image's `model/vnd.mts` for `.mts`.
 */
function isTransportStreamType(type: string, ext: string): boolean {
  return (
    type === 'video/mp2t' ||
    type === 'text/vnd.trolltech.linguist' ||
    UNKNOWN_TYPES.has(type) ||
    (ext === 'mts' && type === 'model/vnd.mts')
  );
}

function baseType(contentType: string | undefined): string {
  return (contentType || '').split(';')[0].trim().toLowerCase();
}

/** True when the content type says nothing useful and the file name has to decide. */
function isUntrusted(type: string): boolean {
  return UNKNOWN_TYPES.has(type) || MISLEADING_TYPES.has(type);
}

const PHOTO_EXTENSIONS = words('heic heif tif tiff');
const PHOTO_TYPES = words(
  'image/heic image/heif image/heic-sequence image/heif-sequence image/tiff image/tif image/x-tiff'
);

/** An iPhone photo (HEIC, HEIF) or a TIFF, by type, or by name when the type is empty, generic or an image type. */
function isPhoto(type: string, ext: string): boolean {
  if (PHOTO_TYPES.has(type)) return true;
  return PHOTO_EXTENSIONS.has(ext) && (isUntrusted(type) || type.startsWith('image/'));
}

const WORD_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const SHEET_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
/** Types a host gives a `.docx` or `.xlsx` when it has no better one. */
const ZIP_TYPES = words('application/zip application/x-zip-compressed');
/** Older and macro enabled formats, which are never previewed, whatever type the server gives them. */
const OTHER_OFFICE_EXTENSIONS = words(
  'doc dot docm dotx dotm xls xlt xlsm xlsb xltx xltm xla ppt pptx odt ods'
);

/** A Word (`docx`) or Excel (`xlsx`) file, by type, or by name when the type is empty, generic or a ZIP. */
function officeKind(type: string, ext: string): PreviewKind | null {
  if (OTHER_OFFICE_EXTENSIONS.has(ext)) return null;
  if (type === WORD_TYPE) return 'word';
  if (type === SHEET_TYPE) return 'sheet';
  if (!(isUntrusted(type) || ZIP_TYPES.has(type))) return null;
  if (ext === 'docx') return 'word';
  return ext === 'xlsx' ? 'sheet' : null;
}

const FONT_EXTENSIONS = words('ttf otf woff woff2');
const MODEL_EXTENSIONS = words('stl obj glb');
/** Types a host gives a 3D model, besides the `model/` ones: `.obj` is often `application/x-tgif`. */
const MODEL_TYPES = words(
  'application/sla application/vnd.ms-pki.stl application/x-stl application/x-tgif application/wavefront-obj application/x-wavefront-obj'
);

/** True for a type that names a font: `font/woff2`, `application/x-font-ttf`, `application/font-woff2`, `application/vnd.ms-opentype`. */
const isFontType = (type: string): boolean =>
  type.startsWith('font/') || type.includes('font-') || type.endsWith('opentype');

/** Hosts list `.otf` as an OpenDocument formula template, which is far rarer than an OpenType font. */
const OTF_AS_FORMULA = 'application/vnd.oasis.opendocument.formula-template';

/** A font (`ttf`, `otf`, `woff`, `woff2`), by type, or by name when the type is empty, generic or a wrong one for `.otf`. */
function isFont(type: string, ext: string): boolean {
  if (isFontType(type)) return true;
  if (ext === 'otf' && type === OTF_AS_FORMULA) return true;
  return FONT_EXTENSIONS.has(ext) && isUntrusted(type);
}

/** A 3D model (`stl`, `obj`, `glb`), by name when the type is empty, generic or a model type; `.gltf` stays JSON source. */
function isModel(type: string, ext: string): boolean {
  if (!MODEL_EXTENSIONS.has(ext)) return false;
  return isUntrusted(type) || type.startsWith('model/') || MODEL_TYPES.has(type);
}

function nameMediaKind(ext: string): PreviewKind | null {
  if (IMAGE_EXTENSIONS.has(ext)) return 'image';
  if (VIDEO_EXTENSIONS.has(ext)) return 'video';
  if (AUDIO_EXTENSIONS.has(ext)) return 'audio';
  return null;
}

/**
 * The server picks a template from the content type alone and has no code
 * template, so the client decides from content type and file name.
 * Markdown is rendered; other text and known code types are shown as
 * highlighted source (HTML is only ever shown as source, never rendered).
 */
function typeMediaKind(type: string): PreviewKind | null {
  if (type.startsWith('image/')) return 'image';
  if (type.startsWith('video/')) return 'video';
  if (type.startsWith('audio/')) return 'audio';
  return null;
}

/** A PDF, by type, or by name when the type is empty or generic. */
function isPdf(type: string, ext: string): boolean {
  if (isUntrusted(type)) return ext === 'pdf';
  return type === 'application/pdf' || type === 'application/x-pdf';
}

/** How an archive is read: a ZIP from its end, a TAR or gzip file from its start. Null for any other name. */
export function archiveFamily(filename: string): 'zip' | 'tar' | null {
  const ext = getExtension(filename);
  if (ZIP_EXTENSIONS.has(ext)) return 'zip';
  return TAR_EXTENSIONS.has(ext) ? 'tar' : null;
}

/** CSV and TSV tables, and notebooks: recognised by file name, ahead of plain text. */
function dataKind(ext: string): PreviewKind | null {
  if (ext === 'csv' || ext === 'tsv') return 'table';
  return ext === 'ipynb' ? 'notebook' : null;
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

type PreviewInput = Pick<DownloadConfig, 'filename' | 'contentType' | 'previewType'> &
  Partial<Pick<DownloadConfig, 'contentLength'>>;

/** A TypeScript file, or a video: a transport stream type cannot tell them apart, only the size can. */
function transportStreamKind(contentLength: string | undefined): PreviewKind {
  const size = Number.parseInt(contentLength ?? '', 10);
  return size > MAX_TEXT_PREVIEW_BYTES ? 'video' : 'code';
}

/** Images, video and audio: by type when it is specific, by name when it is not. */
function mediaKind(type: string, ext: string): PreviewKind | null {
  return isUntrusted(type) ? nameMediaKind(ext) : typeMediaKind(type);
}

function textKind(type: string, ext: string): PreviewKind {
  const data = dataKind(ext);
  if (data) return data;
  if (isMarkdown(type, ext)) return 'markdown';
  return isCode(type, ext) ? 'code' : 'generic';
}

export function resolvePreviewKind(config: PreviewInput): PreviewKind {
  // Explicit override, used by the demo pages for the GitHub Pages site.
  if (config.previewType && config.previewType !== 'sandbox') return config.previewType;

  const type = baseType(config.contentType);
  const ext = getExtension(config.filename || '');

  if (TS_EXTENSIONS.has(ext) && isTransportStreamType(type, ext)) {
    return transportStreamKind(config.contentLength);
  }
  if (isPhoto(type, ext)) return 'photo';
  const office = officeKind(type, ext);
  if (office) return office;
  if (isFont(type, ext)) return 'font';
  if (isModel(type, ext)) return 'model';
  const media = mediaKind(type, ext);
  if (media) return media;
  if (isPdf(type, ext)) return 'pdf';
  return archiveFamily(config.filename || '') ? 'archive' : textKind(type, ext);
}

/**
 * A file whose type and name both say nothing (a README, a log, a script
 * without `.sh`, an unusual extension) cannot be classified. Such files are
 * worth sniffing, and only those: the sniffed bytes must decode as UTF-8
 * without NUL or control bytes before they are ever shown as text. Extensions
 * that are known to be binary are never sniffed.
 */
export function shouldSniffText(config: PreviewInput): boolean {
  if (config.previewType) return false;
  const type = baseType(config.contentType);
  const ext = getExtension(config.filename || '');
  return (
    isUntrusted(type) && !BINARY_EXTENSIONS.has(ext) && resolvePreviewKind(config) === 'generic'
  );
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
