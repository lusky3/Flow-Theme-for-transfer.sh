import { describe, expect, it } from 'vitest';
import { builtinFormat, formatNumber, formatOfCode } from './numberFormat';

describe('formatOfCode', () => {
  it.each([
    ['0%', 0],
    ['0.0%', 1],
    ['0.00%;[Red]-0.00%', 2],
    ['#,##0.0#%', 2],
    ['0.0"%"', null],
    ['0.0\\%', null],
    ['0.00', null],
    ['General', null],
  ])('%s', (code, percent) => {
    expect(formatOfCode(code)).toEqual(percent === null ? null : { percent });
  });

  it('puts a date, a time or elapsed time ahead of a percentage', () => {
    expect(formatOfCode('yyyy-mm-dd')).toBe('date');
    expect(formatOfCode('[h]:mm')).toBe('elapsed');
  });
});

describe('builtinFormat', () => {
  it('knows the built-in percent formats, and falls back to the dates', () => {
    expect(builtinFormat(9)).toEqual({ percent: 0 });
    expect(builtinFormat(10)).toEqual({ percent: 2 });
    expect(builtinFormat(14)).toBe('date');
    expect(builtinFormat(2)).toBeNull();
  });
});

describe('formatNumber', () => {
  it('shows a percentage without floating point noise', () => {
    expect(formatNumber(0.155, { percent: 1 }, false)).toBe('15.5%');
    expect(formatNumber(0.07, { percent: 0 }, false)).toBe('7%');
    expect(formatNumber(1, { percent: 2 }, false)).toBe('100.00%');
  });

  it('gives nothing for a number that is not finite, and uses the date reader for dates', () => {
    expect(formatNumber(Number.POSITIVE_INFINITY, { percent: 1 }, false)).toBeNull();
    expect(formatNumber(1.25, 'elapsed', false)).toBe('30:00:00');
  });
});
