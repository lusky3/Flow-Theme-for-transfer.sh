import { describe, expect, it } from 'vitest';
import { decodeCp437, decodeZipName, isUnsafePath, plainName, splitName } from './names';

describe('names', () => {
  it('leaves ordinary text alone, whatever the script', () => {
    expect(splitName('日本語/файл 😀.txt')).toEqual([
      { text: '日本語/файл 😀.txt', marked: false },
    ]);
    expect(splitName('')).toEqual([{ text: '', marked: false }]);
  });

  it('writes out right-to-left overrides, zero width and control characters', () => {
    const parts = splitName('doc\u202Efdp.exe');
    expect(parts).toEqual([
      { text: 'doc', marked: false },
      { text: '[U+202E]', marked: true },
      { text: 'fdp.exe', marked: false },
    ]);
    expect(plainName('a\u0000b\nc\u200Bd\u007F\u0085e\uFEFF')).toBe(
      'a[U+0000]b[U+000A]c[U+200B]d[U+007F][U+0085]e[U+FEFF]'
    );
    expect(splitName('\u2066x\u2069').map((p) => p.marked)).toEqual([true, false, true]);
  });

  it('knows which paths leave the folder they are unpacked into', () => {
    for (const bad of ['../x', 'a/../../x', '/etc/passwd', 'C:\\Windows\\x', '..\\x', 'a/..']) {
      expect(isUnsafePath(bad), bad).toBe(true);
    }
    for (const good of ['a/b.txt', 'dir/', '..hidden', 'a..b/c', 'x/.../y']) {
      expect(isUnsafePath(good), good).toBe(false);
    }
  });

  it('decodes the PC character set and falls back to it for names that are not UTF-8', () => {
    expect(decodeCp437(Uint8Array.of(0x63, 0x61, 0x66, 0x82, 0xe1, 0xfe))).toBe('caféß■');
    expect(decodeZipName(new TextEncoder().encode('日本.txt'), false)).toBe('日本.txt');
    expect(decodeZipName(Uint8Array.of(0x82), false)).toBe('é');
    // the flag says UTF-8 but the bytes are not: shown with replacement characters, not as another language
    expect(decodeZipName(Uint8Array.of(0x61, 0x82), true)).toBe('a\uFFFD');
  });
});
