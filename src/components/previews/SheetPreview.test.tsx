import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { OfficeError } from '../../lib/office/office';

const run = vi.hoisted(() => ({ readInWorker: vi.fn() }));
vi.mock('../../lib/sheetRun', () => run);

const { SheetPreview, sheetNote } = await import('./SheetPreview');

const props = {
  url: 'https://example.com/a.xlsx',
  filename: 'a.xlsx',
  contentType: 'application/x',
};
const sheet = (name: string, rows: string[][], extra = {}) => ({
  name,
  rows,
  totalRows: rows.length,
  rowsAtLeast: false,
  totalColumns: Math.max(0, ...rows.map((r) => r.length)),
  ...extra,
});
const BOOK = {
  ok: true,
  skippedSheets: 0,
  hiddenSheets: 0,
  sheets: [
    sheet('First', [
      ['h1', 'h2'],
      ['a', 'b'],
    ]),
    sheet('Second', [['x'], ['y']]),
    sheet('Empty', []),
  ],
};

function serve(body: Uint8Array | { status: number }) {
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValue(
        body instanceof Uint8Array
          ? { ok: true, status: 200, arrayBuffer: () => Promise.resolve(body.buffer) }
          : { ok: false, status: body.status }
      )
  );
}

beforeEach(() => {
  run.readInWorker.mockReset();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('SheetPreview', () => {
  it('shows one tab per sheet and only the open one in the page', async () => {
    run.readInWorker.mockResolvedValue(BOOK);
    serve(new Uint8Array([1]));
    render(<SheetPreview {...props} />);
    const tabs = await screen.findAllByRole('tab');
    expect(tabs.map((tab) => tab.textContent)).toEqual(['First', 'Second', 'Empty']);
    expect(screen.getByRole('columnheader', { name: 'h1' })).toBeInTheDocument();
    expect(screen.getAllByRole('table')).toHaveLength(1);
    expect(screen.queryByText('y')).toBeNull();
    fireEvent.click(tabs[1]);
    expect(screen.getByRole('columnheader', { name: 'x' })).toBeInTheDocument();
    expect(screen.queryByText('h1')).toBeNull();
    expect(screen.getAllByRole('table')).toHaveLength(1);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('says above the sheet that number formats and styles are not shown', async () => {
    run.readInWorker.mockResolvedValue(BOOK);
    serve(new Uint8Array([1]));
    render(<SheetPreview {...props} />);
    await screen.findAllByRole('tab');
    expect(
      screen.getByText('Simplified preview: most number formats and styles are not shown')
    ).toBeInTheDocument();
  });

  it('moves between tabs with the arrow keys, Home and End', async () => {
    run.readInWorker.mockResolvedValue(BOOK);
    serve(new Uint8Array([1]));
    render(<SheetPreview {...props} />);
    const [first, second, third] = await screen.findAllByRole('tab');
    expect(first).toHaveAttribute('aria-selected', 'true');
    expect(first).toHaveAttribute('tabindex', '0');
    expect(second).toHaveAttribute('tabindex', '-1');
    fireEvent.keyDown(first, { key: 'ArrowRight' });
    expect(second).toHaveAttribute('aria-selected', 'true');
    expect(second).toHaveFocus();
    fireEvent.keyDown(second, { key: 'End' });
    expect(third).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(third, { key: 'ArrowRight' });
    expect(first).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(first, { key: 'ArrowLeft' });
    expect(third).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(third, { key: 'Home' });
    expect(first).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(first, { key: 'x' });
    expect(first).toHaveAttribute('aria-selected', 'true');
  });

  it('connects each tab to the panel that it opens', async () => {
    run.readInWorker.mockResolvedValue(BOOK);
    serve(new Uint8Array([1]));
    render(<SheetPreview {...props} />);
    const panel = await screen.findByRole('tabpanel');
    expect(panel).toHaveAttribute('aria-labelledby', 'sheet-tab-0');
    expect(screen.getByRole('tab', { name: 'First' })).toHaveAttribute('aria-controls', panel.id);
  });

  it('says a sheet is empty', async () => {
    run.readInWorker.mockResolvedValue(BOOK);
    serve(new Uint8Array([1]));
    render(<SheetPreview {...props} />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Empty' }));
    expect(screen.getByText('This sheet is empty.')).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('says when there are more rows, columns or sheets', async () => {
    run.readInWorker.mockResolvedValue({
      ok: true,
      skippedSheets: 4,
      hiddenSheets: 0,
      sheets: [sheet('Big', [['a']], { totalRows: 100_000, totalColumns: 250 })],
    });
    serve(new Uint8Array([1]));
    render(<SheetPreview {...props} />);
    const notes = await screen.findAllByRole('status');
    expect(notes[0]).toHaveTextContent(
      'Showing the first 1,000 of 100,000 rows and the first 100 of 250 columns. Download the file to see all of it.'
    );
    expect(notes[1]).toHaveTextContent(
      '4 more sheets are not shown. Download the file to see them.'
    );
  });

  it('says how many hidden sheets are not shown', async () => {
    run.readInWorker.mockResolvedValue({
      ok: true,
      skippedSheets: 0,
      hiddenSheets: 2,
      sheets: [sheet('Open', [['a']])],
    });
    serve(new Uint8Array([1]));
    render(<SheetPreview {...props} />);
    expect(await screen.findByText('2 hidden sheets are not shown.')).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Secret' })).toBeNull();
  });

  it('says it in the singular for one hidden sheet', async () => {
    run.readInWorker.mockResolvedValue({
      ok: true,
      skippedSheets: 0,
      hiddenSheets: 1,
      sheets: [sheet('Open', [['a']])],
    });
    serve(new Uint8Array([1]));
    render(<SheetPreview {...props} />);
    expect(await screen.findByText('1 hidden sheet is not shown.')).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Secret' })).toBeNull();
  });

  it('names a tab without a name by its place', async () => {
    run.readInWorker.mockResolvedValue({
      ok: true,
      skippedSheets: 0,
      hiddenSheets: 0,
      sheets: [sheet('', [['a']])],
    });
    serve(new Uint8Array([1]));
    render(<SheetPreview {...props} />);
    expect(await screen.findByRole('tab', { name: 'Sheet 1' })).toBeInTheDocument();
  });

  it('says a workbook has no sheets', async () => {
    run.readInWorker.mockResolvedValue({ ok: true, skippedSheets: 0, hiddenSheets: 0, sheets: [] });
    serve(new Uint8Array([1]));
    render(<SheetPreview {...props} />);
    expect(await screen.findByText('This workbook has no sheets.')).toBeInTheDocument();
  });

  it('shows the card with the reason when the file fails, and when it is too large', async () => {
    run.readInWorker.mockRejectedValue(new OfficeError('password'));
    serve(new Uint8Array([1]));
    render(<SheetPreview {...props} />);
    expect(await screen.findByText(/protected with a password/)).toBeInTheDocument();
    cleanup();
    serve(new Uint8Array(10 * 1024 * 1024 + 1));
    render(<SheetPreview {...props} />);
    expect(await screen.findByText(/larger than 10 MB/)).toBeInTheDocument();
  });

  it('does not blame the file for a failed request', async () => {
    serve({ status: 500 });
    render(<SheetPreview {...props} />);
    expect(await screen.findByText(/Preview not available/)).toBeInTheDocument();
    expect(screen.queryByText(/damaged/)).toBeNull();
    expect(run.readInWorker).not.toHaveBeenCalled();
  });
});

describe('sheetNote', () => {
  it('says "more than 1,000 rows" for a large sheet that does not state its size', () => {
    expect(sheetNote(sheet('a', [['x']], { totalRows: 1001, rowsAtLeast: true }))).toBe(
      'Showing the first 1,000 of more than 1,000 rows. Download the file to see all of it.'
    );
  });

  it('is null for a sheet that is shown whole', () => {
    expect(sheetNote(sheet('a', [['x']]))).toBeNull();
    expect(sheetNote(sheet('a', [['x']], { totalRows: 1001 }))).toBe(
      'Showing the first 1,000 of 1,001 rows. Download the file to see all of it.'
    );
  });
});
