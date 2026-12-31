/** One thing a code cell printed or drew. Nothing here is markup: text is shown as text. */
export type NotebookOutput =
  | { readonly kind: 'text'; readonly text: string; readonly stream: 'stdout' | 'stderr' | 'error' }
  | { readonly kind: 'image'; readonly src: string }
  | { readonly kind: 'note'; readonly text: string };

export type NotebookCell =
  | {
      readonly kind: 'markdown';
      readonly source: string;
      /** Images attached to the cell, by name, as `data:` addresses. */
      readonly attachments: ReadonlyMap<string, string>;
    }
  | {
      readonly kind: 'code';
      readonly source: string;
      readonly count: number | null;
      readonly outputs: readonly NotebookOutput[];
      readonly hiddenOutputs: number;
    }
  | { readonly kind: 'raw'; readonly source: string };

export interface Notebook {
  /** The language of the code cells, in lower case. */
  readonly language: string;
  /** The first cells that could be read, up to `MAX_CELLS` and until the text budget ran out. */
  readonly cells: readonly NotebookCell[];
  /** Cells in the file, including the ones that are not kept. */
  readonly totalCells: number;
  /** True when cells at the end are left out, because of the cell limit or the text budget. */
  readonly truncated: boolean;
}

export const MAX_CELLS = 300;
export const MAX_OUTPUTS = 20;
export const MAX_OUTPUT_CHARS = 20_000;
export const MAX_SOURCE_CHARS = 100_000;
/** All the text shown for a notebook, sources and text outputs together. Pictures do not count. */
export const MAX_TOTAL_CHARS = 300_000;
const MAX_LINES = 400;

type Json = Record<string, unknown>;

/** What is left of the text a notebook may show. */
interface Budget {
  left: number;
}

const isRecord = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Text that a notebook stores either as one string or as a list of lines. */
function textOf(value: unknown): string {
  if (typeof value === 'string') return value;
  if (!Array.isArray(value)) return '';
  return value.filter((line): line is string => typeof line === 'string').join('');
}

/** Terminal colour and cursor codes (CSI), window titles (OSC) and any other escape character. */
const ANSI =
  // oxlint-disable-next-line no-control-regex
  /\u001B\[[0-?]*[ -/]*[@-~]|\u001B\][^\u0007\u001B]*(?:\u0007|\u001B\\)?|\u001B[@-Z\\-_]|\u001B/g;

/** True for NUL and the other control characters that are not a line break, a tab or a page break. */
function isStray(char: string): boolean {
  const code = char.codePointAt(0) ?? 0;
  return code === 0x7f || (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0c);
}

/** Text without terminal codes, and without other control characters apart from line breaks and tabs. */
export function cleanText(text: string): string {
  return [...text.replaceAll(ANSI, '').replaceAll('\r', '')].filter((c) => !isStray(c)).join('');
}

/** Text cut to the limits, with a line saying how much is left out. */
export function clip(text: string, maxChars = MAX_OUTPUT_CHARS): string {
  const lines = text.split('\n');
  let kept = lines.length > MAX_LINES ? lines.slice(0, MAX_LINES).join('\n') : text;
  if (kept.length > maxChars) kept = kept.slice(0, maxChars);
  if (kept.length === text.length) return text;
  const left = text.length - kept.length;
  return `${kept}\n… ${left.toLocaleString('en-US')} more characters not shown`;
}

/** Text cut to the smaller of `limit` and what is left of the budget, which is then spent. */
function spend(budget: Budget, text: string, limit: number): string {
  const room = Math.min(limit, budget.left);
  budget.left -= Math.min(text.length, room);
  return clip(text, room);
}

const IMAGE_START = new Map([
  ['image/png', 'iVBORw0KGgo'],
  ['image/jpeg', '/9j/'],
]);

/** A `data:` address for base64 image data, when it is that kind of image and is base64. */
function imageSrc(value: unknown, mime: string): string | null {
  const data = textOf(value).replaceAll(/\s/g, '');
  const start = IMAGE_START.get(mime);
  if (!start || !data.startsWith(start) || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) return null;
  return `data:${mime};base64,${data}`;
}

/** A name of a kind of data, cut so that it is safe to print. */
const mimeLabel = (mime: string) => cleanText(mime).slice(0, 60);

/** What to show for a bundle of the forms one output comes in: a picture, else its plain text, else a note. */
function bundleOutput(data: unknown, budget: Budget): NotebookOutput[] {
  if (!isRecord(data)) return [];
  const image =
    imageSrc(data['image/png'], 'image/png') ?? imageSrc(data['image/jpeg'], 'image/jpeg');
  if (image) return [{ kind: 'image', src: image }];
  const plain = cleanText(textOf(data['text/plain']));
  if (plain !== '')
    return [{ kind: 'text', text: spend(budget, plain, MAX_OUTPUT_CHARS), stream: 'stdout' }];
  const kinds = Object.keys(data).slice(0, 3).map(mimeLabel);
  if (kinds.length === 0) return [];
  return [{ kind: 'note', text: `Output not shown: ${kinds.join(', ')}.` }];
}

