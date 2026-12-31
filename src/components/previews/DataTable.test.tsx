import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { DataTable, MAX_CELL_CHARS } from './DataTable';

describe('DataTable', () => {
  it('shows the first row as the header and the rest as the body', () => {
    render(
      <DataTable
        label="Sheet"
        rows={[
          ['a', 'b'],
          ['1', '2'],
        ]}
      />
    );
    expect(screen.getByRole('region', { name: 'Sheet' })).toHaveAttribute('tabindex', '0');
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['a', 'b']);
    expect(screen.getAllByRole('cell').map((c) => c.textContent)).toEqual(['1', '2']);
  });

  it('fills rows that are shorter than the table is wide', () => {
    render(<DataTable label="Sheet" rows={[['a', 'b', 'c'], ['1'], ['1', '2', '3', '4']]} />);
    expect(screen.getAllByRole('columnheader')).toHaveLength(4);
    expect(screen.getAllByRole('row')[1].querySelectorAll('td')).toHaveLength(4);
  });

  it('shows nothing, and does not fail, for no rows', () => {
    render(<DataTable label="Sheet" rows={[]} />);
    expect(screen.queryAllByRole('columnheader')).toHaveLength(0);
  });

  it('cuts a long cell, and puts text in the tooltip only then', () => {
    render(
      <DataTable label="Sheet" rows={[['h'], ['short'], ['x'.repeat(MAX_CELL_CHARS + 50)]]} />
    );
    const [short, long] = screen.getAllByRole('cell');
    expect(short.querySelector('[title]')).toBeNull();
    expect(long.textContent).toHaveLength(MAX_CELL_CHARS + 1);
    expect(long.querySelector('[title]')?.getAttribute('title')).toHaveLength(MAX_CELL_CHARS + 50);
  });

  it('scrolls inside its own box and does not widen the page', () => {
    render(<DataTable label="Sheet" rows={[['a']]} />);
    const box = screen.getByRole('region');
    expect(box.className).toMatch(/overflow-auto/);
    expect(box.className).toMatch(/max-w-full/);
    expect(box.className).toMatch(/min-w-0/);
  });
});
