import { describe, expect, it } from 'vitest';
import { evaluatePoses, extractHead, extractTorso, type Landmark, LM, pickLargestPose } from '../src/pipeline/torso';

/** 33点すべてを中心付近に置き、指定した点だけ上書きした人を作る。 */
function person(
  center: { x: number; y: number },
  size: number,
  overrides: Partial<Record<number, Landmark>> = {},
  visibility = 0.9,
): Landmark[] {
  const lms: Landmark[] = Array.from({ length: 33 }, () => ({ ...center, visibility }));
  // 外接矩形の大きさを決めるため、頭と足を置く
  lms[0] = { x: center.x, y: center.y - size / 2, visibility };
  lms[31] = { x: center.x - size / 4, y: center.y + size / 2, visibility };
  lms[32] = { x: center.x + size / 4, y: center.y + size / 2, visibility };
  lms[LM.leftShoulder] = { x: center.x + 0.1, y: center.y - 0.2, visibility };
  lms[LM.rightShoulder] = { x: center.x - 0.1, y: center.y - 0.2, visibility };
  lms[LM.leftHip] = { x: center.x + 0.07, y: center.y + 0.1, visibility };
  lms[LM.rightHip] = { x: center.x - 0.07, y: center.y + 0.1, visibility };
  for (const [k, v] of Object.entries(overrides)) lms[Number(k)] = v!;
  return lms;
}

describe('pickLargestPose', () => {
  it('一番大きい人を選ぶ', () => {
    const small = person({ x: 0.2, y: 0.5 }, 0.3);
    const big = person({ x: 0.6, y: 0.5 }, 0.8);
    expect(pickLargestPose([small, big], 0.75)).toBe(1);
    expect(pickLargestPose([big, small], 0.75)).toBe(0);
  });
  it('誰もいなければ -1', () => {
    expect(pickLargestPose([], 1)).toBe(-1);
  });
});

describe('extractTorso', () => {
  it('左右は画像上の x でそろえる（正面向き：体の左肩は画像の右側）', () => {
    const t = extractTorso(person({ x: 0.5, y: 0.5 }, 0.8))!;
    expect(t.shoulderLeft.x).toBeLessThan(t.shoulderRight.x);
    expect(t.hipLeft.x).toBeLessThan(t.hipRight.x);
    expect(t.shoulderLeft.x).toBeCloseTo(0.4);
  });
  it('左右が反転した写真でも同じ並びになる', () => {
    const mirrored = person({ x: 0.5, y: 0.5 }, 0.8).map((p) => ({ ...p, x: 1 - p.x }));
    const a = extractTorso(person({ x: 0.5, y: 0.5 }, 0.8))!;
    const b = extractTorso(mirrored)!;
    expect(b.shoulderLeft.x).toBeCloseTo(a.shoulderLeft.x);
    expect(b.hipRight.x).toBeCloseTo(a.hipRight.x);
  });
  it('点が足りなければ null', () => {
    expect(extractTorso(person({ x: 0.5, y: 0.5 }, 0.8).slice(0, 20))).toBeNull();
  });
});

describe('extractHead', () => {
  it('両耳の中点。片耳が隠れていても、見えている方の visibility を使う', () => {
    const lms = person({ x: 0.5, y: 0.5 }, 0.8, {
      [LM.leftEar]: { x: 0.54, y: 0.2, visibility: 0.9 },
      [LM.rightEar]: { x: 0.46, y: 0.22, visibility: 0.1 },
    });
    const h = extractHead(lms)!;
    expect(h.x).toBeCloseTo(0.5);
    expect(h.y).toBeCloseTo(0.21);
    expect(h.visibility).toBe(0.9);
  });
});

describe('evaluatePoses', () => {
  it('4点とも見えていれば ok', () => {
    expect(evaluatePoses([person({ x: 0.5, y: 0.5 }, 0.8)], 0.75, 0.5).status).toBe('ok');
  });
  it('1点でもしきい値未満なら review', () => {
    const p = person({ x: 0.5, y: 0.5 }, 0.8, {
      [LM.leftHip]: { x: 0.57, y: 0.6, visibility: 0.3 },
    });
    const r = evaluatePoses([p], 0.75, 0.5);
    expect(r.status).toBe('review');
    expect(r.torso).not.toBeNull();
  });
  it('visibility がない場合は 0 として扱う（review）', () => {
    const p = person({ x: 0.5, y: 0.5 }, 0.8).map(({ x, y }) => ({ x, y }));
    expect(evaluatePoses([p], 0.75, 0.5).status).toBe('review');
  });
  it('人がいなければ none', () => {
    expect(evaluatePoses([], 0.75, 0.5)).toEqual({ status: 'none', torso: null, poseCount: 0 });
  });
  it('複数人なら大きい方の結果を使う', () => {
    const small = person({ x: 0.2, y: 0.5 }, 0.3, {}, 0.1);
    const big = person({ x: 0.6, y: 0.5 }, 0.8);
    const r = evaluatePoses([small, big], 0.75, 0.5);
    expect(r.status).toBe('ok');
    expect(r.poseCount).toBe(2);
  });
});
