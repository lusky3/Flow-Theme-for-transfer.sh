import { describe, expect, it } from 'vitest';
import { builtinDateKind, dateKindOfFormat, formatSerial } from './dates';

describe('dateKindOfFormat', () => {
  it.each([
    ['yyyy-mm-dd', 'date'],
    ['dd/mm/yyyy\\ hh:mm', 'datetime'],
    ['hh:mm:ss', 'time'],
    ['[h]:mm:ss', 'elapsed'],
    ['[h]:mm', 'elapsed'],
    ['[mm]:ss', 'elapsed'],
    ['[ss]', 'elapsed'],
    ['[Red][H]:mm', 'elapsed'],
    ['mmm', 'date'],
    ['m/d/yy;@', 'date'],
    ['[$-409]d-mmm-yy', 'date'],
    ['0.00', null],
    ['General', null],
    ['"day" 0', null],
    ['0.00E+00', null],
    ['#,##0_);[Red](#,##0)', null],
  ])('%s is %s', (code, kind) => {
    expect(dateKindOfFormat(code)).toBe(kind);
  });
});

describe('builtinDateKind', () => {
  it('knows the date, time and combined formats Excel has built in', () => {
    expect(builtinDateKind(14)).toBe('date');
    expect(builtinDateKind(21)).toBe('time');
    expect(builtinDateKind(46)).toBe('elapsed');
    expect(builtinDateKind(22)).toBe('datetime');
    expect(builtinDateKind(2)).toBeNull();
  });
});

describe('formatSerial in the 1900 system', () => {
  it.each([
    [1, '1900-01-01'],
    [59, '1900-02-28'],
    [60, '1900-02-29'],
    [61, '1900-03-01'],
    [25569, '1970-01-01'],
    [45292, '2024-01-01'],
    [2958465, '9999-12-31'],
  ])('%s is %s', (serial, text) => {
    expect(formatSerial(serial, 'date', false)).toBe(text);
  });

  it('shows day 0 as the day before the first', () => {
    expect(formatSerial(0, 'date', false)).toBe('1900-01-00');
  });
});

describe('formatSerial in the 1904 system', () => {
  it('counts from 1 January 1904, so the same serial is four years and a day later', () => {
    expect(formatSerial(0, 'date', true)).toBe('1904-01-01');
    expect(formatSerial(43830, 'date', true)).toBe('2024-01-01');
    expect(formatSerial(43830, 'date', false)).toBe('2019-12-31');
  });
});

describe('formatSerial, the time of day', () => {
  it('shows the fraction as a clock time, with date and time together as needed', () => {
    expect(formatSerial(45292.5, 'time', false)).toBe('12:00:00');
    expect(formatSerial(45292.75, 'datetime', false)).toBe('2024-01-01 18:00:00');
    expect(formatSerial(45292.999999, 'datetime', false)).toBe('2024-01-02 00:00:00');
  });

  it('is null for what is not a date', () => {
    expect(formatSerial(-1, 'date', false)).toBeNull();
    expect(formatSerial(Number.NaN, 'date', false)).toBeNull();
    expect(formatSerial(2958466, 'date', false)).toBeNull();
    expect(formatSerial(1e12, 'date', false)).toBeNull();
  });
});

describe('elapsed time', () => {
  it('keeps the whole hours: 1.25 days is 30:00:00, not 06:00:00', () => {
    expect(formatSerial(1.25, 'elapsed', false)).toBe('30:00:00');
    expect(formatSerial(1.25, 'time', false)).toBe('06:00:00');
    expect(formatSerial(0.5, 'elapsed', false)).toBe('12:00:00');
    expect(formatSerial(100.5, 'elapsed', true)).toBe('2412:00:00');
  });

  it('shows no elapsed time for a negative or huge number', () => {
    expect(formatSerial(-1, 'elapsed', false)).toBeNull();
    expect(formatSerial(Number.NaN, 'elapsed', false)).toBeNull();
    expect(formatSerial(1e10, 'elapsed', false)).toBeNull();
  });
});
