import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { UploadZone } from './UploadZone';

let uuid = 0;
vi.stubGlobal('crypto', { randomUUID: () => `opt-uuid-${++uuid}` });

class MockXHR {
  static last: MockXHR | null = null;
  open = vi.fn();
  send = vi.fn();
  setRequestHeader = vi.fn();
  upload = { addEventListener: vi.fn() };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  status = 200;
  responseText = 'https://transfer.sh/abc/a.txt';
  getResponseHeader = vi.fn().mockReturnValue(null);
  constructor() {
    MockXHR.last = this;
  }
}

function dropZone(): HTMLElement {
  return screen.getByRole('button', { name: /Upload files by dropping/ });
}

function optionsPanel(): HTMLDetailsElement {
  const el = screen.getByText('Options').closest('details');
  if (!el) throw new Error('no options panel');
  return el;
}

function drop(name = 'a.txt') {
  act(() => {
    fireEvent.drop(dropZone(), { dataTransfer: { files: [new File(['x'], name)] } });
  });
}

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe('upload options', () => {
  beforeEach(() => {
    MockXHR.last = null;
    vi.stubGlobal('XMLHttpRequest', MockXHR);
  });

  it('is closed by default and holds both fields', () => {
    render(<UploadZone />);
    const details = optionsPanel();
    expect(details.open).toBe(false);
    expect(screen.getByLabelText('Expires after (days)')).toHaveValue('');
    expect(screen.getByLabelText('Maximum downloads')).toHaveValue('');
  });

  it('sends no limit headers when empty', async () => {
    render(<UploadZone />);
    drop();
    expect(MockXHR.last?.setRequestHeader).not.toHaveBeenCalled();
    expect(screen.getByText('No expiry or download limit set')).toBeInTheDocument();
  });

  it('sends Max-Days and Max-Downloads and shows them in the list', async () => {
    render(<UploadZone />);
    type('Expires after (days)', '7');
    type('Maximum downloads', ' 1 ');
    drop();
    const calls = MockXHR.last?.setRequestHeader.mock.calls;
    expect(calls).toEqual([
      ['Max-Days', '7'],
      ['Max-Downloads', '1'],
    ]);
    expect(screen.getByText('Expires after 7 days, up to 1 download')).toBeInTheDocument();
  });

  it('applies options only to files added after they are set', async () => {
    render(<UploadZone />);
    drop('first.txt');
    type('Maximum downloads', '5');
    drop('second.txt');
    expect(screen.getByText('No expiry or download limit set')).toBeInTheDocument();
    expect(screen.getByText('Up to 5 downloads')).toBeInTheDocument();
  });

  it.each(['0', '-1', '1.5', '1e3', 'abc', '36501'])(
    'rejects %s with a visible error and uploads nothing',
    async (bad) => {
      render(<UploadZone />);
      type('Expires after (days)', bad);
      const input = screen.getByLabelText('Expires after (days)');
      expect(input).toHaveAttribute('aria-invalid', 'true');
      expect(screen.getByText(/Days must be a whole number/)).toBeInTheDocument();
      drop();
      expect(MockXHR.last).toBeNull();
      expect(screen.getByRole('alert')).toHaveTextContent('Nothing was uploaded');
      expect(optionsPanel().open).toBe(true);
    }
  );

  it.each(['Expires after (days)', 'Maximum downloads'])(
    'rejects spaces only in %s and uploads nothing',
    (label) => {
      render(<UploadZone />);
      type(label, '   ');
      expect(screen.getByLabelText(label)).toHaveAttribute('aria-invalid', 'true');
      drop();
      expect(MockXHR.last).toBeNull();
      expect(screen.getByRole('alert')).toHaveTextContent('Nothing was uploaded');
    }
  );

  it('uploads again once the error is fixed', async () => {
    render(<UploadZone />);
    type('Maximum downloads', '0');
    drop();
    type('Maximum downloads', '2');
    expect(screen.queryByRole('alert')).toBeNull();
    drop();
    expect(MockXHR.last?.setRequestHeader).toHaveBeenCalledWith('Max-Downloads', '2');
  });
});
