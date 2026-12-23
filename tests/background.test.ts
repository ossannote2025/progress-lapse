import { describe, expect, it } from 'vitest';
import { blurBackground, maskToAlpha } from '../src/pipeline/background';

describe('maskToAlpha', () => {
  it('はっきりした背景は 0、はっきりした人物は 255', () => {
    expect(maskToAlpha(0)).toBe(0);
    expect(maskToAlpha(0.3)).toBe(0);
    expect(maskToAlpha(0.8)).toBe(255);
    expect(maskToAlpha(1)).toBe(255);
  });
  it('境目では人物らしさとともに増える', () => {
    expect(maskToAlpha(0.45)).toBeLessThan(maskToAlpha(0.6));
  });
});

describe('blurBackground', () => {
  const W = 40;
  const H = 30;
  const make = (color: (x: number, y: number) => number[]) => {
    const d = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) d.set(color(x, y), (y * W + x) * 4);
    return d;
  };
  const at = (d: Uint8ClampedArray, x: number, y: number) => [...d.slice((y * W + x) * 4, (y * W + x) * 4 + 4)];

  it('一色の画像は端まで色が変わらない', () => {
    const d = make(() => [200, 100, 50, 255]);
    blurBackground(d, null, W, H, 3);
    for (const [x, y] of [[0, 0], [W - 1, H - 1], [20, 15]] as const) {
      for (const [i, v] of [200, 100, 50, 255].entries()) {
        expect(Math.abs(at(d, x, y)[i]! - v)).toBeLessThanOrEqual(1);
      }
    }
  });

  it('本人の色を背景に混ぜない', () => {
    const inside = (x: number) => x >= 15 && x < 25;
    const d = make((x) => (inside(x) ? [255, 0, 0, 255] : [0, 0, 255, 255]));
    const person = new Uint8ClampedArray(W * H).map((_, i) => (inside(i % W) ? 255 : 0));
    blurBackground(d, person, W, H, 3);
    expect(at(d, 14, 15)[0]).toBeLessThanOrEqual(1);
    expect(at(d, 14, 15)[2]).toBeGreaterThanOrEqual(254);
  });

  it('細かい模様が消える', () => {
    const d = make((x) => (x % 2 ? [255, 255, 255, 255] : [0, 0, 0, 255]));
    blurBackground(d, null, W, H, 3);
    expect(Math.abs(at(d, 20, 15)[0]! - at(d, 21, 15)[0]!)).toBeLessThan(10);
  });

  it('写真の外側（透明）の黒を混ぜない', () => {
    const d = make((x) => (x < 10 ? [0, 0, 0, 0] : [120, 120, 120, 255]));
    blurBackground(d, null, W, H, 3);
    expect(at(d, 10, 15)[0]).toBeGreaterThanOrEqual(119);
  });
});
