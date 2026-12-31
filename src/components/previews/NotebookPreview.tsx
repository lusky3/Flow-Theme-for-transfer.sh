import { useMemo } from 'react';
import DOMPurify, { type DOMPurify as Purifier } from 'dompurify';
import { useLoadBody } from '../../hooks/useLoadBody';
import { useReportPgp } from '../../hooks/useReportPgp';
import { MAX_TEXT_PREVIEW_BYTES } from '../../lib/preview';
import {
  MAX_CELLS,
  parseNotebook,
  type Notebook,
  type NotebookCell,
  type NotebookOutput,
} from '../../lib/notebook';
import { CodeBlock, CodeView } from './CodePreview';
import { GenericPreview } from './GenericPreview';
import { parseMarkdown, plainImage, quote, type ImageRenderer } from './MarkdownPreview';
import { PreviewContainer, PreviewLoading } from './PreviewContainer';
import type { ViewerProps } from './registry';

/** Only web and mail links, and the PNG or JPEG pictures that a notebook carries inside itself. */
const NOTEBOOK_URIS = /^(?:https?:|mailto:|data:image\/(?:png|jpeg);base64,)/i;
const EMBEDDED_IMAGE = /^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/;

/** Undoes the escaping the Markdown reader did before it looked for images. */
const unescape = (text: string) =>
  text.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');

/** True for an address on the web, with or without its scheme. */
function isWebAddress(address: string): boolean {
  const lower = address.toLowerCase();
  return ['http://', 'https://', '//'].some((start) => lower.startsWith(start));
}

/** The picture an image address stands for: one attached to the cell, or PNG or JPEG data in the text. */
function embeddedImage(address: string, attachments: ReadonlyMap<string, string>) {
  if (address.startsWith('attachment:'))
    return attachments.get(address.slice('attachment:'.length));
  return EMBEDDED_IMAGE.test(address) ? address : undefined;
}

const LINK_CLASS = 'text-primary-600 dark:text-primary-400 hover:underline';

/**
 * Images in a notebook: one attached to the cell, or stored in the text as PNG or JPEG data, is
 * shown. An address on another site is only a link, so that opening the file sends no request to it.
 */
function imagesFor(attachments: ReadonlyMap<string, string>): ImageRenderer {
  return (alt, src) => {
    const address = unescape(src);
    const shown = embeddedImage(address, attachments);
    if (shown) return plainImage(alt, shown);
    if (!isWebAddress(address)) return `<span>${alt || 'image'}</span>`;
    const link = address.startsWith('//') ? `https:${address}` : address;
    return `<a href="${quote(link)}" class="${LINK_CLASS}">Image: ${alt || quote(src)}</a>`;
  };
}

/** A sanitizer of its own, so that the rule below does not change how Markdown files are shown. */
let purify: Purifier | null = null;

function notebookPurify(): Purifier {
  if (purify) return purify;
  purify = DOMPurify(window);
  // The sanitizer drops `target` and `rel`: a link that is kept opens in a new tab, without the opener.
  purify.addHook('afterSanitizeAttributes', (node) => {
    if (node.nodeName === 'A' && node.hasAttribute('href')) {
      node.setAttribute('target', '_blank');
      node.setAttribute('rel', 'noopener noreferrer');
    }
  });
  return purify;
}

/** The HTML of a Markdown cell, with no script, no remote image and no link that is not to a web page. */
export function notebookMarkdown(source: string, attachments: ReadonlyMap<string, string>): string {
  return notebookPurify().sanitize(parseMarkdown(source, imagesFor(attachments)), {
    ALLOWED_URI_REGEXP: NOTEBOOK_URIS,
    FORBID_TAGS: ['style', 'form', 'iframe', 'object', 'embed', 'svg', 'math'],
  });
}

