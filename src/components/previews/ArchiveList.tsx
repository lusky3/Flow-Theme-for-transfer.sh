import { FileText, Folder, Link2, Lock, TriangleAlert } from 'lucide-react';
import { formatBytes } from '../../lib/format';
import { isUnsafePath, splitName } from '../../lib/archive/names';
import type { ArchiveEntry, ArchiveListing } from '../../lib/archive/types';

/** A name as plain text; characters that are invisible or change how text reads are written as code points. */
function EntryName({ name }: { readonly name: string }) {
  return (
    <>
      {splitName(name).map((part, i) =>
        part.marked ? (
          // oxlint-disable-next-line react/no-array-index-key
          <mark key={i} className="rounded bg-amber-200 px-1 font-mono text-xs text-amber-900">
            {part.text}
          </mark>
        ) : (
          // oxlint-disable-next-line react/no-array-index-key
          <span key={i}>{part.text}</span>
        )
      )}
    </>
  );
}

function KindIcon({ kind }: { readonly kind: ArchiveEntry['kind'] }) {
  const className = 'w-4 h-4 shrink-0 text-gray-400';
  if (kind === 'directory') return <Folder className={className} aria-hidden="true" />;
  if (kind === 'link') return <Link2 className={className} aria-hidden="true" />;
  return <FileText className={className} aria-hidden="true" />;
}

const KIND_LABEL = new Map<ArchiveEntry['kind'], string>([
  ['directory', 'Folder'],
  ['link', 'Link'],
  ['other', 'Special file'],
]);

function EntryRow({ entry }: { readonly entry: ArchiveEntry }) {
  const label = KIND_LABEL.get(entry.kind);
  return (
    <tr className="border-b border-gray-200 dark:border-gray-800 align-top">
      <td className="px-3 py-2 min-w-0">
        <span className="flex items-start gap-2">
          <KindIcon kind={entry.kind} />
          <span className="break-all">
            {label && <span className="sr-only">{label}: </span>}
            <EntryName name={entry.name} />
            {entry.encrypted && (
              <span className="ml-2 inline-flex items-center gap-1 text-xs text-gray-500">
                <Lock className="w-3 h-3" aria-hidden="true" />
                encrypted
              </span>
            )}
            {isUnsafePath(entry.name) && (
              <span className="ml-2 inline-flex items-center gap-1 text-xs text-amber-700 dark:text-amber-400">
                <TriangleAlert className="w-3 h-3" aria-hidden="true" />
                unsafe path
              </span>
            )}
            {/* On a phone the date has no column of its own: it goes under the name. */}
            {entry.date && (
              <span className="block text-xs text-gray-500 dark:text-gray-400 tabular-nums sm:hidden">
                {entry.date}
              </span>
            )}
          </span>
        </span>
      </td>
      <td className="px-3 py-2 text-right tabular-nums text-gray-600 dark:text-gray-300 whitespace-nowrap">
        {entry.size === null ? '' : formatBytes(entry.size)}
      </td>
      <td className="hidden sm:table-cell px-3 py-2 text-gray-500 dark:text-gray-400 tabular-nums whitespace-nowrap">
        {entry.date ?? ''}
      </td>
    </tr>
  );
}

function plural(n: number, one: string, many: string): string {
  return `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
}

/** What the archive holds, in a sentence: the count, and the declared size when the archive gives one. */
export function summarize(listing: ArchiveListing): string {
  const count = plural(listing.count, 'entry', 'entries');
  const lead = listing.incomplete ? `At least ${count}` : count[0].toUpperCase() + count.slice(1);
  if (listing.format === 'gzip') return 'A gzip file with one file inside.';
  return `${lead}, ${formatBytes(listing.totalSize)} when unpacked (as the archive says).`;
}

interface ArchiveListProps {
  readonly listing: ArchiveListing;
  readonly filename: string;
}

/** The names, sizes and dates of what is in an archive, with its totals. */
export function ArchiveList({ listing, filename }: ArchiveListProps) {
  const shown = listing.entries.length;
  return (
    <div className="space-y-3">
      <p className="text-sm text-gray-700 dark:text-gray-300" aria-live="polite">
        {summarize(listing)}
        {shown < listing.count && ` Showing the first ${shown.toLocaleString('en-US')}.`}
      </p>
      {listing.note && (
        <output className="block text-sm text-amber-700 dark:text-amber-400">{listing.note}</output>
      )}
      {/* A scrollable area has to take focus for the keyboard to scroll it. */}
      {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions */}
      <section
        aria-label={`Contents of ${filename}`}
        // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex
        tabIndex={0}
        className="overflow-auto max-h-[70vh] rounded-lg bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 focus-visible:outline-2 focus-visible:outline-blue-500"
      >
        <table className="w-full table-fixed text-sm">
          <caption className="sr-only">Files in {filename}</caption>
          <colgroup>
            <col />
            <col className="w-24" />
            <col className="hidden sm:table-column w-44" />
          </colgroup>
          <thead className="sticky top-0 bg-gray-100 dark:bg-gray-800 text-xs uppercase text-gray-500">
            <tr>
              <th scope="col" className="px-3 py-2 text-left font-medium">
                Name
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                Size
              </th>
              <th scope="col" className="hidden sm:table-cell px-3 py-2 text-left font-medium">
                Modified
              </th>
            </tr>
          </thead>
          <tbody>
            {listing.entries.map((entry, i) => (
              // oxlint-disable-next-line react/no-array-index-key
              <EntryRow key={i} entry={entry} />
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
