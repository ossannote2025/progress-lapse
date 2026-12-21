/**
 * 位置合わせの計算（純粋な関数）。
 *
 * 座標系：
 * - 写真側は「高さを1とした単位」（x は 0〜幅/高さ、y は 0〜1）。MediaPipe の正規化座標は
 *   x を幅で、y を高さで割っているので縦横で単位が違う。相似変換は縦横同じ単位で計算する必要が
 *   あるため、x に縦横比を掛けてこの座標系に直す。
 * - 出力側は出力キャンバスの px（1080×1920）。
 *
 * 相似変換（拡大縮小・回転・平行移動のみ）は q = (a + ib)·p + (tx + i·ty) の形で持つ
 * （複素数として掛け算すると、a, b が「拡大率×回転」を表す）。せん断・遠近・反転は入らない。
 */
import {
  MAX_TORSO_TILT_DEG,
  MIN_TORSO_LENGTH,
  OUTPUT_HEIGHT,
  OUTPUT_WIDTH,
  TARGET_HIP_MID,
  TARGET_SHOULDER_MID,
} from '../config';
import type { Torso } from './torso';

export interface Vec {
  x: number;
  y: number;
}

/** q.x = a·p.x − b·p.y + tx, q.y = b·p.x + a·p.y + ty */
export interface Similarity {
  a: number;
  b: number;
  tx: number;
  ty: number;
}

export function applySimilarity(t: Similarity, p: Vec): Vec {
  return { x: t.a * p.x - t.b * p.y + t.tx, y: t.b * p.x + t.a * p.y + t.ty };
}

export function similarityScale(t: Similarity): number {
  return Math.hypot(t.a, t.b);
}

/** 回転角（度）。時計回りが正（画面の y は下向きのため）。 */
export function similarityRotationDeg(t: Similarity): number {
  return (Math.atan2(t.b, t.a) * 180) / Math.PI;
}

/**
 * 点の対応 src[i] → dst[i] から、二乗誤差が最小になる相似変換を求める（Umeyama 法の2次元版）。
 * 2次元では複素数の最小二乗として閉じた式で解ける：
 *   m = Σ conj(s_i)·d_i / Σ |s_i|²（s, d は重心を引いた座標）、t = μd − m·μs
 * 反転（鏡像）は解に入らない。点が2つ未満、または src がすべて同じ点なら null。
 */
export function fitSimilarity(src: Vec[], dst: Vec[]): Similarity | null {
  const n = src.length;
  if (n < 2 || dst.length !== n) return null;
  let msx = 0;
  let msy = 0;
  let mdx = 0;
  let mdy = 0;
  for (let i = 0; i < n; i++) {
    msx += src[i]!.x;
    msy += src[i]!.y;
    mdx += dst[i]!.x;
    mdy += dst[i]!.y;
  }
  msx /= n;
  msy /= n;
  mdx /= n;
  mdy /= n;
  let numRe = 0;
  let numIm = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    const sx = src[i]!.x - msx;
    const sy = src[i]!.y - msy;
    const dx = dst[i]!.x - mdx;
    const dy = dst[i]!.y - mdy;
    // conj(s)·d = (sx − i·sy)(dx + i·dy)
    numRe += sx * dx + sy * dy;
    numIm += sx * dy - sy * dx;
    den += sx * sx + sy * sy;
  }
  if (!(den > 1e-12)) return null;
  const a = numRe / den;
  const b = numIm / den;
  return { a, b, tx: mdx - (a * msx - b * msy), ty: mdy - (b * msx + a * msy) };
}

const mid = (p: Vec, q: Vec): Vec => ({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 });

/** 胴の4点（正規化座標）から、肩の中点・腰の中点を「高さを1とした単位」で返す。 */
export function torsoMidpoints(t: Torso, aspect: number): { shoulder: Vec; hip: Vec } {
  const u = (p: Vec): Vec => ({ x: p.x * aspect, y: p.y });
  return {
    shoulder: u(mid(t.shoulderLeft, t.shoulderRight)),
    hip: u(mid(t.hipLeft, t.hipRight)),
  };
}

export interface AlignResult {
  transform: Similarity;
  /** 胴の傾き（度）。0 なら肩の中点が腰の中点の真上 */
  tiltDeg: number;
  /** 胴の長さ（画像の高さに対する割合） */
  torsoLength: number;
  /** 傾きが大きすぎる、または胴が小さすぎる */
  suspicious: boolean;
}

/**
 * 胴の4点から位置合わせの変換を求める。
 * 4点から肩の中点・腰の中点を作り、それぞれ基準の位置（config.ts）に重ねる。
 * 4点すべてを固定の型に合わせると、肩幅が広がったときにその分だけ体が縮められて
 * 変化が見えにくくなるため、胴の軸（中点どうし）だけで合わせる。
 */
export function alignTorso(t: Torso, aspect: number): AlignResult | null {
  const { shoulder, hip } = torsoMidpoints(t, aspect);
  const transform = fitSimilarity([shoulder, hip], [TARGET_SHOULDER_MID, TARGET_HIP_MID]);
  if (!transform) return null;
  const torsoLength = Math.hypot(hip.x - shoulder.x, hip.y - shoulder.y);
  // 肩→腰が真下（+y）を向いているときを 0 度とする
  const tiltDeg = (Math.atan2(-(hip.x - shoulder.x), hip.y - shoulder.y) * 180) / Math.PI;
  const suspicious = Math.abs(tiltDeg) > MAX_TORSO_TILT_DEG || torsoLength < MIN_TORSO_LENGTH;
  return { transform, tiltDeg, torsoLength, suspicious };
}

/** 胴が取れなかった写真用：写真全体が収まるように中央に置く（余白は黒）。 */
export function containTransform(aspect: number): Similarity {
  const s = Math.min(OUTPUT_WIDTH / aspect, OUTPUT_HEIGHT);
  return { a: s, b: 0, tx: (OUTPUT_WIDTH - s * aspect) / 2, ty: (OUTPUT_HEIGHT - s) / 2 };
}

/**
 * 高さ sourceHeight px の画像を描くときの canvas の setTransform 引数。
 * 画像の px を「高さを1とした単位」に直してから相似変換を掛ける。
 * outScale は出力キャンバスの縮小率（プレビューを 1/4 で描くなら 0.25）。
 */
export function canvasMatrix(
  t: Similarity,
  sourceHeight: number,
  outScale = 1,
): [number, number, number, number, number, number] {
  const k = outScale / sourceHeight;
  return [t.a * k, t.b * k, -t.b * k, t.a * k, t.tx * outScale, t.ty * outScale];
}

/**
 * 出力 1080×1920 で拡大しすぎにならないために必要な、写真の長辺の px。
 * 拡大率 s（高さ1あたりの出力 px）なら、写真の高さが s px あれば等倍になる。
 */
export function sourceLongSideFor(t: Similarity, aspect: number, max: number): number {
  const s = similarityScale(t);
  const longSide = Math.ceil(s * Math.max(aspect, 1));
  return Math.max(1, Math.min(max, longSide));
}
