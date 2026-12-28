import { describe, it, expect, afterEach } from 'vitest';
import { getConfig, normalizeWebAddress, sitePath } from './config';

describe('web address handling', () => {
  const saved = globalThis.__CONFIG__;
  afterEach(() => {
    globalThis.__CONFIG__ = saved;
  });

  it('adds the slash the server leaves out behind a path prefix', () => {
    expect(normalizeWebAddress('http://host/ts')).toBe('http://host/ts/');
    expect(normalizeWebAddress('http://host/ts/')).toBe('http://host/ts/');
    expect(normalizeWebAddress('http://host')).toBe('http://host/');
  });

  it('getConfig normalises once for every consumer', () => {
    globalThis.__CONFIG__ = { webAddress: 'http://host/ts', hostname: 'host' };
    expect(getConfig().webAddress).toBe('http://host/ts/');
  });

  it('sitePath is the same-origin root path, never the scheme', () => {
    expect(sitePath('http://host/ts')).toBe('/ts/');
    expect(sitePath('https://host/')).toBe('/');
    expect(sitePath('not a url')).toBe('/');
  });
});
