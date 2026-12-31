import { useMemo } from 'react';
import DOMPurify from 'dompurify';
import { useLoadBody } from '../../hooks/useLoadBody';
import { useReportPgp } from '../../hooks/useReportPgp';
import { GenericPreview } from './GenericPreview';
import { PreviewLoading, PreviewContainer } from './PreviewContainer';

interface MarkdownPreviewProps {
  readonly url: string;
  readonly filename: string;
  readonly contentType?: string;
  readonly onPgp?: () => void;
  readonly onGone?: () => void;
}

/** Quotes inside an attribute value would end it early. */
export const quote = (v: string) => v.replaceAll('"', '&quot;');

/**
 * Turns the HTML-escaped alt text and address of an image into its HTML. A notebook uses another one
 * to show a remote image as a link, which a page must not load by itself.
 */
export function plainImage(alt: string, src: string): string {
  return `<img src="${quote(src)}" alt="${quote(alt)}" class="max-w-full rounded-lg my-4" />`;
}

export type ImageRenderer = typeof plainImage;

// Simple markdown parser - handles basic formatting
export function parseMarkdown(md: string, image: ImageRenderer = plainImage): string {
  // Code is lifted out first so later rules (inline code, emphasis, links)
  // cannot touch what is inside it, and restored at the end.
  const stash: string[] = [];
  const keep = (html: string) => `\uE000${stash.push(html) - 1}\uE000`;
  const html = md
    .replaceAll('\uE000', '')
    // Escape HTML
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    // Code blocks and inline code
    .replaceAll(/```(\w*)\n([\s\S]*?)```/g, (_m, _lang, code: string) =>
      keep(
        `<pre class="bg-gray-100 dark:bg-gray-800 rounded-lg p-4 overflow-x-auto my-4"><code>${code}</code></pre>`
      )
    )
    .replaceAll(/`([^`\n]+)`/g, (_m, code: string) =>
      keep(
        `<code class="bg-gray-100 dark:bg-gray-800 px-1.5 py-0.5 rounded text-sm">${code}</code>`
      )
    )
    // Headers
    .replaceAll(/^### (.*$)/gim, '<h3 class="text-lg font-semibold mt-6 mb-2">$1</h3>')
    .replaceAll(/^## (.*$)/gim, '<h2 class="text-xl font-semibold mt-8 mb-3">$1</h2>')
    .replaceAll(/^# (.*$)/gim, '<h1 class="text-2xl font-bold mt-8 mb-4">$1</h1>')
    // Bold and italic
    .replaceAll(/\*\*\*(.*?)\*\*\*/g, '<strong><em>$1</em></strong>')
    .replaceAll(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
    .replaceAll(/\*(.*?)\*/g, '<em>$1</em>')
    // Images (must come before links)
    .replaceAll(/!\[([^\]]{0,500})\]\(([^)\s]{1,2000})\)/g, (m, alt: string, src: string) =>
      // A stashed code span is not an address: leave the text as it is.
      src.includes('\uE000') ? m : image(alt, src)
    )
    // Links
    .replaceAll(/\[([^\]]{1,500})\]\(([^)\s]{1,2000})\)/g, (m, label: string, href: string) =>
      href.includes('\uE000')
        ? m
        : `<a href="${quote(href)}" class="text-primary-600 dark:text-primary-400 hover:underline" target="_blank" rel="noopener">${label}</a>`
    )
    // Blockquotes
    .replaceAll(
      /^&gt; (.*$)/gim,
      '<blockquote class="border-l-4 border-gray-300 dark:border-gray-600 pl-4 italic my-4">$1</blockquote>'
    )
    // Horizontal rules
    .replaceAll(/^---$/gim, '<hr class="my-8 border-gray-200 dark:border-gray-700" />')
    // Task lists (read-only checkboxes, sized explicitly so they are not tiny)
    .replaceAll(
      /^[*-] \[([ xX])\] (.*$)/gm,
      (_m, mark: string, text: string) =>
        `<li class="ml-4 list-none"><input type="checkbox" disabled${mark === ' ' ? '' : ' checked'} class="inline-block align-middle w-4 h-4 mr-2" /> ${text}</li>`
    )
    // Unordered lists
    .replaceAll(/^\* (.*$)/gim, '<li class="ml-4">$1</li>')
    .replaceAll(/^- (.*$)/gim, '<li class="ml-4">$1</li>')
    // Line breaks
    .replaceAll('\n\n', '</p><p class="my-4">')
    .replaceAll('\n', '<br />');

  const restored = html.replaceAll(
    /\uE000(\d+)\uE000/g,
    (_m, i: string) => stash[Number(i)] as string
  );
  return `<p class="my-4">${restored}</p>`;
}

export function MarkdownPreview({
  url,
  filename,
  contentType = '',
  onPgp,
  onGone,
}: MarkdownPreviewProps) {
  const body = useLoadBody(url, 'text', onGone);
  const rawContent = body.status === 'ready' ? body.data : null;
  useReportPgp(rawContent, onPgp);
  const content = useMemo(
    () => (rawContent ? DOMPurify.sanitize(parseMarkdown(rawContent)) : ''),
    [rawContent]
  );

  if (body.status === 'loading') return <PreviewLoading variant="bordered" />;
  if (body.status === 'failed') {
    return <GenericPreview filename={filename} contentType={contentType} reason={body.reason} />;
  }

  return (
    <PreviewContainer variant="bordered" className="p-8 max-h-[70vh] overflow-auto">
      <article
        className="prose dark:prose-invert max-w-none"
        dangerouslySetInnerHTML={{ __html: content }}
      />
    </PreviewContainer>
  );
}
