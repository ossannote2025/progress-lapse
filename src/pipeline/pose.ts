import { FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision';
import { MAX_POSES, VISIBILITY_THRESHOLD } from '../config';
import { evaluatePoses, type PoseResult } from './torso';

/**
 * MediaPipe PoseLandmarker の呼び出し。
 *
 * - WASM とモデルは public/mediapipe/ から自前で配信する（外部CDNを使わない）
 * - @mediapipe/tasks-vision は 0.10.35 に固定している。1.0.0 以降は利用状況のメトリクスを
 *   Google に送る処理が入っており、止めるオプションがないため（THIRD_PARTY_NOTICES.md 参照）
 */

const BASE = `${import.meta.env.BASE_URL}mediapipe`;
const MODEL_PATH = `${BASE}/pose_landmarker_full.task`;

export type Delegate = 'GPU' | 'CPU';

let landmarker: Promise<{ lm: PoseLandmarker; delegate: Delegate }> | null = null;

function hasWebGL2(): boolean {
  try {
    const c = document.createElement('canvas');
    return !!c.getContext('webgl2');
  } catch {
    return false;
  }
}

async function create(): Promise<{ lm: PoseLandmarker; delegate: Delegate }> {
  const fileset = await FilesetResolver.forVisionTasks(`${BASE}/wasm`);
  const make = (delegate: Delegate) =>
    PoseLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: MODEL_PATH, delegate },
      runningMode: 'IMAGE',
      numPoses: MAX_POSES,
    });
  // WebGL が使えない、または GPU での初期化に失敗したら CPU で動かす。
  // 要実機確認：iPhone Safari で GPU（WebGL2）の初期化が通るか。
  if (hasWebGL2()) {
    try {
      return { lm: await make('GPU'), delegate: 'GPU' };
    } catch (e) {
      console.warn('PoseLandmarker: GPU で初期化できなかったため CPU を使います', e);
    }
  }
  return { lm: await make('CPU'), delegate: 'CPU' };
}

/** PoseLandmarker を1つだけ作って使い回す。 */
export function loadPoseLandmarker(): Promise<{ lm: PoseLandmarker; delegate: Delegate }> {
  if (!landmarker) {
    landmarker = create().catch((e) => {
      landmarker = null; // 次に呼ばれたときにやり直せるように
      throw e;
    });
  }
  return landmarker;
}

/** 縮小済みの画像（キャンバス）から胴の4点を取る。 */
export async function detectTorso(image: HTMLCanvasElement): Promise<PoseResult> {
  const { lm } = await loadPoseLandmarker();
  const result = lm.detect(image);
  return evaluatePoses(result.landmarks, image.width / image.height, VISIBILITY_THRESHOLD);
}