function MarkdownCell({ cell }: { readonly cell: Extract<NotebookCell, { kind: 'markdown' }> }) {
  const html = useMemo(
    () => notebookMarkdown(cell.source, cell.attachments),
    [cell.source, cell.attachments]
  );
  return (
    <article
      className="prose dark:prose-invert max-w-none min-w-0 break-words"
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

function textStyle(stream: 'stdout' | 'stderr' | 'error'): string {
  if (stream === 'stderr') return 'text-amber-800 dark:text-amber-300';
  if (stream === 'error') return 'text-red-700 dark:text-red-300';
  return 'text-gray-800 dark:text-gray-200';
}

function Output({ output }: { readonly output: NotebookOutput }) {
  if (output.kind === 'image') {
    return <img src={output.src} alt="Output of the cell" className="max-w-full h-auto" />;
  }
  if (output.kind === 'note') {
    return <p className="text-sm italic text-gray-500 dark:text-gray-400">{output.text}</p>;
  }
  return (
    <pre
      className={`text-sm font-mono whitespace-pre-wrap break-words overflow-x-auto ${textStyle(output.stream)}`}
    >
      {output.text}
    </pre>
  );
}

function CodeCell({
  cell,
  language,
}: {
  readonly cell: Extract<NotebookCell, { kind: 'code' }>;
  readonly language: string;
}) {
  return (
    <div className="space-y-2">
      <p className="text-xs font-mono text-gray-500 dark:text-gray-400">
        In [{cell.count ?? ' '}]:
      </p>
      <CodeBlock code={cell.source} language={language} />
      {cell.outputs.map((output, i) => (
        <Output key={`o${i}`} output={output} />
      ))}
      {cell.hiddenOutputs > 0 && (
        <p className="text-sm italic text-gray-500 dark:text-gray-400">
          {cell.hiddenOutputs.toLocaleString('en-US')} more outputs not shown.
        </p>
      )}
    </div>
  );
}

function Cell({ cell, language }: { readonly cell: NotebookCell; readonly language: string }) {
  if (cell.kind === 'markdown') return <MarkdownCell cell={cell} />;
  if (cell.kind === 'code') return <CodeCell cell={cell} language={language} />;
  return (
    <pre className="text-sm font-mono whitespace-pre-wrap break-words text-gray-700 dark:text-gray-300">
      {cell.source}
    </pre>
  );
}

/** The cells of a notebook, in order, in one box that scrolls and never makes the page wider. */
export function NotebookView({ notebook }: { readonly notebook: Notebook }) {
  const more = notebook.totalCells - MAX_CELLS;
  return (
    <PreviewContainer
      variant="bordered"
      className="min-w-0 max-w-full max-h-[75vh] overflow-auto p-4 space-y-4"
    >
      {notebook.cells.map((cell, i) => (
        <Cell key={`c${i}`} cell={cell} language={notebook.language} />
      ))}
      {more > 0 && (
        <output className="block text-sm text-gray-600 dark:text-gray-400">
          Showing the first {MAX_CELLS.toLocaleString('en-US')} of{' '}
          {notebook.totalCells.toLocaleString('en-US')} cells. Download the file to see all of it.
        </output>
      )}
    </PreviewContainer>
  );
}

const NOT_A_NOTEBOOK_TOO_LARGE = 'this is not a notebook, and it is too large to show as text.';

/** A Jupyter notebook (format 4); any other text is shown as JSON source when it is small enough. */
export function NotebookPreview({ url, filename, contentType, onPgp, onGone }: ViewerProps) {
  const body = useLoadBody(url, 'text', onGone);
  const text = body.status === 'ready' ? body.data : null;
  useReportPgp(text, onPgp);
  const notebook = useMemo(() => (text ? parseNotebook(text) : null), [text]);

  if (body.status === 'loading') return <PreviewLoading />;
  const card = (reason: string) => (
    <GenericPreview filename={filename} contentType={contentType} reason={reason} />
  );
  if (body.status === 'failed') return card(body.reason);
  if (!text) return card('the file is empty.');
  if (notebook) return <NotebookView notebook={notebook} />;
  if (new TextEncoder().encode(text).length > MAX_TEXT_PREVIEW_BYTES) {
    return card(NOT_A_NOTEBOOK_TOO_LARGE);
  }
  return <CodeView code={text} filename="notebook.json" />;
}