function streamOutput(output: Json, budget: Budget): NotebookOutput[] {
  const text = cleanText(textOf(output.text));
  if (text === '') return [];
  return [
    {
      kind: 'text',
      text: spend(budget, text, MAX_OUTPUT_CHARS),
      stream: output.name === 'stderr' ? 'stderr' : 'stdout',
    },
  ];
}

function errorOutput(output: Json, budget: Budget): NotebookOutput[] {
  const traceback = cleanText(textOf(output.traceback));
  const name = typeof output.ename === 'string' ? output.ename : 'Error';
  const value = typeof output.evalue === 'string' ? output.evalue : '';
  const text = traceback === '' ? cleanText(`${name}: ${value}`) : traceback;
  return [{ kind: 'text', text: spend(budget, text, MAX_OUTPUT_CHARS), stream: 'error' }];
}

function toOutputs(raw: unknown, budget: Budget): NotebookOutput[] {
  if (!isRecord(raw)) return [];
  switch (raw.output_type) {
    case 'stream':
      return streamOutput(raw, budget);
    case 'error':
      return errorOutput(raw, budget);
    case 'execute_result':
    case 'display_data':
      return bundleOutput(raw.data, budget);
    default:
      return [];
  }
}

function attachmentsOf(raw: unknown): Map<string, string> {
  const found = new Map<string, string>();
  if (!isRecord(raw)) return found;
  for (const [name, bundle] of Object.entries(raw)) {
    if (!isRecord(bundle)) continue;
    const src =
      imageSrc(bundle['image/png'], 'image/png') ?? imageSrc(bundle['image/jpeg'], 'image/jpeg');
    if (src) found.set(name, src);
  }
  return found;
}

/** The source of a cell, cut to the limit with a line saying how much is left out. */
function sourceOf(cell: Json, budget: Budget): string {
  const source = textOf(cell.source);
  const room = Math.min(MAX_SOURCE_CHARS, budget.left);
  budget.left -= Math.min(source.length, room);
  if (source.length <= room) return source;
  const left = source.length - room;
  return `${source.slice(0, room)}\n… ${left.toLocaleString('en-US')} more characters not shown`;
}

function codeCell(cell: Json, budget: Budget): NotebookCell {
  const source = sourceOf(cell, budget);
  const raw = Array.isArray(cell.outputs) ? cell.outputs : [];
  const all = raw.flatMap((output) => toOutputs(output, budget));
  const count = typeof cell.execution_count === 'number' ? cell.execution_count : null;
  return {
    kind: 'code',
    source,
    count,
    outputs: all.slice(0, MAX_OUTPUTS),
    hiddenOutputs: Math.max(0, all.length - MAX_OUTPUTS),
  };
}

function toCell(raw: unknown, budget: Budget): NotebookCell | null {
  if (!isRecord(raw)) return null;
  switch (raw.cell_type) {
    case 'markdown':
      return {
        kind: 'markdown',
        source: sourceOf(raw, budget),
        attachments: attachmentsOf(raw.attachments),
      };
    case 'code':
      return codeCell(raw, budget);
    case 'raw':
      return { kind: 'raw', source: sourceOf(raw, budget) };
    default:
      return null;
  }
}

/** The name of the language the notebook is written in. */
function languageOf(metadata: unknown): string {
  if (!isRecord(metadata)) return 'python';
  const info = isRecord(metadata.language_info) ? metadata.language_info.name : undefined;
  const kernel = isRecord(metadata.kernelspec) ? metadata.kernelspec.language : undefined;
  const name = [info, kernel].find((value) => typeof value === 'string' && value !== '');
  return typeof name === 'string' ? name.toLowerCase().slice(0, 40) : 'python';
}

/** The cells that fit the limits, and how many of the file's cells were looked at. */
function readCells(raw: readonly unknown[]): { cells: NotebookCell[]; read: number } {
  const budget: Budget = { left: MAX_TOTAL_CHARS };
  const cells: NotebookCell[] = [];
  let read = 0;
  // stop as soon as the text budget is used up: the rest of a huge notebook is never read
  while (read < raw.length && read < MAX_CELLS && budget.left > 0) {
    const cell = toCell(raw[read++], budget);
    if (cell) cells.push(cell);
  }
  return { cells, read };
}

/**
 * Reads a Jupyter notebook (format 4). The shape of the JSON is never trusted: a field that is
 * missing or of another type is left out, and a cell that is not an object is skipped. Returns null
 * when the text is not JSON or is not a format 4 notebook. HTML, SVG and script outputs are never
 * kept; only text and PNG or JPEG data are.
 */
export function parseNotebook(text: string): Notebook | null {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(json) || json.nbformat !== 4 || !Array.isArray(json.cells)) return null;
  const { cells, read } = readCells(json.cells);
  return {
    language: languageOf(json.metadata),
    cells,
    totalCells: json.cells.length,
    truncated: read < json.cells.length,
  };
}
