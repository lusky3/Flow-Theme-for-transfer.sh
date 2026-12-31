import { useMemo } from 'react';
import { MAX_DOC_CHARS, MAX_DOC_ELEMENTS } from '../../lib/office/office';
import { cleanWordHtml } from '../../lib/office/wordHtml';
import type { WordResult } from '../../lib/office/wordCodec';
import { convertInWorker } from '../../lib/wordRun';
import { OfficeLoader, type OfficeViewProps } from './OfficeLoader';
import { PreviewContainer } from './PreviewContainer';
import type { ViewerProps } from './registry';

const count = (n: number) => n.toLocaleString('en-US');

/** What is not shown, in words, or null when the whole document is. */
export function wordNote(result: WordResult): string | null {
  const parts: string[] = [];
  if (result.byElements) {
    parts.push(
      `only the first part is shown, because the document has more than ${count(MAX_DOC_ELEMENTS)} elements (paragraphs, table cells and the like)`
    );
  } else if (result.cut) {
    parts.push(
      `only the first ${count(MAX_DOC_CHARS)} of ${count(result.chars)} characters are shown`
    );
  }
  if (result.skippedImages > 0) {
    parts.push(`${count(result.skippedImages)} pictures are left out`);
  }
  return parts.length === 0
    ? null
    : `${parts.join(' and ')}. Download the file to see all of it.`.replace(/^./, (c) =>
        c.toUpperCase()
      );
}

function WordView({ result, filename }: OfficeViewProps<WordResult>) {
  const html = useMemo(() => cleanWordHtml(result.html), [result.html]);
  const note = wordNote(result);
  return (
    <div className="min-w-0 max-w-full space-y-2">
      <p className="text-sm text-gray-600 dark:text-gray-400">
        Simplified preview: layout and fonts may differ
      </p>
      <PreviewContainer variant="bordered" className="max-h-[70vh] overflow-auto">
        <article
          aria-label={`Text of ${filename}`}
          // keyboard users scroll a box that has nothing focusable in it with the arrow keys
          // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex
          tabIndex={0}
          className="prose dark:prose-invert max-w-none min-w-0 break-words p-4 sm:p-8 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 [&_img]:max-w-full [&_img]:h-auto [&_table]:block [&_table]:overflow-x-auto"
          dangerouslySetInnerHTML={{ __html: html }}
        />
      </PreviewContainer>
      {note && <output className="block text-sm text-gray-600 dark:text-gray-400">{note}</output>}
    </div>
  );
}

/** A `.docx` file as simple HTML: headings, lists, tables and pictures, cleaned before it is shown. */
export function WordPreview(props: ViewerProps) {
  return <OfficeLoader {...props} format="word" run={convertInWorker} view={WordView} />;
}
