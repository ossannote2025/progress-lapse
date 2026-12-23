import { describe, expect, it } from 'vitest';
import { formatWeight, formatWeightChange, parseWeight } from '../src/pipeline/weight';

describe('parseWeight', () => {
  it('0.1kg きざみで読む', () => {
    expect(parseWeight('62.5')).toBe(62.5);
    expect(parseWeight('62.46')).toBe(62.5);
    expect(parseWeight('62')).toBe(62);
    expect(parseWeight('62.')).toBe(62);
  });
  it('全角・カンマ・kg も受け付ける', () => {
    expect(parseWeight('６２．５')).toBe(62.5);
    expect(parseWeight('62,5')).toBe(62.5);
    expect(parseWeight(' 62.5 kg ')).toBe(62.5);
  });
  it('空は記録なし、読めない・範囲外は null', () => {
    expect(parseWeight('  ')).toBeUndefined();
    for (const s of ['abc', '-60', '6.25', '625', '6 2', '1e2', '6.2.5']) {
      expect(parseWeight(s)).toBeNull();
    }
  });
});

describe('表示', () => {
  it('小数第1位まで出す', () => {
    expect(formatWeight(62)).toBe('62.0kg');
  });
  it('変化に符号を付ける', () => {
    expect(formatWeightChange(65.7, 62.5)).toBe('−3.2kg');
    expect(formatWeightChange(62.5, 63.6)).toBe('+1.1kg');
    expect(formatWeightChange(62.5, 62.5)).toBe('±0.0kg');
  });
});
