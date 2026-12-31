import { useMemo, useState, type Dispatch, type SetStateAction } from 'react';
import { useLoadBody } from '../../hooks/useLoadBody';
import { useReportPgp } from '../../hooks/useReportPgp';
import { MAX_COLUMNS, MAX_ROWS, parseTable, type TableData } from '../../lib/table';
import { getExtension } from '../../lib/preview';
import { CodeView } from './CodePreview';
import { DataTable } from './DataTable';
import { GenericPreview } from './GenericPreview';
import { PreviewLoading } from './PreviewContainer';
import type { ViewerProps } from './registry';

type View = 'table' | 'source';

const count = (n: number) => n.toLocaleString('en-US');

/** What is not shown, in words, or null when the whole table is. */
export function cutNote(table: TableData): string | null {
  const parts: string[] = [];
  if (table.totalRows > MAX_ROWS) {
    parts.push(`the first ${count(MAX_ROWS)} of ${count(table.totalRows)} rows`);
  }
  if (table.totalColumns > MAX_COLUMNS) {
    parts.push(`the first ${count(MAX_COLUMNS)} of ${count(table.totalColumns)} columns`);
  }
  return parts.length === 0
    ? null
    : `Showing ${parts.join(' and ')}. Download the file to see all of it.`;
}

interface SwitchProps {
  readonly view: View;
  readonly onChange: Dispatch<SetStateAction<View>>;
}

const BUTTON =
  'px-3 py-1 text-sm font-medium rounded-md focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500';

/** Table or Source: two buttons, one of them pressed. */
function ViewSwitch({ view, onChange }: SwitchProps) {
  const button = (value: View, text: string) => (
    <button
      type="button"
      aria-pressed={view === value}
      onClick={() => {
        onChange(value);
      }}
      className={`${BUTTON} ${
        view === value
          ? 'bg-primary-600 text-white'
          : 'bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-200'
      }`}
    >
      {text}
    </button>
  );
  return (
    <fieldset className="inline-flex gap-1">
      <legend className="sr-only">View</legend>
      {button('table', 'Table')}
      {button('source', 'Source')}
    </fieldset>
  );
}

interface TableViewProps {
  readonly text: string;
  readonly table: TableData | null;
  readonly filename: string;
}

/** The loaded text as a table, or as source when it is not one; switching never loads it again. */
export function TableView({ text, table, filename }: TableViewProps) {
  const [view, setView] = useState<View>('table');
  if (!table) return <CodeView code={text} filename={filename} />;
  const note = cutNote(table);
  return (
    <div className="min-w-0 max-w-full space-y-2">
      <ViewSwitch view={view} onChange={setView} />
      {view === 'table' ? (
        <DataTable rows={table.rows} label={`Table of ${filename}`} />
      ) : (
        <CodeView code={text} filename={filename} />
      )}
      {note && view === 'table' && (
        <output className="block text-sm text-gray-600 dark:text-gray-400">{note}</output>
      )}
    </div>
  );
}

/** A CSV or TSV file as a table with a fixed header, or as source when it does not parse. */
export function TablePreview({ url, filename, contentType, onPgp, onGone }: ViewerProps) {
  const body = useLoadBody(url, 'text', onGone);
  const text = body.status === 'ready' ? body.data : null;
  useReportPgp(text, onPgp);
  const table = useMemo(
    () => (text ? parseTable(text, getExtension(filename) === 'tsv' ? '\t' : ',') : null),
    [text, filename]
  );

  if (body.status === 'loading') return <PreviewLoading />;
  if (body.status === 'failed') {
    return <GenericPreview filename={filename} contentType={contentType} reason={body.reason} />;
  }
  if (!text)
    return (
      <GenericPreview filename={filename} contentType={contentType} reason="the file is empty." />
    );
  return <TableView text={text} table={table} filename={filename} />;
}
