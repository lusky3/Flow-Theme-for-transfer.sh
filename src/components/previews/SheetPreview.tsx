import { useState, type Dispatch, type KeyboardEvent, type SetStateAction } from 'react';
import { MAX_SHEET_COLUMNS, MAX_SHEET_ROWS } from '../../lib/office/office';
import type { SheetData } from '../../lib/office/sheet';
import type { SheetReply } from '../../lib/office/sheetCodec';
import { readInWorker } from '../../lib/sheetRun';
import { DataTable } from './DataTable';
import { OfficeLoader, type OfficeViewProps } from './OfficeLoader';
import type { ViewerProps } from './registry';

const count = (n: number) => n.toLocaleString('en-US');

/** What is not shown of a sheet, in words, or null when the whole sheet is. */
export function sheetNote(sheet: SheetData): string | null {
  const parts: string[] = [];
  if (sheet.rowsAtLeast) {
    parts.push(`the first ${count(MAX_SHEET_ROWS)} of more than ${count(MAX_SHEET_ROWS)} rows`);
  } else if (sheet.totalRows > MAX_SHEET_ROWS) {
    parts.push(`the first ${count(MAX_SHEET_ROWS)} of ${count(sheet.totalRows)} rows`);
  }
  if (sheet.totalColumns > MAX_SHEET_COLUMNS) {
    parts.push(`the first ${count(MAX_SHEET_COLUMNS)} of ${count(sheet.totalColumns)} columns`);
  }
  return parts.length === 0
    ? null
    : `Showing ${parts.join(' and ')}. Download the file to see all of it.`;
}

const TAB =
  'shrink-0 px-3 py-1.5 text-sm font-medium rounded-t-md border-b-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500';

interface TabsProps {
  readonly sheets: readonly SheetData[];
  readonly active: number;
  readonly onSelect: Dispatch<SetStateAction<number>>;
}

/** The keys that move between tabs: the arrows, Home and End. */
function target(key: string, active: number, last: number): number | null {
  switch (key) {
    case 'ArrowRight':
      return active === last ? 0 : active + 1;
    case 'ArrowLeft':
      return active === 0 ? last : active - 1;
    case 'Home':
      return 0;
    case 'End':
      return last;
    default:
      return null;
  }
}

function Tabs({ sheets, active, onSelect }: TabsProps) {
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const next = target(event.key, active, sheets.length - 1);
    if (next === null) return;
    event.preventDefault();
    onSelect(next);
    document.getElementById(`sheet-tab-${next}`)?.focus();
  };
  return (
    <div role="tablist" aria-label="Sheets" className="flex gap-1 overflow-x-auto">
      {sheets.map((sheet, i) => (
        <button
          key={`${i}:${sheet.name}`}
          type="button"
          role="tab"
          id={`sheet-tab-${i}`}
          aria-selected={i === active}
          aria-controls="sheet-panel"
          tabIndex={i === active ? 0 : -1}
          onClick={() => {
            onSelect(i);
          }}
          onKeyDown={onKeyDown}
          className={`${TAB} ${
            i === active
              ? 'border-primary-600 text-primary-700 dark:text-primary-300'
              : 'border-transparent text-gray-600 dark:text-gray-300'
          }`}
        >
          {sheet.name || `Sheet ${i + 1}`}
        </button>
      ))}
    </div>
  );
}

type Loaded = Extract<SheetReply, { ok: true }>;

function SheetView({ result, filename }: OfficeViewProps<Loaded>) {
  const [active, setActive] = useState(0);
  const sheet = result.sheets.at(active);
  if (!sheet) {
    return <p className="text-sm text-gray-600 dark:text-gray-400">This workbook has no sheets.</p>;
  }
  const note = sheetNote(sheet);
  return (
    <div className="min-w-0 max-w-full space-y-2">
      <p className="text-sm text-gray-600 dark:text-gray-400">
        Simplified preview: most number formats and styles are not shown
      </p>
      <Tabs sheets={result.sheets} active={active} onSelect={setActive} />
      <div
        role="tabpanel"
        id="sheet-panel"
        aria-labelledby={`sheet-tab-${active}`}
        className="space-y-2"
      >
        {sheet.rows.length === 0 ? (
          <p className="text-sm text-gray-600 dark:text-gray-400">This sheet is empty.</p>
        ) : (
          <DataTable rows={sheet.rows} label={`Sheet ${sheet.name} of ${filename}`} />
        )}
        {note && <output className="block text-sm text-gray-600 dark:text-gray-400">{note}</output>}
      </div>
      {result.hiddenSheets > 0 && (
        <output className="block text-sm text-gray-600 dark:text-gray-400">
          {count(result.hiddenSheets)} hidden{' '}
          {result.hiddenSheets === 1 ? 'sheet is' : 'sheets are'} not shown.
        </output>
      )}
      {result.skippedSheets > 0 && (
        <output className="block text-sm text-gray-600 dark:text-gray-400">
          {count(result.skippedSheets)} more sheets are not shown. Download the file to see them.
        </output>
      )}
    </div>
  );
}

/** An `.xlsx` file as one tab per sheet, each a table; only the open tab is on the page. */
export function SheetPreview(props: ViewerProps) {
  return <OfficeLoader {...props} format="sheet" run={readInWorker} view={SheetView} />;
}
