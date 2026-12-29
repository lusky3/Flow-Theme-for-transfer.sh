import { describe, it, expect, vi, afterEach } from 'vitest';
import { copyText } from './clipboard';
import { createId } from './id';
import { resolvePreviewKind, resolveDownloadUrl, shouldSniffText, looksLikeText } from './preview';
import { encodeFileName } from '../components/UploadZone';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('createId', () => {
  it('works without crypto.randomUUID (insecure context)', () => {
    vi.stubGlobal('crypto', { getRandomValues: (a: Uint8Array) => a.fill(7) });
    expect(createId()).toBe('07'.repeat(16));
  });
  it('works without any crypto', () => {
    vi.stubGlobal('crypto', undefined);
    expect(createId()).toMatch(/\w+-\w+/);
  });
});

describe('copyText', () => {
  it('uses navigator.clipboard when available', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    expect(await copyText('x')).toBe(true);
    expect(writeText).toHaveBeenCalledWith('x');
  });
  it('falls back to execCommand when clipboard is missing', async () => {
    vi.stubGlobal('navigator', {});
    document.execCommand = vi.fn().mockReturnValue(true);
    expect(await copyText('x')).toBe(true);
    expect(document.execCommand).toHaveBeenCalledWith('copy');
  });
  it('falls back when the write is rejected and never throws', async () => {
    vi.stubGlobal('navigator', {
      clipboard: { writeText: vi.fn().mockRejectedValue(new Error('no')) },
    });
    document.execCommand = vi.fn().mockReturnValue(false);
    expect(await copyText('x')).toBe(false);
  });
});

describe('encodeFileName', () => {
  it('encodes characters that break URLs', () => {
    expect(encodeFileName('a#b.txt')).toBe('a%23b.txt');
    expect(encodeFileName('100% q?.txt')).toBe('100%25%20q%3F.txt');
    expect(encodeFileName('a,b(1).txt')).toBe('a%2Cb%281%29.txt');
  });
});

describe('resolvePreviewKind', () => {
  const kind = (filename: string, contentType: string) =>
    resolvePreviewKind({ filename, contentType });
  it('maps content types and names', () => {
    expect(kind('a.png', 'image/png')).toBe('image');
    expect(kind('a.mp4', 'video/mp4')).toBe('video');
    expect(kind('a.mp3', 'audio/mpeg')).toBe('audio');
    expect(kind('a.md', 'text/markdown; charset=utf-8')).toBe('markdown');
    expect(kind('a.md', 'text/plain')).toBe('markdown');
    expect(kind('a.txt', 'text/plain')).toBe('code');
    expect(kind('a.py', 'text/x-python')).toBe('code');
    expect(kind('a.html', 'text/html')).toBe('code');
    expect(kind('a.json', 'application/json')).toBe('code');
    expect(kind('a.bin', 'application/octet-stream')).toBe('generic');
  });
  it('honours an explicit previewType (demo pages)', () => {
    expect(
      resolvePreviewKind({ filename: 'x', contentType: 'text/plain', previewType: 'image' })
    ).toBe('image');
  });
});

describe('resolveDownloadUrl', () => {
  it('uses the page address when it matches the file name', () => {
    window.history.pushState({}, '', '/tok/a%23b.txt');
    expect(resolveDownloadUrl({ filename: 'a#b.txt', downloadUrl: 'https://h/tok/a#b.txt' })).toBe(
      '/tok/a%23b.txt'
    );
  });
  it('falls back to the configured URL otherwise', () => {
    window.history.pushState({}, '', '/');
    expect(resolveDownloadUrl({ filename: 'a.txt', downloadUrl: 'data:x' })).toBe('data:x');
  });
});

describe('text sniffing for files without an extension', () => {
  const sniff = (filename: string, contentType: string) =>
    shouldSniffText({ filename, contentType });

  it('only applies to unnamed-type, extensionless files', () => {
    expect(sniff('README', '')).toBe(true);
    expect(sniff('notes', 'application/octet-stream')).toBe(true);
    expect(sniff('data.bin', 'application/octet-stream')).toBe(false);
    expect(sniff('archive', 'application/zip')).toBe(false);
    expect(sniff('Dockerfile', 'application/octet-stream')).toBe(false);
  });

  it('handles a missing file name or content type and a path in the name', () => {
    expect(shouldSniffText({} as never)).toBe(true);
    expect(shouldSniffText({ filename: 'dir/NOTES', contentType: '' })).toBe(true);
    expect(shouldSniffText({ filename: 'dir.d/NOTES', contentType: '' })).toBe(true);
    expect(shouldSniffText({ filename: 'a/b.txt', contentType: '' })).toBe(false);
    expect(shouldSniffText({ filename: 'x', contentType: '', previewType: 'code' })).toBe(false);
  });

  it('accepts UTF-8 text and rejects binary', () => {
    const enc = new TextEncoder();
    expect(looksLikeText(enc.encode('hello\nworld\n\u00e9\u4e2d'))).toBe(true);
    expect(looksLikeText(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0]))).toBe(false);
    expect(looksLikeText(new Uint8Array([0xff, 0xfe, 0x41]))).toBe(false);
    expect(looksLikeText(new Uint8Array([]))).toBe(false);
    expect(looksLikeText(new Uint8Array([0x68, 0x69, 0x1b, 0x5b]))).toBe(false);
  });

  it('tolerates a sample cut inside a multi-byte character', () => {
    const bytes = new TextEncoder().encode('ab\u4e2d');
    expect(looksLikeText(bytes.subarray(0, bytes.length - 1))).toBe(true);
  });
});
