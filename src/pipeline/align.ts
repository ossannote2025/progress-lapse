/**
 * 位置合わせの計算（純粋な関数）。
 *
 * 座標系：
 * - 写真側は「高さを1とした単位」（x は 0〜幅/高さ、y は 0〜1）。MediaPipe の正規化座標は
 *   x を幅で、y を高さで割っているので縦横で単位が違う。相似変換は縦横同じ単位で計算する必要が
 *   あるため、x に縦横比を掛けてこの座標系に直す。
 * - 出力側は出力キャンバスの px（1080×1440）。
 *
 * 相似変換（拡大縮小・回転・平行移動のみ）は q = (a + ib)·p + (tx + i·ty) の形で持つ
 * （複素数として掛け算すると、a, b が「拡大率×回転」を表す）。せん断・遠近・反転は入らない。
 */
import {
  DEFAULT_HEAD_RATIO,
  HEAD_RATIO_RANGE,
  MAX_TORSO_TILT_DEG,
  MIN_TORSO_LENGTH,
  OUTPUT_HEIGHT,
  OUTPUT_WIDTH,
  STORED_HEAD,
  STORED_HIP_MID,
  TARGET_HEAD,
  TARGET_HIP_MID,
  VISIBILITY_THRESHOLD,
} from '../config';
import type { Torso, TorsoPoint } from './torso';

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
  /** 傾きが大きすぎる、胴が小さすぎる、または頭の高さを見積もりで決めた */
  suspicious: boolean;
}

/** 体の中心線：腰の中点と、そこから肩の中点へ向かう単位ベクトル。 */
function centerLine(t: Torso, aspect: number): { hip: Vec; up: Vec; torsoLength: number } | null {
  const { shoulder, hip } = torsoMidpoints(t, aspect);
  const torsoLength = Math.hypot(shoulder.x - hip.x, shoulder.y - hip.y);
  if (!(torsoLength > 1e-6)) return null;
  const up = { x: (shoulder.x - hip.x) / torsoLength, y: (shoulder.y - hip.y) / torsoLength };
  return { hip, up, torsoLength };
}

/**
 * 「頭〜腰」の長さが「肩〜腰」の何倍か。長さは中心線に沿って測る（首をかしげても変わりにくい）。
 * 頭が写っていない・隠れている・値が体としておかしいときは null。
 */
export function headRatio(
  t: Torso,
  head: TorsoPoint | null | undefined,
  aspect: number,
): number | null {
  const line = centerLine(t, aspect);
  if (!line || !head || head.visibility < VISIBILITY_THRESHOLD) return null;
  if (head.x < 0 || head.x > 1 || head.y < 0 || head.y > 1) return null;
  const along =
    (head.x * aspect - line.hip.x) * line.up.x + (head.y - line.hip.y) * line.up.y;
  const ratio = along / line.torsoLength;
  return ratio >= HEAD_RATIO_RANGE[0] && ratio <= HEAD_RATIO_RANGE[1] ? ratio : null;
}

/**
 * 体の中心線の両端（頭の高さと腰の中点）を「高さを1とした単位」で返す。
 * measured は頭が写真から測れたか（false なら肩〜腰 × fallbackRatio で見積もった値）。
 */
export function bodyAxis(
  t: Torso,
  head: TorsoPoint | null | undefined,
  aspect: number,
  fallbackRatio: number = DEFAULT_HEAD_RATIO,
): { top: Vec; hip: Vec; up: Vec; torsoLength: number; measured: boolean } | null {
  const line = centerLine(t, aspect);
  if (!line) return null;
  const { hip, up, torsoLength } = line;
  const ratio = headRatio(t, head, aspect);
  const length = torsoLength * (ratio ?? fallbackRatio);
  const top = { x: hip.x + up.x * length, y: hip.y + up.y * length };
  return { top, hip, up, torsoLength, measured: ratio !== null };
}

/**
 * 位置合わせの変換を求める。
 * 向きと左右の位置は体の中心線、大きさは中心線に沿った「頭〜腰」の長さで決める。
 * 肩幅・腰幅は体型で変わるので使わない（使うと変化が打ち消される）。
 * 頭が使えない写真は、肩〜腰の長さ × fallbackRatio を「頭〜腰」の長さとみなし、要確認にする。
 */
export function alignBody(
  t: Torso,
  head: TorsoPoint | null | undefined,
  aspect: number,
  fallbackRatio: number = DEFAULT_HEAD_RATIO,
): AlignResult | null {
  const axis = bodyAxis(t, head, aspect, fallbackRatio);
  if (!axis) return null;
  const { top, hip, up, torsoLength, measured } = axis;
  const transform = fitSimilarity([top, hip], [TARGET_HEAD, TARGET_HIP_MID]);
  if (!transform) return null;
  // 腰→肩が真上（−y）を向いているときを 0 度とする
  const tiltDeg = (Math.atan2(up.x, -up.y) * 180) / Math.PI;
  const suspicious =
    !measured ||
    Math.abs(tiltDeg) > MAX_TORSO_TILT_DEG ||
    torsoLength < MIN_TORSO_LENGTH;
  return { transform, tiltDeg, torsoLength, suspicious };
}

/**
 * 手動補正：出力キャンバス上の点 pivot を中心に scale 倍・deg 度回転し、(dx, dy) だけ動かす。
 * 相似変換どうしの合成なので、体の縦横比は変わらない。
 */
export function adjustSimilarity(
  t: Similarity,
  pivot: Vec,
  { scale = 1, deg = 0, dx = 0, dy = 0 }: { scale?: number; deg?: number; dx?: number; dy?: number },
): Similarity {
  const r = (deg * Math.PI) / 180;
  const c = scale * Math.cos(r);
  const s = scale * Math.sin(r);
  const x = t.tx - pivot.x;
  const y = t.ty - pivot.y;
  return {
    a: c * t.a - s * t.b,
    b: s * t.a + c * t.b,
    tx: c * x - s * y + pivot.x + dx,
    ty: s * x + c * y + pivot.y + dy,
  };
}

const STORED_SCALE =
  (TARGET_HIP_MID.y - TARGET_HEAD.y) / (STORED_HIP_MID.y - STORED_HEAD.y);

/** 端末内に保存した位置（STORED_* の配置）→ 今の基準の配置での位置。 */
export function fromStored(t: Similarity): Similarity {
  return adjustSimilarity(t, STORED_HIP_MID, {
    scale: STORED_SCALE,
    dx: TARGET_HIP_MID.x - STORED_HIP_MID.x,
    dy: TARGET_HIP_MID.y - STORED_HIP_MID.y,
  });
}

/** 今の基準の配置での位置 → 端末内に保存する位置（fromStored の逆）。 */
export function toStored(t: Similarity): Similarity {
  return adjustSimilarity(t, TARGET_HIP_MID, {
    scale: 1 / STORED_SCALE,
    dx: STORED_HIP_MID.x - TARGET_HIP_MID.x,
    dy: STORED_HIP_MID.y - TARGET_HIP_MID.y,
  });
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
 * 出力 1080×1440 で拡大しすぎにならないために必要な、写真の長辺の px。
 * 拡大率 s（高さ1あたりの出力 px）なら、写真の高さが s px あれば等倍になる。
 */
export function sourceLongSideFor(t: Similarity, aspect: number, max: number): number {
  const s = similarityScale(t);
  const longSide = Math.ceil(s * Math.max(aspect, 1));
  return Math.max(1, Math.min(max, longSide));
}
