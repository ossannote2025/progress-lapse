/**
 * 撮影のお手本と、今カメラに映っている体を比べる計算（純粋な関数）。
 *
 * カメラの画面は出力キャンバス（1080×1440）と同じ枠として扱い、すべてその px で比べる。
 * お手本と同じ位置に立って撮れば、あとの自動の位置合わせでほとんど動かさずに済む。
 *
 * 腕（ひじ・手首）はお手本を見せるためだけに使う。写真の位置合わせ（align.ts）には使わない。
 */
import {
  DEFAULT_HEAD_RATIO,
  GUIDE_TOLERANCE,
  OUTPUT_HEIGHT,
  OUTPUT_WIDTH,
  TARGET_HEAD,
  TARGET_HIP_MID,
  VISIBILITY_THRESHOLD,
} from '../config';
import {
  applySimilarity,
  bodyAxis,
  fitSimilarity,
  type Similarity,
  similarityRotationDeg,
  similarityScale,
  type Vec,
} from './align';
import type { Arm, Arms, PoseResult, TorsoPoint } from './torso';

export type Side = 'left' | 'right';
const SIDES: Side[] = ['left', 'right'];

export interface GuideArm {
  shoulder: Vec;
  elbow: Vec | null;
  wrist: Vec | null;
}

/** 出力キャンバス上の体。見えていない点は null。左右は画面の上での左右。 */
export interface GuideBody {
  /** 中心線の上端（頭の高さ）と腰の中点 */
  top: Vec;
  hip: Vec;
  hips: { left: Vec; right: Vec };
  arms: Record<Side, GuideArm>;
}

/** カメラの画面（3:4）の、高さを1とした単位 → 出力キャンバスの px。 */
export const LIVE_TRANSFORM: Similarity = { a: OUTPUT_HEIGHT, b: 0, tx: 0, ty: 0 };
export const LIVE_ASPECT = OUTPUT_WIDTH / OUTPUT_HEIGHT;

/** お手本の写真がないときの目標（位置合わせの基準の配置）。 */
export const DEFAULT_TARGET = { top: TARGET_HEAD, hip: TARGET_HIP_MID };

/** 検出結果を出力キャンバスの座標に直す。肩と腰がはっきり見えていなければ null。 */
export function toGuideBody(
  { pose, arms }: { pose: PoseResult; arms: Arms | null },
  aspect: number,
  t: Similarity,
  ratio: number = DEFAULT_HEAD_RATIO,
): GuideBody | null {
  if (pose.status !== 'ok' || !pose.torso) return null;
  const axis = bodyAxis(pose.torso, pose.head, aspect, ratio);
  if (!axis) return null;
  const at = (p: Vec): Vec => applySimilarity(t, { x: p.x * aspect, y: p.y });
  const seen = (p: TorsoPoint | null | undefined): Vec | null =>
    p && p.visibility >= VISIBILITY_THRESHOLD ? at(p) : null;
  const arm = (shoulder: TorsoPoint, a: Arm | undefined): GuideArm => {
    const elbow = seen(a?.elbow);
    // ひじが見えなければ、その先の手も信用しない
    return { shoulder: at(shoulder), elbow, wrist: elbow && seen(a?.wrist) };
  };
  const { shoulderLeft, shoulderRight, hipLeft, hipRight } = pose.torso;
  return {
    top: applySimilarity(t, axis.top),
    hip: applySimilarity(t, axis.hip),
    hips: { left: at(hipLeft), right: at(hipRight) },
    arms: { left: arm(shoulderLeft, arms?.left), right: arm(shoulderRight, arms?.right) },
  };
}

export type PositionIssue = 'closer' | 'back' | 'left' | 'right' | 'up' | 'down' | 'tilt';

export interface ArmIssue {
  side: Side;
  part: 'elbow' | 'wrist';
  move: 'up' | 'down' | 'out' | 'in';
}

export interface GuideCheck {
  position: PositionIssue | null;
  arms: ArmIssue[];
  /** お手本に写っている腕の点を、すべて確かめられたか */
  armsChecked: boolean;
}

const mid = (a: Vec, b: Vec): Vec => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/**
 * 今の体を、目標の位置・お手本の腕と比べる。position は直す順に1つだけ返す。
 * 腕は、立ち位置のずれを取り除いてから比べる（位置がずれていても、腕の形だけを見られる）。
 */
export function checkGuide(
  live: GuideBody,
  target: { top: Vec; hip: Vec },
  refArms: Record<Side, GuideArm> | null,
): GuideCheck {
  const fit = fitSimilarity([live.top, live.hip], [target.top, target.hip]);
  if (!fit) return { position: null, arms: [], armsChecked: false };

  const tol = GUIDE_TOLERANCE;
  const scale = similarityScale(fit);
  const from = mid(live.top, live.hip);
  const to = mid(target.top, target.hip);
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  let position: PositionIssue | null = null;
  if (scale > 1 + tol.scale) position = 'closer';
  else if (scale < 1 - tol.scale) position = 'back';
  else if (Math.abs(dx) > tol.x) position = dx > 0 ? 'right' : 'left';
  else if (Math.abs(dy) > tol.y) position = dy > 0 ? 'down' : 'up';
  else if (Math.abs(similarityRotationDeg(fit)) > tol.tiltDeg) position = 'tilt';

  const arms: ArmIssue[] = [];
  let compared = 0;
  let missing = 0;
  for (const side of SIDES) {
    for (const part of ['elbow', 'wrist'] as const) {
      const want = refArms?.[side][part];
      if (!want) continue;
      const now = live.arms[side][part];
      if (!now) {
        missing++;
        continue;
      }
      compared++;
      const p = applySimilarity(fit, now);
      const ax = want.x - p.x;
      const ay = want.y - p.y;
      if (Math.hypot(ax, ay) <= tol.arm) continue;
      const outward = side === 'left' ? ax < 0 : ax > 0;
      const move =
        Math.abs(ay) >= Math.abs(ax) ? (ay < 0 ? 'up' : 'down') : outward ? 'out' : 'in';
      arms.push({ side, part, move });
    }
  }
  return { position, arms, armsChecked: compared > 0 && missing === 0 };
}

const POSITION_TEXT: Record<PositionIssue, string> = {
  closer: 'もう少し近づいてください',
  back: 'もう少し離れてください',
  left: '画面の左へ寄ってください',
  right: '画面の右へ寄ってください',
  // 体を画面の上へ動かすには、カメラを下げる
  up: 'スマホを少し下げてください',
  down: 'スマホを少し上げてください',
  tilt: '傾いています。まっすぐにしてください',
};
const MOVE_TEXT: Record<ArmIssue['move'], string> = { up: '上', down: '下', out: '外', in: '内' };

/** 画面に出す一言。直すことがなければ「合っています」。 */
export function guideText(c: GuideCheck): string {
  if (c.position) return POSITION_TEXT[c.position];
  const a = c.arms[0];
  if (a) {
    const side = a.side === 'left' ? '左' : '右';
    const part = a.part === 'elbow' ? 'ひじ' : '手';
    return `画面の${side}の${part}をもう少し${MOVE_TEXT[a.move]}へ`;
  }
  return c.armsChecked ? '位置も腕も合っています' : '位置は合っています';
}

/** 幅 w・高さ h の映像から、中央を縦横比 aspect で切り取る範囲。 */
export function centerCrop(
  w: number,
  h: number,
  aspect: number,
): { x: number; y: number; width: number; height: number } {
  const width = Math.min(w, h * aspect);
  const height = Math.min(h, w / aspect);
  return { x: (w - width) / 2, y: (h - height) / 2, width, height };
}
