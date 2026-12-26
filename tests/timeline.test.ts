import { describe, expect, it } from 'vitest';
import { buildTimeline, formatDuration, frameAt } from '../src/pipeline/timeline';

const S = { frameDuration: 0.4, fade: 0.2, endHold: 1.0, fps: 30 };

describe('buildTimeline', () => {
  it('最初と最後は長め、合計が動画の長さ', () => {
    const tl = buildTimeline(5, S);
    expect(tl.slots.map((s) => +(s.end - s.start).toFixed(6))).toEqual([1, 0.4, 0.4, 0.4, 1]);
    expect(tl.duration).toBeCloseTo(3.2);
    expect(tl.totalFrames).toBe(96);
    expect(tl.slots[4]!.fade).toBe(0);
  });
  it('1枚だけなら endHold だけ', () => {
    const tl = buildTimeline(1, S);
    expect(tl.duration).toBeCloseTo(1);
    expect(tl.slots[0]!.fade).toBe(0);
  });
  it('フェードが枠より長ければ枠の長さに切り詰める', () => {
    const tl = buildTimeline(3, { ...S, fade: 0.8 });
    expect(tl.slots[1]!.fade).toBeCloseTo(0.4);
    expect(tl.slots[0]!.fade).toBeCloseTo(0.8);
  });
  it('0枚なら空', () => {
    expect(buildTimeline(0, S)).toMatchObject({ slots: [], duration: 0, totalFrames: 0 });
  });
});

describe('frameAt', () => {
  const tl = buildTimeline(3, S); // 枠：0〜1.0, 1.0〜1.4, 1.4〜2.4

  it('枠の前半は1枚だけ', () => {
    expect(frameAt(tl, 0)).toEqual({ from: 0, to: null, alpha: 0 });
    expect(frameAt(tl, 23)).toEqual({ from: 0, to: null, alpha: 0 }); // 0.767秒
  });
  it('枠の最後の fade 秒で次へ移る', () => {
    const f = frameAt(tl, 27); // 0.9秒 → フェード開始 0.8 から 0.1 秒
    expect(f.from).toBe(0);
    expect(f.to).toBe(1);
    expect(f.alpha).toBeCloseTo(0.5);
  });
  it('次の枠に入ると次の写真だけ', () => {
    expect(frameAt(tl, 30)).toEqual({ from: 1, to: null, alpha: 0 }); // 1.0秒
  });
  it('最後の写真はフェードしない', () => {
    expect(frameAt(tl, tl.totalFrames - 1)).toEqual({ from: 2, to: null, alpha: 0 });
  });
  it('どのフレームでも alpha は 0〜1、写真の番号は順に進む', () => {
    let prev = 0;
    for (let k = 0; k < tl.totalFrames; k++) {
      const f = frameAt(tl, k, prev);
      expect(f.alpha).toBeGreaterThanOrEqual(0);
      expect(f.alpha).toBeLessThanOrEqual(1);
      expect(f.from).toBeGreaterThanOrEqual(prev);
      prev = f.from;
    }
  });
  it('fade 0 ならクロスフェードしない', () => {
    const t0 = buildTimeline(3, { ...S, fade: 0 });
    for (let k = 0; k < t0.totalFrames; k++) expect(frameAt(t0, k).to).toBeNull();
  });
});

describe('formatDuration', () => {
  it('60秒未満は小数1桁、それ以上は分', () => {
    expect(formatDuration(3.2)).toBe('3.2秒');
    expect(formatDuration(65)).toBe('1分05秒');
  });
  it('丸めて60秒になるときは分に繰り上げる', () => {
    expect(formatDuration(59.94)).toBe('59.9秒');
    expect(formatDuration(59.96)).toBe('1分00秒');
    expect(formatDuration(119.4)).toBe('1分59秒');
    expect(formatDuration(119.6)).toBe('2分00秒');
  });
});
