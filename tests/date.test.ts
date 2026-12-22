import { describe, expect, it } from 'vitest';
import { daysBetween } from '../src/pipeline/date';

const d = (year: number, month: number, day: number, hour = 0) => ({
  year, month, day, hour, minute: 0, second: 0,
});

describe('daysBetween', () => {
  it('時刻は見ず、日付で数える', () => {
    expect(daysBetween(d(2026, 1, 1, 23), d(2026, 1, 2, 1))).toBe(1);
    expect(daysBetween(d(2026, 1, 1, 1), d(2026, 1, 1, 23))).toBe(0);
  });
  it('月・うるう年をまたぐ', () => {
    expect(daysBetween(d(2028, 2, 28), d(2028, 3, 1))).toBe(2);
    expect(daysBetween(d(2025, 12, 20), d(2026, 12, 20))).toBe(365);
  });
});
