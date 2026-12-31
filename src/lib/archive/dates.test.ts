import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { dateFromUnix } from './types';

const original = process.env.TZ;

beforeEach(() => {
  process.env.TZ = 'America/New_York';
});

afterEach(() => {
  if (original === undefined) delete process.env.TZ;
  else process.env.TZ = original;
});

describe('dateFromUnix', () => {
  it('shows the visitor local time, not UTC', () => {
    // 2024-01-15 12:00 UTC is 07:00 in New York (EST)
    expect(dateFromUnix(Date.UTC(2024, 0, 15, 12, 0) / 1000)).toBe('2024-01-15 07:00');
    process.env.TZ = 'Asia/Tokyo';
    expect(dateFromUnix(Date.UTC(2024, 0, 15, 12, 0) / 1000)).toBe('2024-01-15 21:00');
  });

  it('follows the daylight saving change', () => {
    // US clocks went forward on 2024-03-10 at 02:00 local: 06:59 UTC is 01:59 EST, 07:00 UTC is 03:00 EDT
    expect(dateFromUnix(Date.UTC(2024, 2, 10, 6, 59) / 1000)).toBe('2024-03-10 01:59');
    expect(dateFromUnix(Date.UTC(2024, 2, 10, 7, 0) / 1000)).toBe('2024-03-10 03:00');
    // and back on 2024-11-03: 05:30 UTC is 01:30 EDT, 06:30 UTC is 01:30 EST again
    expect(dateFromUnix(Date.UTC(2024, 10, 3, 5, 30) / 1000)).toBe('2024-11-03 01:30');
    expect(dateFromUnix(Date.UTC(2024, 10, 3, 6, 30) / 1000)).toBe('2024-11-03 01:30');
    // the same instant in summer and in winter differs by the offset
    expect(dateFromUnix(Date.UTC(2024, 6, 1, 12, 0) / 1000)).toBe('2024-07-01 08:00');
  });

  it('still refuses times that are not usable', () => {
    expect(dateFromUnix(-1)).toBeNull();
    expect(dateFromUnix(Number.NaN)).toBeNull();
  });
});
