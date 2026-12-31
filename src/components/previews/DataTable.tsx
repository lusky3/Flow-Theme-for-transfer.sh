import { shorten } from '../../lib/table';

/** Longest cell shown whole: a longer one is cut, and its full text is in the tooltip. */
export const MAX_CELL_CHARS = 200;
const MAX_TITLE_CHARS = 2000;

interface DataTableProps {
  /** The first row is the header. */
  readonly rows: readonly (readonly string[])[];
  /** Name of the table for a screen reader. */
  readonly label: string;
}

/** The text of a cell, cut when it is long; only then does it need an element to hold the full text. */
function Cell({ text }: { readonly text: string }) {
  const short = shorten(text, MAX_CELL_CHARS);
  if (short === text) return <>{text}</>;
  return <span title={shorten(text, MAX_TITLE_CHARS)}>{short}</span>;
}

/** Cell `i` of a row, which may be shorter than the table is wide. */
const cellAt = (row: readonly string[], i: number) => row.at(i) ?? '';

/**
 * Rows of text as a table with a header that stays in view while the body scrolls. It scrolls
 * inside its own box and never makes the page wider. Every cell is plain text: nothing in it is a
 * link or markup. Rows may be of different lengths.
 */
export function DataTable({ rows, label }: DataTableProps) {
  const [header = [], ...body] = rows;
  const width = Math.max(0, ...rows.map((row) => row.length));
  const columns = Array.from({ length: width }, (_, i) => i);
  return (
    <section
      aria-label={label}
      // keyboard users scroll a box that has nothing focusable in it with the arrow keys
      // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex
      tabIndex={0}
      className="w-full min-w-0 max-w-full max-h-[70vh] overflow-auto rounded-lg border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
    >
      <table className="w-max min-w-full border-collapse text-sm text-left text-gray-900 dark:text-gray-100">
        <thead>
          <tr>
            {columns.map((i) => (
              <th
                key={`h${i}`}
                scope="col"
                className="sticky top-0 z-10 max-w-[20rem] whitespace-nowrap px-3 py-2 font-semibold bg-gray-100 dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700"
              >
                <Cell text={cellAt(header, i)} />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {body.map((row, r) => (
            <tr key={`r${r}`} className="odd:bg-gray-50 dark:odd:bg-gray-950/40">
              {columns.map((i) => (
                <td
                  key={`c${r}-${i}`}
                  className="max-w-[20rem] whitespace-nowrap overflow-hidden text-ellipsis px-3 py-1.5 border-b border-gray-100 dark:border-gray-800"
                >
                  <Cell text={cellAt(row, i)} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
