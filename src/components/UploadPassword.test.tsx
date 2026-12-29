import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { UploadZone } from './UploadZone';

let uuid = 0;
vi.stubGlobal('crypto', { randomUUID: () => `pw-uuid-${++uuid}` });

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

function lastXhr(): MockXHR {
  if (!MockXHR.last) throw new Error('no upload was started');
  return MockXHR.last;
}

async function drop(name = 'a.txt') {
  const zone = dropZone();
  act(() => {
    fireEvent.drop(zone, { dataTransfer: { files: [new File(['x'], name)] } });
  });
  await act(() => {
    MockXHR.last?.onload?.();
    return Promise.resolve();
  });
}

const setPassword = (v: string) =>
  fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: v } });

describe('upload password', () => {
  beforeEach(() => {
    MockXHR.last = null;
    localStorage.clear();
    sessionStorage.clear();
    vi.stubGlobal('XMLHttpRequest', MockXHR);
  });

  it('sends no password header when the field is empty', async () => {
    render(<UploadZone />);
    await drop();
    expect(MockXHR.last?.setRequestHeader).not.toHaveBeenCalled();
    expect(screen.queryByText(/Password protected/)).toBeNull();
  });

  it('sends the password as UTF-8 bytes, so a non-ASCII one reaches the server intact', async () => {
    render(<UploadZone />);
    setPassword('pässwörd🔑');
    await drop();
    const [name, value] = lastXhr().setRequestHeader.mock.calls[0] as [string, string];
    expect(name).toBe('X-Encrypt-Password');
    expect(Array.from(value, (c) => c.charCodeAt(0))).toEqual(
      Array.from(new TextEncoder().encode('pässwörd🔑'))
    );
  });

  it('hints in the link and the list, and never puts the password in the page or storage', async () => {
    render(<UploadZone />);
    setPassword('s3cret-value');
    await drop();
    const link = screen.getByRole('link', { name: 'a.txt' });
    expect(link).toHaveAttribute('href', 'https://transfer.sh/abc/a.txt#encrypted');
    expect(
      screen.getByText(/Password protected \(share the password separately\)/)
    ).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('s3cret-value');
    expect(link.getAttribute('href')).not.toContain('s3cret-value');
    expect(JSON.stringify({ ...localStorage })).not.toContain('s3cret-value');
    expect(JSON.stringify({ ...sessionStorage })).not.toContain('s3cret-value');
  });

  it.each([' leading', 'trailing ', 'tab\there'])('rejects %j and uploads nothing', async (bad) => {
    render(<UploadZone />);
    setPassword(bad);
    expect(screen.getByLabelText(/^Password/)).toHaveAttribute('aria-invalid', 'true');
    const zone = dropZone();
    await act(async () => {
      fireEvent.drop(zone, { dataTransfer: { files: [new File(['x'], 'a.txt')] } });
    });
    expect(MockXHR.last).toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent('Nothing was uploaded');
  });

  it('shows and hides the password', () => {
    render(<UploadZone />);
    const input = screen.getByLabelText(/^Password/);
    expect(input).toHaveAttribute('type', 'password');
    const toggle = screen.getByRole('button', { name: 'Show password' });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(toggle);
    expect(input).toHaveAttribute('type', 'text');
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
  });

  it('says honestly that the server sees the password, and warns on plain http', () => {
    render(<UploadZone />);
    expect(screen.getByText(/the server sees both the password and the file/)).toBeInTheDocument();
    expect(screen.getByText(/not using HTTPS/)).toBeInTheDocument();
  });

  it('labels the archive links when a password-protected file is included', async () => {
    render(<UploadZone />);
    setPassword('pw');
    await drop('one.txt');
    setPassword('');
    await drop('two.txt');
    expect(
      screen.getByText(/holds password-protected files as encrypted PGP text/)
    ).toBeInTheDocument();
  });
});
