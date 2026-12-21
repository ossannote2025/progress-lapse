import { describe, expect, it } from 'vitest';
import { estimateRemaining, formatMB, formatRemaining } from '../src/pipeline/eta';

describe('estimateRemaining', () => {
  it('平均の速さから見積もる', () => {
    expect(estimateRemaining(10_000, 10, 40)).toBeCloseTo(30);
  });
  it('始まったばかりは null、終わったら 0', () => {
    expect(estimateRemaining(500, 1, 10)).toBeNull();
    expect(estimateRemaining(5000, 0, 10)).toBeNull();
    expect(estimateRemaining(5000, 10, 10)).toBe(0);
  });
});

describe('formatRemaining', () => {
  it('秒・分で表す', () => {
    expect(formatRemaining(null)).toBe('');
    expect(formatRemaining(3)).toBe('まもなく完了');
    expect(formatRemaining(23)).toBe('残り約25秒');
    expect(formatRemaining(11)).toBe('残り約10秒');
    expect(formatRemaining(150)).toBe('残り約3分');
  });
});

describe('formatMB', () => {
  it('MB で小数1桁', () => {
    expect(formatMB(20 * 1024 * 1024)).toBe('20.0MB');
  });
});
