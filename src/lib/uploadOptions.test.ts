import { describe, it, expect } from 'vitest';
import { validateLimits, hasErrors, toLimits, describeLimits } from './uploadOptions';

describe('uploadOptions', () => {
  it('accepts empty and whole numbers', () => {
    expect(hasErrors(validateLimits({ days: '', downloads: ' 3 ' }))).toBe(false);
    expect(hasErrors(validateLimits({ days: '1', downloads: '1000000' }))).toBe(false);
  });

  it('flags each field on its own', () => {
    const e = validateLimits({ days: '0', downloads: '3' });
    expect(e.days).toBeDefined();
    expect(e.downloads).toBeUndefined();
  });

  it.each(['   ', '\t'])('rejects a field with only whitespace (%j)', (blank) => {
    expect(validateLimits({ days: blank, downloads: '' }).days).toBeDefined();
    expect(validateLimits({ days: '', downloads: blank }).downloads).toBeDefined();
  });

  it('converts only the filled fields', () => {
    expect(toLimits({ days: '', downloads: '4' })).toEqual({ maxDownloads: 4 });
    expect(toLimits({ days: '2', downloads: '' })).toEqual({ maxDays: 2 });
  });

  it('describes limits', () => {
    expect(describeLimits({})).toBe('No expiry or download limit set');
    expect(describeLimits({ maxDays: 1 })).toBe('Expires after 1 day');
  });
});
