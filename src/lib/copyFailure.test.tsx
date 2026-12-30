import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';
import { DownloadPage } from '../pages/Download';
import { CopyableCode } from '../components/Terminal';
import { CodePreview } from '../components/previews/CodePreview';
import { UploadZone } from '../components/UploadZone';
import { copyText } from './clipboard';
import { createId } from './id';
import {
  toDirectDownloadUrl,
  resolveDownloadUrl,
  resolvePreviewKind,
  getExtension,
} from './preview';
import type { DownloadConfig } from '../types/config';

function breakClipboard() {
  Object.assign(navigator, { clipboard: undefined });
  document.execCommand = vi.fn().mockReturnValue(false);
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('copy buttons when no copy method works', () => {
  it('download page does not claim success', async () => {
    window.__CONFIG__ = {
      webAddress: 'https://h/',
      hostname: 'h',
      filename: 'x.bin',
      contentType: 'application/octet-stream',
      contentLength: '1',
      downloadUrl: 'https://h/t/x.bin',
    } as DownloadConfig;
    breakClipboard();
    render(<DownloadPage />);
    await act(async () => {
      fireEvent.click(screen.getByText('Copy Link'));
    });
    expect(screen.queryByText('Copied!')).not.toBeInTheDocument();
  });

  it('terminal does not claim success', async () => {
    breakClipboard();
    render(<CopyableCode code="x" />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button'));
    });
    expect(document.execCommand).toHaveBeenCalledWith('copy');
  });

  it('code preview does not claim success', async () => {
    vi.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      text: () => Promise.resolve('const x = 1;'),
    } as Response);
    breakClipboard();
    render(<CodePreview url="https://h/a.js" filename="a.js" />);
    const btn = await screen.findByTitle('Copy code');
    await act(async () => {
      fireEvent.click(btn);
    });
    expect(document.execCommand).toHaveBeenCalledWith('copy');
  });

  it('upload zone copy button works without crypto.randomUUID and clipboard', async () => {
    vi.stubGlobal('crypto', { getRandomValues: (a: Uint8Array) => a.fill(1) });
    breakClipboard();
    class XHR {
      open = vi.fn();
      send = vi.fn(function (this: XHR) {
        this.status = 200;
        this.responseText = 'https://h/tok/a.txt';
        setTimeout(() => this.onload?.());
      });
      upload = { addEventListener: vi.fn() };
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      status = 0;
      responseText = '';
      getResponseHeader = vi.fn().mockReturnValue('https://h/tok/a.txt/DELTOKEN');
    }
    vi.stubGlobal('XMLHttpRequest', XHR);
    const { container } = render(<UploadZone />);
    const input = container.querySelector('input[type=file]') as HTMLInputElement;
    await act(async () => {
      fireEvent.change(input, { target: { files: [new File(['x'], 'a#b.txt')] } });
    });
    const copy = await screen.findByRole('button', { name: 'Copy link' });
    await act(async () => {
      fireEvent.click(copy);
    });
    await waitFor(() => expect(document.execCommand).toHaveBeenCalledWith('copy'));
    expect(screen.queryByRole('button', { name: 'Copied!' })).not.toBeInTheDocument();
  });
});

describe('lib edge cases', () => {
  it('handles empty names and content types', () => {
    expect(getExtension('')).toBe('');
    expect(
      resolvePreviewKind({
        filename: undefined as unknown as string,
        contentType: undefined as unknown as string,
      })
    ).toBe('generic');
    expect(resolvePreviewKind({ filename: 'x.PY', contentType: '' })).toBe('code');
  });

  it('resolveDownloadUrl without a location falls back', () => {
    vi.stubGlobal('location', undefined);
    expect(resolveDownloadUrl({ filename: 'x', downloadUrl: 'https://h/x' })).toBe('https://h/x');
  });

  it('copyText returns false without a document', async () => {
    breakClipboard();
    const exec = document.execCommand;
    document.execCommand = vi.fn(() => {
      throw new Error('boom');
    });
    expect(await copyText('x')).toBe(false);
    document.execCommand = exec;
  });

  it('createId uses randomUUID when present', () => {
    vi.stubGlobal('crypto', { randomUUID: () => 'uuid' });
    expect(createId()).toBe('uuid');
  });

  it('resolveDownloadUrl survives a malformed escape', () => {
    window.history.pushState({}, '', '/tok/%E0%A4%A');
    expect(resolveDownloadUrl({ filename: 'x', downloadUrl: 'https://h/x' })).toBe('https://h/x');
  });

  it('getExtension and structured-syntax types', () => {
    expect(getExtension('Makefile')).toBe('makefile');
    expect(getExtension('a/b.TXT')).toBe('txt');
    expect(resolvePreviewKind({ filename: 'x', contentType: 'application/ld+json' })).toBe('code');
    expect(
      resolvePreviewKind({ filename: 'x', contentType: 'application/zip', previewType: 'sandbox' })
    ).toBe('generic');
  });
});

describe('toDirectDownloadUrl', () => {
  it('inserts /download/ before the token and name, keeping any prefix', () => {
    expect(toDirectDownloadUrl('/abc/f.txt')).toBe('/download/abc/f.txt');
    expect(toDirectDownloadUrl('/ts/abc/f.txt')).toBe('/ts/download/abc/f.txt');
    expect(toDirectDownloadUrl('https://h/abc/f%20x.txt')).toBe('https://h/download/abc/f%20x.txt');
    expect(toDirectDownloadUrl('oops')).toBe('oops');
  });
});
