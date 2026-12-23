import { describe, expect, it } from 'vitest';
import {
  DEFAULT_HEAD_RATIO,
  STORED_HEAD,
  STORED_HIP_MID,
  TARGET_HEAD,
  TARGET_HIP_MID,
} from '../src/config';
import {
  adjustSimilarity,
  alignBody,
  applySimilarity,
  canvasMatrix,
  containTransform,
  fitSimilarity,
  fromStored,
  type Similarity,
  similarityRotationDeg,
  similarityScale,
  sourceLongSideFor,
  toStored,
  type Vec,
} from '../src/pipeline/align';
import { alignAll, personalHeadRatio } from '../src/pipeline/autoalign';
import type { Torso, TorsoPoint } from '../src/pipeline/torso';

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

/** 中心線の上で、腰から「肩〜腰の ratio 倍」の高さに頭を置く。off は中心線からの横ずれ（高さ1の単位）。 */
function headOf(t: Torso, aspect: number, ratio: number, off = 0): TorsoPoint {
  const s = { x: ((t.shoulderLeft.x + t.shoulderRight.x) / 2) * aspect, y: t.shoulderLeft.y };
  const h = { x: ((t.hipLeft.x + t.hipRight.x) / 2) * aspect, y: t.hipLeft.y };
  const v = { x: s.x - h.x, y: s.y - h.y };
  const len = Math.hypot(v.x, v.y);
  return {
    x: (h.x + v.x * ratio + (-v.y / len) * off) / aspect,
    y: h.y + v.y * ratio + (v.x / len) * off,
    visibility: 1,
  };
}

describe('alignBody', () => {
  const aspect = 0.75; // 3:4 の縦長写真
  const unit = (p: Vec, a = aspect): Vec => ({ x: p.x * a, y: p.y });
  const hipOf = (t: Torso) => unit({ x: (t.hipLeft.x + t.hipRight.x) / 2, y: t.hipLeft.y });

  it('立ち位置・距離・傾きが違っても、頭と腰が同じ位置にそろう', () => {
    for (const [cx, cy, len, tilt, ratio] of [
      [0.45, 0.5, 0.25, 0, 1.4],
      [0.4, 0.55, 0.2, 8, 1.5],
      [0.6, 0.6, 0.3, -12, 1.35],
    ] as const) {
      const t = torso(cx, cy, len, tilt);
      const head = headOf(t, aspect, ratio);
      const r = alignBody(t, head, aspect)!;
      expectVec(applySimilarity(r.transform, unit(head)), TARGET_HEAD);
      expectVec(applySimilarity(r.transform, hipOf(t)), TARGET_HIP_MID);
      expect(r.tiltDeg).toBeCloseTo(tilt, 6);
      expect(r.suspicious).toBe(false);
    }
  });

  it('肩幅・腰幅が変わっても、変換は変わらない（変化が打ち消されない）', () => {
    const narrow = torso(0.5, 0.5, 0.25, 0, 0.25);
    const wide = torso(0.5, 0.5, 0.25, 0, 0.4);
    const head = headOf(narrow, aspect, 1.4);
    const a = alignBody(narrow, head, aspect)!.transform;
    const b = alignBody(wide, head, aspect)!.transform;
    for (const k of ['a', 'b', 'tx', 'ty'] as const) expect(b[k]).toBeCloseTo(a[k], 6);
  });

  it('首をかしげて頭が横にずれても、体は傾かず大きさも変わらない', () => {
    const t = torso(0.5, 0.5, 0.25, 5);
    const a = alignBody(t, headOf(t, aspect, 1.4), aspect)!.transform;
    const b = alignBody(t, headOf(t, aspect, 1.4, 0.04), aspect)!.transform;
    for (const k of ['a', 'b', 'tx', 'ty'] as const) expect(b[k]).toBeCloseTo(a[k], 6);
  });

  it('頭が使えないときは比から見積もり、要確認にする', () => {
    const t = torso(0.5, 0.5, 0.25);
    const good = headOf(t, aspect, 1.5);
    const expected = alignBody(t, good, aspect)!.transform;
    for (const bad of [
      null,
      undefined,
      { ...good, visibility: 0.2 },
      { ...good, y: -0.1 },
      headOf(t, aspect, 0.8),
    ]) {
      const r = alignBody(t, bad, aspect, 1.5)!;
      expect(r.suspicious).toBe(true);
      expect(similarityScale(r.transform)).toBeCloseTo(similarityScale(expected), 6);
    }
  });

  it('縦横比を考えて計算する（横長の写真で傾きを取り違えない）', () => {
    const wideAspect = 4 / 3;
    const t = torso(0.5, 0.6, 0.3, 10, 0.3, wideAspect);
    const r = alignBody(t, headOf(t, wideAspect, 1.4), wideAspect)!;
    expect(r.tiltDeg).toBeCloseTo(10, 6);
    expect(similarityRotationDeg(r.transform)).toBeCloseTo(-10, 6);
  });

  it('上下逆さま・傾きすぎ・小さすぎは要確認', () => {
    for (const t of [torso(0.5, 0.5, 0.25, 180), torso(0.5, 0.5, 0.25, 40), torso(0.5, 0.5, 0.03)]) {
      expect(alignBody(t, headOf(t, aspect, 1.4), aspect)!.suspicious).toBe(true);
    }
  });
});

