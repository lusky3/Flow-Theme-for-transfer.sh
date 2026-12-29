import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { DownloadPage } from './Download';
import type { DownloadConfig } from '../types/config';

const ARMOR = '-----BEGIN PGP MESSAGE-----\n\nabc\n-----END PGP MESSAGE-----\n';

interface Server {
  remaining?: string;
  /** What a GET with the right password returns. */
  plain?: { body: string; type: string };
  password?: string;
  armor?: string;
}

function stub(s: Server = {}) {
  const gets: { headers: Headers }[] = [];
  const spy = vi.spyOn(global, 'fetch').mockImplementation((_input, init) => {
    if (init?.method === 'HEAD') {
      const headers = new Headers({ 'X-Remaining-Downloads': s.remaining ?? 'n/a' });
      return Promise.resolve({ ok: true, status: 200, headers } as Response);
    }
    const headers = new Headers(init?.headers);
    gets.push({ headers });
    const sent = headers.get('X-Decrypt-Password');
    if (sent === null) {
      return Promise.resolve({
        ok: true,
        status: 200,
        headers: new Headers({ 'Content-Type': 'text/plain' }),
        text: () => Promise.resolve(s.armor ?? ARMOR),
        arrayBuffer: () => Promise.resolve(new TextEncoder().encode(s.armor ?? ARMOR).buffer),
      } as Response);
    }
    // the stub receives the byte string and compares it with the expected UTF-8 bytes
    const expected = Array.from(new TextEncoder().encode(s.password ?? 'right'), (b) =>
      String.fromCodePoint(b)
    ).join('');
    if (sent !== expected || !s.plain) {
      return Promise.resolve({ ok: false, status: 500, headers: new Headers() } as Response);
    }
    return Promise.resolve({
      ok: true,
      status: 200,
      headers: new Headers({ 'Content-Type': s.plain.type }),
      blob: () => Promise.resolve(new Blob([s.plain!.body])),
    } as Response);
  });
  return { spy, gets };
}

function configure(over: Partial<DownloadConfig>) {
  window.__CONFIG__ = {
    webAddress: 'https://transfer.sh/',
    hostname: 'transfer.sh',
    filename: 'secret.txt',
    contentType: 'text/plain; charset=utf-8',
    contentLength: '300',
    downloadUrl: 'https://transfer.sh/abc/secret.txt',
    ...over,
  } as DownloadConfig;
}

const type = (v: string) =>
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: v } });

