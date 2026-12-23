import { describe, expect, it } from 'vitest';
import { daysBetween, fromInputValue, toInputValue } from '../src/pipeline/date';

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

describe('toInputValue / fromInputValue', () => {
  it('分まで元に戻る（秒は 0）', () => {
    const x = { year: 2026, month: 1, day: 5, hour: 9, minute: 7, second: 42 };
    expect(toInputValue(x)).toBe('2026-01-05T09:07');
    expect(fromInputValue('2026-01-05T09:07')).toEqual({ ...x, second: 0 });
    expect(fromInputValue('2026-01-05T09:07:30')).toEqual({ ...x, second: 0 });
  });
  it('空・ありえない日時は null', () => {
    for (const s of ['', '2026-02-30T10:00', '2026-13-01T10:00', '2026-01-01T24:00', '0026-01-01T10:00']) {
      expect(fromInputValue(s)).toBeNull();
    }
  });
});
