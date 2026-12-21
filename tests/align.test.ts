import { describe, expect, it } from 'vitest';
import { TARGET_HIP_MID, TARGET_SHOULDER_MID } from '../src/config';
import {
  alignTorso,
  applySimilarity,
  canvasMatrix,
  containTransform,
  fitSimilarity,
  type Similarity,
  similarityRotationDeg,
  similarityScale,
  sourceLongSideFor,
  type Vec,
} from '../src/pipeline/align';
import type { Torso } from '../src/pipeline/torso';

const make = (scale: number, deg: number, tx: number, ty: number): Similarity => {
  const r = (deg * Math.PI) / 180;
  return { a: scale * Math.cos(r), b: scale * Math.sin(r), tx, ty };
};

const expectVec = (p: Vec, q: Vec, digits = 6) => {
  expect(p.x).toBeCloseTo(q.x, digits);
  expect(p.y).toBeCloseTo(q.y, digits);
};

describe('fitSimilarity', () => {
  const src: Vec[] = [
    { x: 0.3, y: 0.2 },
    { x: 0.7, y: 0.25 },
    { x: 0.35, y: 0.6 },
    { x: 0.65, y: 0.62 },
  ];

  it('既知の変換を復元する', () => {
    const t = make(1234, 12, 100, -50);
    const dst = src.map((p) => applySimilarity(t, p));
    const fit = fitSimilarity(src, dst)!;
    expect(fit.a).toBeCloseTo(t.a, 6);
    expect(fit.b).toBeCloseTo(t.b, 6);
    expect(fit.tx).toBeCloseTo(t.tx, 6);
    expect(fit.ty).toBeCloseTo(t.ty, 6);
  });

  it('2点なら完全に一致させる', () => {
    const fit = fitSimilarity(src.slice(0, 2), [
      { x: 10, y: 20 },
      { x: 30, y: 60 },
    ])!;
    expectVec(applySimilarity(fit, src[0]!), { x: 10, y: 20 });
    expectVec(applySimilarity(fit, src[1]!), { x: 30, y: 60 });
  });

  it('ノイズがあっても最小二乗で近い値になる', () => {
    const t = make(1500, -5, 40, 30);
    const noise = [
      [1, -2],
      [-2, 1],
      [1.5, 1],
      [-0.5, -1.5],
    ];
    const dst = src.map((p, i) => {
      const q = applySimilarity(t, p);
      return { x: q.x + noise[i]![0]!, y: q.y + noise[i]![1]! };
    });
    const fit = fitSimilarity(src, dst)!;
    expect(similarityScale(fit)).toBeCloseTo(1500, -1);
    expect(similarityRotationDeg(fit)).toBeCloseTo(-5, 0);
  });

  it('鏡像の対応を渡しても反転は入らない（ぴったりは合わない）', () => {
    const dst = src.map((p) => ({ x: -p.x, y: p.y }));
    const fit = fitSimilarity(src, dst)!;
    const err = src.reduce((sum, p, i) => {
      const q = applySimilarity(fit, p);
      return sum + Math.hypot(q.x - dst[i]!.x, q.y - dst[i]!.y);
    }, 0);
    expect(err).toBeGreaterThan(0.1);
  });

  it('点が足りない・同じ点しかないときは null', () => {
    expect(fitSimilarity([src[0]!], [src[0]!])).toBeNull();
    expect(fitSimilarity([src[0]!, src[0]!], [src[0]!, src[1]!])).toBeNull();
    expect(fitSimilarity(src, src.slice(0, 3))).toBeNull();
  });
});

/**
 * 正規化座標で胴を作る。(cx, cy) は肩と腰の間、len は胴の長さ（高さに対する割合）、
 * tiltDeg は実際の見た目での傾き。正規化座標の x は幅で割っているので aspect で直す。
 */
function torso(
  cx: number,
  cy: number,
  len: number,
  tiltDeg = 0,
  width = 0.3,
  aspect = 0.75,
): Torso {
  const r = (tiltDeg * Math.PI) / 180;
  // 肩→腰の向き（傾き0で真下）
  const dx = (-Math.sin(r) * len) / aspect;
  const dy = Math.cos(r) * len;
  const s = { x: cx - dx / 2, y: cy - dy / 2 };
  const h = { x: cx + dx / 2, y: cy + dy / 2 };
  const p = (q: Vec, off: number) => ({ x: q.x + off, y: q.y, visibility: 1 });
  return {
    shoulderLeft: p(s, -width / 2),
    shoulderRight: p(s, width / 2),
    hipLeft: p(h, -width / 3),
    hipRight: p(h, width / 3),
  };
}

