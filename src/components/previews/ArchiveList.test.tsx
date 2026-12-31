import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { ArchiveEntry, ArchiveListing } from '../../lib/archive/types';
import { ArchiveList, summarize } from './ArchiveList';

/** Written as code points, so that this file has no hidden characters in it. */
const RLO = String.fromCodePoint(0x202e);
const BEL = String.fromCodePoint(7);

const entry = (over: Partial<ArchiveEntry>): ArchiveEntry => ({
  name: 'a.txt',
  size: 1536,
  date: '2024-05-17 13:45',
  kind: 'file',
  encrypted: false,
  ...over,
});

const listing = (entries: ArchiveEntry[], over: Partial<ArchiveListing> = {}): ArchiveListing => ({
  format: 'zip',
  entries,
  count: entries.length,
  totalSize: 1536,
  incomplete: false,
  ...over,
});

describe('ArchiveList', () => {
  it('shows names, sizes and dates with the totals', () => {
    render(<ArchiveList listing={listing([entry({})])} filename="a.zip" />);
    expect(screen.getByText('a.txt')).toBeInTheDocument();
    expect(screen.getAllByText('1.5 KB').length).toBeGreaterThan(0);
    expect(screen.getAllByText('2024-05-17 13:45')).toHaveLength(2);
    expect(screen.getByText(/1 entry, 1.5 KB when unpacked/)).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Name' })).toBeInTheDocument();
  });

  it('marks encrypted entries, unsafe paths, folders and links for everyone', () => {
    render(
      <ArchiveList
        listing={listing([
          entry({ name: 'secret.txt', encrypted: true }),
          entry({ name: '../evil.sh' }),
          entry({ name: 'dir/', kind: 'directory', size: 0 }),
          entry({ name: 'ln', kind: 'link', size: null, date: null }),
          entry({ name: 'dev', kind: 'other' }),
        ])}
        filename="a.zip"
      />
    );
    expect(screen.getByText('encrypted')).toBeInTheDocument();
    expect(screen.getByText('unsafe path')).toBeInTheDocument();
    expect(screen.getByText('Folder:')).toBeInTheDocument();
    expect(screen.getByText('Link:')).toBeInTheDocument();
    expect(screen.getByText('Special file:')).toBeInTheDocument();
  });

  it('shows a right-to-left override and control characters as code points, as plain text', () => {
    const { container } = render(
      <ArchiveList
        listing={listing([entry({ name: `doc${RLO}fdp.exe` }), entry({ name: `<b>x</b>${BEL}` })])}
        filename="a.zip"
      />
    );
    expect(screen.getByText('[U+202E]')).toBeInTheDocument();
    expect(screen.getByText('[U+0007]')).toBeInTheDocument();
    expect(container.querySelector('b')).toBeNull();
    expect(container.textContent).not.toContain(RLO);
  });

  it('says when a list is cut, and shows the note', () => {
    render(
      <ArchiveList
        listing={listing([entry({})], { count: 9000, incomplete: true, note: 'Only the first.' })}
        filename="a.tar"
      />
    );
    expect(screen.getByText(/At least 9,000 entries/)).toBeInTheDocument();
    expect(screen.getByText(/Showing the first 1\./)).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Only the first.');
  });

  it('summarizes a gzip file without a size', () => {
    expect(summarize(listing([entry({})], { format: 'gzip' }))).toBe(
      'A gzip file with one file inside.'
    );
  });
});
