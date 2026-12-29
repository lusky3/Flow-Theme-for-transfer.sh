import { describe, it, expect } from 'vitest';
import {
  validatePassword,
  toHeaderValue,
  isPgpArmor,
  withEncryptedHint,
  hasEncryptedHint,
  shellQuote,
  curlCommand,
} from './password';

describe('password', () => {
  it('accepts ordinary and non-ASCII passwords, with inner spaces', () => {
    for (const p of ['hunter2', 'pässwörd', 'パスワード', 'a b', '🔑key']) {
      expect(validatePassword(p)).toBeUndefined();
    }
  });

  it('rejects empty, control characters, edge spaces and lone surrogates', () => {
    for (const p of ['', 'a\tb', 'a\nb', 'a\u0000b', 'a\u007fb', ' a', 'a ', '\ta', '\uD800x']) {
      expect(validatePassword(p), JSON.stringify(p)).toBeDefined();
    }
    expect(validatePassword('x'.repeat(257))).toBeDefined();
  });

  it('encodes as UTF-8 bytes, one per character, never above U+00FF', () => {
    expect(toHeaderValue('abc')).toBe('abc');
    expect(toHeaderValue('é')).toBe('Ã©');
    expect(toHeaderValue('パ')).toHaveLength(3);
    for (const ch of toHeaderValue('パスワード🔑'))
      expect(ch.codePointAt(0)).toBeLessThanOrEqual(255);
    expect(
      () => new Headers({ 'X-Decrypt-Password': toHeaderValue('パスワード🔑') })
    ).not.toThrow();
  });

  it('detects PGP armour', () => {
    expect(isPgpArmor('-----BEGIN PGP MESSAGE-----\n\nabc')).toBe(true);
    expect(isPgpArmor('\n  -----BEGIN PGP MESSAGE-----')).toBe(true);
    expect(isPgpArmor('hello -----BEGIN PGP MESSAGE-----')).toBe(false);
  });

  it('adds and reads the hint', () => {
    expect(withEncryptedHint('https://h/a/b.txt')).toBe('https://h/a/b.txt#encrypted');
    expect(withEncryptedHint('https://h/a#x')).toBe('https://h/a#x');
    expect(hasEncryptedHint('#encrypted')).toBe(true);
    expect(hasEncryptedHint('#encrypted2')).toBe(false);
    expect(hasEncryptedHint('')).toBe(false);
  });

  it('quotes for the shell and never includes a password', () => {
    expect(shellQuote("it's")).toBe(String.raw`'it'\''s'`);
    const cmd = curlCommand('https://h/a/-x y.txt', '-x y.txt');
    expect(cmd).toBe(`curl -H "X-Decrypt-Password: $PASSWORD" -o 'x y.txt' 'https://h/a/-x y.txt'`);
  });
});