describe('alignTorso', () => {
  const aspect = 0.75; // 3:4 の縦長写真

  const mids = (t: Torso) => ({
    s: { x: ((t.shoulderLeft.x + t.shoulderRight.x) / 2) * aspect, y: t.shoulderLeft.y },
    h: { x: ((t.hipLeft.x + t.hipRight.x) / 2) * aspect, y: t.hipLeft.y },
  });

  it('肩の中点・腰の中点が基準の位置に来る', () => {
    const t = torso(0.45, 0.45, 0.25);
    const r = alignTorso(t, aspect)!;
    const { s, h } = mids(t);
    expectVec(applySimilarity(r.transform, s), TARGET_SHOULDER_MID);
    expectVec(applySimilarity(r.transform, h), TARGET_HIP_MID);
    expect(r.suspicious).toBe(false);
    expect(r.tiltDeg).toBeCloseTo(0, 6);
  });

  it('立ち位置・距離・傾きが違っても、胴の軸は同じ位置にそろう', () => {
    for (const [cx, cy, len, tilt] of [
      [0.3, 0.5, 0.2, 8],
      [0.6, 0.4, 0.35, -12],
      [0.5, 0.55, 0.15, 3],
    ] as const) {
      const t = torso(cx, cy, len, tilt);
      const r = alignTorso(t, aspect)!;
      const { s, h } = mids(t);
      expectVec(applySimilarity(r.transform, s), TARGET_SHOULDER_MID);
      expectVec(applySimilarity(r.transform, h), TARGET_HIP_MID);
      expect(r.tiltDeg).toBeCloseTo(tilt, 6);
    }
  });

  it('肩幅が変わっても拡大率は変わらない（変化が打ち消されない）', () => {
    const narrow = alignTorso(torso(0.5, 0.5, 0.25, 0, 0.25), aspect)!;
    const wide = alignTorso(torso(0.5, 0.5, 0.25, 0, 0.4), aspect)!;
    expect(similarityScale(wide.transform)).toBeCloseTo(similarityScale(narrow.transform), 6);
  });

  it('縦横比を考えて計算する（横長の写真で胴の傾きを取り違えない）', () => {
    // 横長 4:3 の写真で、正規化座標では斜めに見えても実際はまっすぐな胴
    const wideAspect = 4 / 3;
    const r = alignTorso(torso(0.5, 0.5, 0.3, 0, 0.3, wideAspect), wideAspect)!;
    expect(r.tiltDeg).toBeCloseTo(0, 6);
    expect(similarityRotationDeg(r.transform)).toBeCloseTo(0, 6);
  });

  it('上下逆さまの写真は180度回して合わせる（そのうえで要確認）', () => {
    const r = alignTorso(torso(0.5, 0.5, 0.25, 180), aspect)!;
    expect(Math.abs(similarityRotationDeg(r.transform))).toBeCloseTo(180, 6);
    expect(r.suspicious).toBe(true);
  });

  it('傾きが大きすぎる・胴が小さすぎるときは要確認', () => {
    expect(alignTorso(torso(0.5, 0.5, 0.25, 40), aspect)!.suspicious).toBe(true);
    expect(alignTorso(torso(0.5, 0.5, 0.03), aspect)!.suspicious).toBe(true);
  });
});

describe('containTransform', () => {
  it('3:4 の写真は 9:16 より横に広いので、幅いっぱい・上下に黒', () => {
    const t = containTransform(0.75);
    expect(similarityScale(t)).toBeCloseTo(1440, 6);
    expectVec(applySimilarity(t, { x: 0, y: 0 }), { x: 0, y: 240 });
    expectVec(applySimilarity(t, { x: 0.75, y: 1 }), { x: 1080, y: 1680 });
  });
  it('9:16 より細長い写真は高さいっぱい、左右に黒', () => {
    const t = containTransform(0.5);
    expect(similarityScale(t)).toBeCloseTo(1920, 6);
    expectVec(applySimilarity(t, { x: 0, y: 0 }), { x: 60, y: 0 });
  });
  it('横長の写真は幅いっぱい、縦は中央', () => {
    const t = containTransform(4 / 3);
    expectVec(applySimilarity(t, { x: 0, y: 0 }), { x: 0, y: (1920 - 1080 * 0.75) / 2 });
    expectVec(applySimilarity(t, { x: 4 / 3, y: 1 }), { x: 1080, y: (1920 + 1080 * 0.75) / 2 });
  });
});

describe('canvasMatrix', () => {
  it('画像の px を変換した位置に描く', () => {
    const t = make(1500, 10, 30, -20);
    const h = 800;
    const [a, b, c, d, e, f] = canvasMatrix(t, h, 0.5);
    const X = 300;
    const Y = 500;
    // canvas: x' = a·X + c·Y + e, y' = b·X + d·Y + f
    const q = applySimilarity(t, { x: X / h, y: Y / h });
    expectVec({ x: a * X + c * Y + e, y: b * X + d * Y + f }, { x: q.x * 0.5, y: q.y * 0.5 });
  });
});

describe('sourceLongSideFor', () => {
  it('等倍で描くのに必要な長辺。上限で打ち止め', () => {
    const t = make(1500, 0, 0, 0);
    expect(sourceLongSideFor(t, 0.75, 4096)).toBe(1500);
    expect(sourceLongSideFor(t, 4 / 3, 4096)).toBe(2000);
    expect(sourceLongSideFor(t, 0.75, 1024)).toBe(1024);
  });
});