describe('adjustSimilarity', () => {
  it('中心の点は動かず、大きさと傾きだけが変わる', () => {
    const t = make(1200, 5, 100, 50);
    const p = { x: 0.4, y: 0.6 };
    const pivot = applySimilarity(t, p);
    const r = adjustSimilarity(t, pivot, { scale: 1.5, deg: 10 });
    expectVec(applySimilarity(r, p), pivot);
    expect(similarityScale(r)).toBeCloseTo(1800, 6);
    expect(similarityRotationDeg(r)).toBeCloseTo(15, 6);
  });
  it('移動だけなら、大きさと傾きは変わらない', () => {
    const t = make(1200, 5, 100, 50);
    expect(adjustSimilarity(t, { x: 540, y: 900 }, { dx: 30, dy: -20 })).toEqual({ ...t, tx: 130, ty: 30 });
  });
});

describe('alignAll', () => {
  const thumb = { url: '', width: 270, height: 360 };
  const photo = (ratio: number | null, manual?: Similarity) => {
    const t = torso(0.5, 0.5, 0.25);
    const head = ratio === null ? null : headOf(t, 0.75, ratio);
    return { thumb, manual, pose: { status: 'ok' as const, torso: t, head, poseCount: 1 } };
  };

  it('頭が見えない写真は、本人のほかの写真の比（中央値）で合わせる', () => {
    expect(personalHeadRatio([photo(1.3), photo(1.5), photo(1.35), photo(null)])).toBeCloseTo(1.35, 6);
    expect(personalHeadRatio([photo(null)])).toBe(DEFAULT_HEAD_RATIO);
  });

  it('手動で直した写真は手動の結果を使い、要確認にしない', () => {
    const manual = make(1000, 3, 1, 2);
    const ps: Parameters<typeof alignAll>[0] = [photo(1.4), photo(null, manual)];
    alignAll(ps);
    expect(ps[0]!.align!.source).toBe('auto');
    expect(ps[1]!.align).toEqual({ transform: manual, source: 'manual', suspicious: false });
  });
});

describe('containTransform', () => {
  it('3:4 の写真は出力と同じ縦横比なので、余白なしでぴったり収まる', () => {
    const t = containTransform(0.75);
    expect(similarityScale(t)).toBeCloseTo(1440, 6);
    expectVec(applySimilarity(t, { x: 0, y: 0 }), { x: 0, y: 0 });
    expectVec(applySimilarity(t, { x: 0.75, y: 1 }), { x: 1080, y: 1440 });
  });
  it('3:4 より細長い写真は高さいっぱい、左右に黒', () => {
    const t = containTransform(0.5);
    expect(similarityScale(t)).toBeCloseTo(1440, 6);
    expectVec(applySimilarity(t, { x: 0, y: 0 }), { x: 180, y: 0 });
  });
  it('横長の写真は幅いっぱい、縦は中央', () => {
    const t = containTransform(4 / 3);
    expectVec(applySimilarity(t, { x: 0, y: 0 }), { x: 0, y: (1440 - 1080 * 0.75) / 2 });
    expectVec(applySimilarity(t, { x: 4 / 3, y: 1 }), { x: 1080, y: (1440 + 1080 * 0.75) / 2 });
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

describe('fromStored / toStored', () => {
  it('保存した位置で頭と腰が合っていた写真は、今の基準の配置でも合う', () => {
    const head = { x: 0.4, y: 0.3 };
    const hip = { x: 0.35, y: 0.8 };
    const t = fromStored(fitSimilarity([head, hip], [STORED_HEAD, STORED_HIP_MID])!);
    expectVec(applySimilarity(t, head), TARGET_HEAD);
    expectVec(applySimilarity(t, hip), TARGET_HIP_MID);
  });
  it('保存して読み戻すと元の位置に戻る', () => {
    const t = make(1500, 7, -30, 80);
    const back = fromStored(toStored(t));
    for (const k of ['a', 'b', 'tx', 'ty'] as const) expect(back[k]).toBeCloseTo(t[k], 6);
  });
});
