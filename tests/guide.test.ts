import { describe, expect, it } from 'vitest';
import { OUTPUT_HEIGHT, OUTPUT_WIDTH, TARGET_HEAD, TARGET_HIP_MID } from '../src/config';
import { adjustSimilarity, alignBody } from '../src/pipeline/align';
import {
  centerCrop,
  checkGuide,
  DEFAULT_TARGET,
  guideText,
  LIVE_ASPECT,
  LIVE_TRANSFORM,
  toGuideBody,
} from '../src/pipeline/guide';
import { evaluatePoses, extractArms, type Landmark, LM } from '../src/pipeline/torso';

type Pt = [number, number];

/** 出力キャンバスの px で体を描いた、正面向きの人（体の左は画面の右）。 */
const BODY = {
  leftEar: [580, 550],
  rightEar: [500, 550],
  leftShoulder: [700, 772],
  rightShoulder: [380, 772],
  leftElbow: [790, 1000],
  rightElbow: [290, 1000],
  leftWrist: [810, 1180],
  rightWrist: [270, 1180],
  leftHip: [630, 1300],
  rightHip: [450, 1300],
} satisfies Record<keyof typeof LM, Pt>;

function detect(
  change: (p: Pt) => Pt = (p) => p,
  over: Partial<Record<keyof typeof LM, Pt>> = {},
  hidden: (keyof typeof LM)[] = [],
) {
  const lms: Landmark[] = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.6, visibility: 0.9 }));
  for (const [k, i] of Object.entries(LM) as [keyof typeof LM, number][]) {
    const [x, y] = change(over[k] ?? BODY[k]);
    lms[i] = { x: x / OUTPUT_WIDTH, y: y / OUTPUT_HEIGHT, visibility: hidden.includes(k) ? 0.1 : 0.9 };
  }
  return { pose: evaluatePoses([lms], LIVE_ASPECT, 0.5), arms: extractArms(lms) };
}
const body = (...a: Parameters<typeof detect>) =>
  toGuideBody(detect(...a), LIVE_ASPECT, LIVE_TRANSFORM)!;
const ref = body();
const check = (...a: Parameters<typeof detect>) => checkGuide(body(...a), DEFAULT_TARGET, ref.arms);

describe('toGuideBody', () => {
  it('カメラの画面をそのまま出力キャンバスの px にする', () => {
    expect(ref.top.x).toBeCloseTo(TARGET_HEAD.x);
    expect(ref.top.y).toBeCloseTo(TARGET_HEAD.y);
    expect(ref.hip.y).toBeCloseTo(TARGET_HIP_MID.y);
    expect(ref.arms.left.elbow!.x).toBeCloseTo(290);
    expect(ref.arms.right.wrist!.x).toBeCloseTo(810);
  });
  it('位置合わせした写真は、どこに写っていても目標の位置に来る', () => {
    const d = detect(([x, y]) => [x * 0.6 + 200, y * 0.6 + 100]);
    const t = alignBody(d.pose.torso!, d.pose.head, LIVE_ASPECT)!.transform;
    const g = toGuideBody(d, LIVE_ASPECT, t)!;
    expect(g.hip.y).toBeCloseTo(TARGET_HIP_MID.y);
    expect(g.arms.left.wrist!.x).toBeCloseTo(270);
    expect(g.arms.left.wrist!.y).toBeCloseTo(1180);
  });
  it('手動で動かしたお手本では、目標も一緒に動く', () => {
    const t = adjustSimilarity(LIVE_TRANSFORM, { x: 0, y: 0 }, { dx: 30 });
    expect(toGuideBody(detect(), LIVE_ASPECT, t)!.top.x).toBeCloseTo(TARGET_HEAD.x + 30);
  });
  it('肩か腰が見えなければ null、ひじが見えなければ手も使わない', () => {
    expect(toGuideBody(detect(undefined, {}, ['leftHip']), LIVE_ASPECT, LIVE_TRANSFORM)).toBeNull();
    const g = body(undefined, {}, ['rightElbow']);
    expect(g.arms.left.elbow).toBeNull();
    expect(g.arms.left.wrist).toBeNull();
  });
});

describe('extractArms', () => {
  it('鏡で左右が反転しても、画面の左の腕は left になる', () => {
    const g = body(([x, y]) => [OUTPUT_WIDTH - x, y], { leftWrist: [810, 700] });
    expect(g.arms.left.wrist!.x).toBeCloseTo(270);
    expect(g.arms.left.wrist!.y).toBeCloseTo(700);
  });
});

describe('checkGuide', () => {
  const zoom = (s: number) => ([x, y]: Pt): Pt => [540 + (x - 540) * s, 925 + (y - 925) * s];

  it('同じ姿勢なら合っている', () => {
    expect(check()).toEqual({ position: null, arms: [], armsChecked: true });
    expect(guideText(check())).toBe('位置も腕も合っています');
  });
  it('距離・左右・上下・傾きのずれ', () => {
    expect(check(zoom(0.8)).position).toBe('closer');
    expect(check(zoom(1.2)).position).toBe('back');
    expect(check(([x, y]) => [x - 100, y]).position).toBe('right');
    expect(check(([x, y]) => [x + 100, y]).position).toBe('left');
    // 体が画面の下に映っている → 体を上へ → スマホを下げる
    const low = check(([x, y]) => [x, y + 100]);
    expect(low.position).toBe('up');
    expect(guideText(low)).toBe('スマホを少し下げてください');
    const r = (10 * Math.PI) / 180;
    const rot = ([x, y]: Pt): Pt => [
      540 + (x - 540) * Math.cos(r) - (y - 925) * Math.sin(r),
      925 + (x - 540) * Math.sin(r) + (y - 925) * Math.cos(r),
    ];
    expect(check(rot).position).toBe('tilt');
  });
  it('立ち位置がずれていても、腕の形が同じなら腕は合っている', () => {
    expect(check((p) => [zoom(0.8)(p)[0] + 90, zoom(0.8)(p)[1]]).arms).toEqual([]);
  });
  it('腕を動かす向きを画面の左右で伝える', () => {
    const down = check(undefined, { rightWrist: [270, 1330] });
    expect(down.arms).toEqual([{ side: 'left', part: 'wrist', move: 'up' }]);
    expect(guideText(down)).toBe('画面の左の手をもう少し上へ');
    expect(check(undefined, { leftElbow: [640, 1000] }).arms[0]).toEqual({
      side: 'right',
      part: 'elbow',
      move: 'out',
    });
    expect(check(undefined, { rightElbow: [180, 1000] }).arms[0]!.move).toBe('in');
  });
  it('腕が見えていない、またはお手本がないときは、腕も合っているとは言わない', () => {
    const c = check(undefined, {}, ['leftWrist']);
    expect(c.armsChecked).toBe(false);
    expect(guideText(c)).toBe('位置は合っています');
    expect(guideText(checkGuide(ref, DEFAULT_TARGET, null))).toBe('位置は合っています');
  });
});

describe('centerCrop', () => {
  it('縦長・横長のどちらの映像からも中央を 3:4 で切り取る', () => {
    expect(centerCrop(1080, 1920, 0.75)).toEqual({ x: 0, y: 240, width: 1080, height: 1440 });
    expect(centerCrop(1920, 1440, 0.75)).toEqual({ x: 420, y: 0, width: 1080, height: 1440 });
  });
});