describe('download page for files with a password', () => {
  const original = window.__CONFIG__;
  let clicks: HTMLAnchorElement[];

  beforeEach(() => {
    clicks = [];
    configure({});
    globalThis.URL.createObjectURL = vi.fn(() => 'blob:mock');
    globalThis.URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement
    ) {
      clicks.push(this);
    });
  });

  afterEach(() => {
    window.__CONFIG__ = original;
    window.location.hash = '';
    vi.restoreAllMocks();
  });

  it('with the hint, asks for the password first and fetches nothing but HEAD', async () => {
    window.location.hash = '#encrypted';
    const { gets } = stub();
    render(<DownloadPage />);
    expect(
      await screen.findByRole('heading', { name: 'This file has a password' })
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Download encrypted file' })).toBeInTheDocument();
    expect(gets).toHaveLength(0);
  });

  it('treats the hint as untrusted: the visitor can dismiss it', async () => {
    window.location.hash = '#encrypted';
    stub();
    render(<DownloadPage />);
    fireEvent.click(await screen.findByRole('button', { name: /It is not: show it normally/ }));
    expect(screen.queryByRole('heading', { name: 'This file has a password' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Download' })).toBeInTheDocument();
  });

  it('offers "This file has a password" on text/plain files and not on others', async () => {
    stub();
    const { unmount } = render(<DownloadPage />);
    expect(
      await screen.findByRole('button', { name: 'This file has a password' })
    ).toBeInTheDocument();
    unmount();
    configure({ filename: 'a.png', contentType: 'image/png' });
    render(<DownloadPage />);
    await screen.findByRole('link', { name: 'Download' });
    expect(screen.queryByRole('button', { name: 'This file has a password' })).toBeNull();
  });

  it('detects PGP armour in a preview that was loaded anyway', async () => {
    stub();
    render(<DownloadPage />);
    expect(
      await screen.findByRole('heading', { name: 'This file has a password' })
    ).toBeInTheDocument();
  });

  it('decrypts with the right password, saves under the original name and previews it', async () => {
    window.location.hash = '#encrypted';
    const { gets } = stub({
      plain: { body: 'plain secret text', type: 'text/plain; charset=utf-8' },
    });
    render(<DownloadPage />);
    await screen.findByLabelText('Password');
    type('right');
    fireEvent.click(screen.getByRole('button', { name: 'Decrypt and download' }));
    await waitFor(() => expect(clicks).toHaveLength(1));
    expect(clicks[0].download).toBe('secret.txt');
    expect(gets).toHaveLength(1);
    expect(screen.queryByRole('heading', { name: 'This file has a password' })).toBeNull();
  });

  it('shows a clear message for a wrong password and keeps the form', async () => {
    window.location.hash = '#encrypted';
    stub({ plain: { body: 'x', type: 'text/plain' } });
    render(<DownloadPage />);
    await screen.findByLabelText('Password');
    type('wrong');
    fireEvent.click(screen.getByRole('button', { name: 'Decrypt and download' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Wrong password/);
    expect(clicks).toHaveLength(0);
    expect(screen.getByLabelText('Password')).toBeInTheDocument();
  });

  it('sends a non-ASCII password as UTF-8 bytes', async () => {
    window.location.hash = '#encrypted';
    const { gets } = stub({ password: 'pässwörd🔑', plain: { body: 'ok', type: 'text/plain' } });
    render(<DownloadPage />);
    await screen.findByLabelText('Password');
    type('pässwörd🔑');
    fireEvent.click(screen.getByRole('button', { name: 'Decrypt and download' }));
    await waitFor(() => expect(clicks).toHaveLength(1));
    expect(gets).toHaveLength(1);
  });

  it('rejects an invalid password without sending anything', async () => {
    window.location.hash = '#encrypted';
    const { gets } = stub();
    render(<DownloadPage />);
    await screen.findByLabelText('Password');
    type(' padded ');
    fireEvent.click(screen.getByRole('button', { name: 'Decrypt and download' }));
    expect(await screen.findByText(/cannot start or end with a space/)).toBeInTheDocument();
    expect(gets).toHaveLength(0);
  });

  it('warns before submitting that a wrong password uses up a download', async () => {
    window.location.hash = '#encrypted';
    stub({ remaining: '2' });
    render(<DownloadPage />);
    expect(
      await screen.findByText(/A wrong password still uses up one download/)
    ).toBeInTheDocument();
  });

  it('does not warn when the file is not limited', async () => {
    window.location.hash = '#encrypted';
    stub({ remaining: 'n/a' });
    render(<DownloadPage />);
    await screen.findByLabelText('Password');
    await waitFor(() => expect(screen.queryByText(/wrong password still uses/i)).toBeNull());
  });

  it('shows the curl command and no form above the size limit', async () => {
    window.location.hash = '#encrypted';
    configure({ contentLength: String(60 * 1024 * 1024) });
    stub();
    render(<DownloadPage />);
    expect(await screen.findByText(/too large to decrypt in the browser/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Password')).toBeNull();
    expect(
      screen.getByText(/curl -H "X-Decrypt-Password: \$PASSWORD" -o 'secret.txt'/)
    ).toBeInTheDocument();
  });

  it('never shows a decrypted HTML or SVG file as a page', async () => {
    window.location.hash = '#encrypted';
    configure({ filename: 'evil.svg' });
    stub({ plain: { body: '<svg onload="alert(1)"/>', type: 'image/svg+xml' } });
    const { container } = render(<DownloadPage />);
    await screen.findByLabelText('Password');
    type('right');
    fireEvent.click(screen.getByRole('button', { name: 'Decrypt and download' }));
    await waitFor(() => expect(clicks).toHaveLength(1));
    expect(container.querySelector('svg[onload], img, iframe, object, embed')).toBeNull();
  });
});
