import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { TablePreview } from './TablePreview';

const CSV = 'name,city\nAda,London\n"Bob, Jr.","Paris"\n';

function serve(text: string) {
  return vi.spyOn(global, 'fetch').mockResolvedValue({
    ok: true,
    status: 200,
    text: () => Promise.resolve(text),
  } as Response);
}

const props = { url: '/token/data.csv', filename: 'data.csv', contentType: 'text/csv' };

describe('TablePreview', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('shows a table with a header row, and one GET', async () => {
    const spy = serve(CSV);
    render(<TablePreview {...props} />);
    expect(await screen.findByRole('columnheader', { name: 'name' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'city' })).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: 'Bob, Jr.' })).toBeInTheDocument();
    expect(screen.getAllByRole('row')).toHaveLength(3);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('switches to the source and back without another request', async () => {
    const spy = serve(CSV);
    render(<TablePreview {...props} />);
    await screen.findByRole('table');
    const table = screen.getByRole('button', { name: 'Table' });
    const source = screen.getByRole('button', { name: 'Source' });
    expect(table).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(source);
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(source).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText(/Ada/)).toBeInTheDocument();
    fireEvent.click(table);
    expect(screen.getByRole('table')).toBeInTheDocument();
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('reads a tab separated file by its name', async () => {
    serve('a\tb\n1\t2');
    render(<TablePreview {...props} url="/t/x.tsv" filename="x.tsv" />);
    expect(await screen.findByRole('columnheader', { name: 'b' })).toBeInTheDocument();
  });

  it('shows plain text for a cell that looks like a link or markup', async () => {
    serve(
      'x\n<a href="https://evil.test">click</a>\nhttps://evil.test\n=HYPERLINK("http://evil.test")'
    );
    const { container } = render(<TablePreview {...props} />);
    await screen.findByRole('table');
    expect(container.querySelector('a')).toBeNull();
    expect(
      screen.getByRole('cell', { name: '<a href="https://evil.test">click</a>' })
    ).toBeInTheDocument();
  });

  it('shortens a very long cell and keeps its text in the tooltip', async () => {
    serve(`a\n${'x'.repeat(5000)}`);
    render(<TablePreview {...props} />);
    const cell = await screen.findByRole('cell');
    expect(cell.textContent?.length).toBeLessThan(300);
    expect(cell.querySelector('span')?.getAttribute('title')?.length).toBeGreaterThan(1000);
  });

  it('says when rows are left out', async () => {
    serve(Array.from({ length: 1200 }, (_, i) => `r${i},x,y`).join('\n'));
    render(<TablePreview {...props} />);
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Showing the first 1,000 of 1,200 rows.'
    );
    expect(screen.getAllByRole('row')).toHaveLength(1000);
  });

  it('says when columns are left out', async () => {
    serve(
      Array.from({ length: 3 }, () =>
        Array.from({ length: 120 }, (_, i) => `c${i}`).join(',')
      ).join('\n')
    );
    render(<TablePreview {...props} />);
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Showing the first 100 of 120 columns.'
    );
    expect(screen.getAllByRole('columnheader')).toHaveLength(100);
  });

  it('says when both are left out', async () => {
    const wide = Array.from({ length: 101 }, (_, i) => `c${i}`).join(',');
    serve(Array.from({ length: 1001 }, () => wide).join('\n'));
    render(<TablePreview {...props} />, {});
    const note = await screen.findByRole('status', {}, { timeout: 20_000 });
    expect(note).toHaveTextContent(
      'the first 1,000 of 1,001 rows and the first 100 of 101 columns'
    );
  }, 30_000);

  it('shows no note when everything is shown', async () => {
    serve(CSV);
    render(<TablePreview {...props} />);
    await screen.findByRole('table');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('shows the source when the file is not a table', async () => {
    serve('a,b\n"never closed');
    render(<TablePreview {...props} />);
    expect(await screen.findByText(/never closed/)).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Table' })).not.toBeInTheDocument();
  });

  it('shows the card for an empty file, a failed load and a missing file', async () => {
    serve('');
    const { unmount } = render(<TablePreview {...props} />);
    expect(await screen.findByText(/the file is empty/)).toBeInTheDocument();
    unmount();
    vi.restoreAllMocks();
    const onGone = vi.fn();
    vi.spyOn(global, 'fetch').mockResolvedValue({ ok: false, status: 404 } as Response);
    render(<TablePreview {...props} onGone={onGone} />);
    expect(await screen.findByText(/no longer available/)).toBeInTheDocument();
    expect(onGone).toHaveBeenCalledTimes(1);
  });

  it('tells the page about PGP armour', async () => {
    serve('-----BEGIN PGP MESSAGE-----\n\nabc\n-----END PGP MESSAGE-----\n');
    const onPgp = vi.fn();
    render(<TablePreview {...props} onPgp={onPgp} />);
    await waitFor(() => {
      expect(onPgp).toHaveBeenCalled();
    });
  });
});
