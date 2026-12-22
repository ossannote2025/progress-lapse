/**
 * 姿勢推定の結果から、位置合わせに使う胴の4点（両肩・両腰）を取り出す（純粋な関数）。
 * MediaPipe には依存しない。
 */

/** 正規化座標（画像の幅・高さに対する 0〜1）。 */
export interface Landmark {
  x: number;
  y: number;
  visibility?: number;
}

export interface TorsoPoint {
  x: number;
  y: number;
  visibility: number;
}

/**
 * 胴の4点。左右は「画像の上での左右」（x が小さい方が Left）。
 * 鏡で撮った写真は左右が反転していることがあるので、MediaPipe の「体の左右」ではなく
 * 画像上の位置でそろえる（取り違えると位置合わせの回転が180度ずれる）。
 */
export interface Torso {
  shoulderLeft: TorsoPoint;
  shoulderRight: TorsoPoint;
  hipLeft: TorsoPoint;
  hipRight: TorsoPoint;
}

export type PoseStatus = 'ok' | 'review' | 'none';

export interface PoseResult {
  /** ok：4点とも十分見えている / review：要確認 / none：人が見つからない */
  status: PoseStatus;
  torso: Torso | null;
  /**
   * 頭の位置（両耳の中点）。取れなければ null。
   * undefined は、頭を使っていなかった版で保存した結果（解析し直して埋める）
   */
  head?: TorsoPoint | null;
  /** 検出された人数 */
  poseCount: number;
}

/** BlazePose の33点のうち使う番号 */
export const LM = {
  leftEar: 7,
  rightEar: 8,
  leftShoulder: 11,
  rightShoulder: 12,
  leftElbow: 13,
  rightElbow: 14,
  leftWrist: 15,
  rightWrist: 16,
  leftHip: 23,
  rightHip: 24,
} as const;

/**
 * 複数の人が検出されたとき、画像の中で一番大きい人（全ランドマークの外接矩形の面積）を選ぶ。
 * aspect は 画像の幅 / 高さ（正規化座標を実際の面積に直すため）。
 */
export function pickLargestPose(poses: Landmark[][], aspect: number): number {
  let best = -1;
  let bestArea = -1;
  poses.forEach((lms, i) => {
    if (lms.length === 0) return;
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const p of lms) {
      const x = Math.min(1, Math.max(0, p.x));
      const y = Math.min(1, Math.max(0, p.y));
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
    const area = (x1 - x0) * aspect * (y1 - y0);
    if (area > bestArea) {
      bestArea = area;
      best = i;
    }
  });
  return best;
}

const toPoint = (p: Landmark | undefined): TorsoPoint | null =>
  p && Number.isFinite(p.x) && Number.isFinite(p.y)
    ? { x: p.x, y: p.y, visibility: p.visibility ?? 0 }
    : null;

/** x の小さい方を Left にして返す。 */
function byX(a: TorsoPoint, b: TorsoPoint): [TorsoPoint, TorsoPoint] {
  return a.x <= b.x ? [a, b] : [b, a];
}

/** 1人分のランドマーク（33点）から胴の4点を取り出す。足りなければ null。 */
export function extractTorso(lms: Landmark[]): Torso | null {
  const ls = toPoint(lms[LM.leftShoulder]);
  const rs = toPoint(lms[LM.rightShoulder]);
  const lh = toPoint(lms[LM.leftHip]);
  const rh = toPoint(lms[LM.rightHip]);
  if (!ls || !rs || !lh || !rh) return null;
  const [shoulderLeft, shoulderRight] = byX(ls, rs);
  const [hipLeft, hipRight] = byX(lh, rh);
  return { shoulderLeft, shoulderRight, hipLeft, hipRight };
}

/**
 * 頭の位置として両耳の中点を返す。鼻や目より、うつむき・横向きで動きにくい。
 * 横向きでは片耳が隠れるので、visibility は見えている方の値を使う。
 */
export function extractHead(lms: Landmark[]): TorsoPoint | null {
  const l = toPoint(lms[LM.leftEar]);
  const r = toPoint(lms[LM.rightEar]);
  if (!l || !r) return null;
  return {
    x: (l.x + r.x) / 2,
    y: (l.y + r.y) / 2,
    visibility: Math.max(l.visibility, r.visibility),
  };
}

export function torsoPoints(t: Torso): TorsoPoint[] {
  return [t.shoulderLeft, t.shoulderRight, t.hipLeft, t.hipRight];
}

/** 腕1本（ひじ・手首）。撮影のお手本にだけ使い、位置合わせの計算には使わない。 */
export interface Arm {
  elbow: TorsoPoint | null;
  wrist: TorsoPoint | null;
}

/** 両腕。左右は Torso と同じく「画像の上での左右」（肩の x が小さい方が left）。 */
export interface Arms {
  left: Arm;
  right: Arm;
}

/** 腕の点を取り出す。左右は肩の位置で決める（手は体の反対側に来ることがあるため）。 */
export function extractArms(lms: Landmark[]): Arms | null {
  const ls = toPoint(lms[LM.leftShoulder]);
  const rs = toPoint(lms[LM.rightShoulder]);
  if (!ls || !rs) return null;
  const l: Arm = { elbow: toPoint(lms[LM.leftElbow]), wrist: toPoint(lms[LM.leftWrist]) };
  const r: Arm = { elbow: toPoint(lms[LM.rightElbow]), wrist: toPoint(lms[LM.rightWrist]) };
  return ls.x <= rs.x ? { left: l, right: r } : { left: r, right: l };
}

/** 検出結果（全員分）から PoseResult を作る。 */
export function evaluatePoses(poses: Landmark[][], aspect: number, threshold: number): PoseResult {
  const i = pickLargestPose(poses, aspect);
  if (i < 0) return { status: 'none', torso: null, poseCount: 0 };
  const torso = extractTorso(poses[i]!);
  if (!torso) return { status: 'none', torso: null, poseCount: poses.length };
  const ok = torsoPoints(torso).every((p) => p.visibility >= threshold);
  return { status: ok ? 'ok' : 'review', torso, head: extractHead(poses[i]!), poseCount: poses.length };
}
