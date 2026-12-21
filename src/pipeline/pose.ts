import { FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision';
import { MAX_POSES, VISIBILITY_THRESHOLD } from '../config';
import { evaluatePoses, type PoseResult } from './torso';

/**
 * MediaPipe PoseLandmarker の呼び出し。
 *
 * - WASM とモデルは public/mediapipe/ から自前で配信する（外部CDNを使わない）
 * - @mediapipe/tasks-vision は 0.10.35 に固定している。1.0.0 以降は利用状況のメトリクスを
 *   Google に送る処理が入っており、止めるオプションがないため（THIRD_PARTY_NOTICES.md 参照）
 * - 読み込みの進み具合を出すため、WASM とモデルは自分で fetch してから MediaPipe に渡す
 *   （WASM は blob: URL、モデルはバッファとして渡すので、二重にダウンロードしない）
 */

const BASE = `${import.meta.env.BASE_URL}mediapipe`;
const MODEL_FILE = 'pose_landmarker_full.task';
const MODEL_PATH = `${BASE}/${MODEL_FILE}`;

export type Delegate = 'GPU' | 'CPU';

/** 読み込みの進み具合。phase が 'download' の間は loaded / total バイト */
export type LoadProgress =
  | { phase: 'download'; loaded: number; total: number }
  | { phase: 'init' };

let landmarker: Promise<{ lm: PoseLandmarker; delegate: Delegate }> | null = null;

function hasWebGL2(): boolean {
  try {
    const c = document.createElement('canvas');
    return !!c.getContext('webgl2');
  } catch {
    return false;
  }
}

/** 本体を少しずつ読み、読んだバイト数を知らせる。 */
async function fetchBytes(url: string, onBytes: (n: number) => void): Promise<Uint8Array> {
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`${url} を読み込めませんでした（${res.status}）`);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    n += value.byteLength;
    onBytes(n);
  }
  const out = new Uint8Array(n);
  let p = 0;
  for (const c of chunks) {
    out.set(c, p);
    p += c.byteLength;
  }
  return out;
}

const fileName = (path: string) => path.split('/').pop() ?? '';

async function create(
  onProgress?: (p: LoadProgress) => void,
): Promise<{ lm: PoseLandmarker; delegate: Delegate }> {
  // SIMD の有無に合わせて、読むべき WASM のパスが決まる
  const fileset = await FilesetResolver.forVisionTasks(`${BASE}/wasm`);
  const wasmTotal = __MEDIAPIPE_SIZES__[fileName(fileset.wasmBinaryPath)] ?? 0;
  const modelTotal = __MEDIAPIPE_SIZES__[MODEL_FILE] ?? 0;
  const total = wasmTotal + modelTotal;
  let wasmLoaded = 0;
  let modelLoaded = 0;
  const report = () =>
    onProgress?.({ phase: 'download', loaded: Math.min(total, wasmLoaded + modelLoaded), total });
  report();

  const [wasm, model] = await Promise.all([
    fetchBytes(fileset.wasmBinaryPath, (n) => {
      wasmLoaded = n;
      report();
    }),
    fetchBytes(MODEL_PATH, (n) => {
      modelLoaded = n;
      report();
    }),
  ]);
  onProgress?.({ phase: 'init' });

  const wasmUrl = URL.createObjectURL(new Blob([wasm as BlobPart], { type: 'application/wasm' }));
  const make = (delegate: Delegate) =>
    PoseLandmarker.createFromOptions(
      { ...fileset, wasmBinaryPath: wasmUrl },
      {
        // 失敗して作り直すときのために、毎回コピーを渡す
        baseOptions: { modelAssetBuffer: new Uint8Array(model), delegate },
        runningMode: 'IMAGE',
        numPoses: MAX_POSES,
      },
    );
  try {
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
  } finally {
    URL.revokeObjectURL(wasmUrl);
  }
}

/** PoseLandmarker を1つだけ作って使い回す。進み具合は最初に呼んだ側にだけ知らせる。 */
export function loadPoseLandmarker(
  onProgress?: (p: LoadProgress) => void,
): Promise<{ lm: PoseLandmarker; delegate: Delegate }> {
  if (!landmarker) {
    landmarker = create(onProgress).catch((e) => {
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
