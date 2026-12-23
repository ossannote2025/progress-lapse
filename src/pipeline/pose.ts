import { FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision';
import { MAX_POSES, VISIBILITY_THRESHOLD } from '../config';
import type { PersonMask } from './background';
import { assetSize, assetsSaved, loadAsset } from './assets';
import { type Arms, evaluatePoses, extractArms, pickLargestPose, type PoseResult } from './torso';

/**
 * MediaPipe PoseLandmarker の呼び出し。
 *
 * - WASM とモデルは public/mediapipe/ から自前で配信する（外部CDNを使わない）
 * - @mediapipe/tasks-vision は 0.10.35 に固定している。1.0.0 以降は利用状況のメトリクスを
 *   Google に送る処理が入っており、止めるオプションがないため（THIRD_PARTY_NOTICES.md 参照）
 * - 進み具合を出して端末に保存するため、WASM とモデルは自分で読み込んでから（assets.ts） MediaPipe に渡す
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

type Fileset = Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>;
interface Assets {
  fileset: Fileset;
  wasm: Uint8Array;
  model: Uint8Array;
}

let assets: Promise<Assets> | null = null;
let downloadState = { loaded: 0, total: 0 };
const downloadListeners = new Set<() => void>();

// SIMD の有無に合わせて、読むべき WASM のパスが決まる
const resolveFileset = () => FilesetResolver.forVisionTasks(`${BASE}/wasm`);

async function fetchAssets(): Promise<Assets> {
  const fileset = await resolveFileset();
  const urls = [fileset.wasmBinaryPath, MODEL_PATH] as const;
  const loaded = [0, 0];
  const total = assetSize(urls[0]) + assetSize(urls[1]);
  const report = (i: number, n: number) => {
    loaded[i] = n;
    downloadState = { loaded: Math.min(total, loaded[0]! + loaded[1]!), total };
    for (const f of downloadListeners) f();
  };
  report(0, 0);
  const [wasm, model] = await Promise.all([
    loadAsset(urls[0], (n) => report(0, n)),
    loadAsset(urls[1], (n) => report(1, n)),
  ]);
  return { fileset, wasm, model };
}

/** ダウンロードを1回だけ行う（先読みと位置合わせで共有する）。失敗したら次に呼ばれたときにやり直す。 */
function loadAssets(): Promise<Assets> {
  assets ??= fetchAssets().catch((e) => {
    assets = null;
    throw e;
  });
  return assets;
}

/** 解析用データを裏で先に読んでおく。失敗しても位置合わせでやり直すので、ここでは無視する。 */
export function preloadPoseAssets(): void {
  if (!landmarker) loadAssets().catch(() => {});
}

/** 解析用データをこれからダウンロードする必要があるか。 */
export async function needsPoseDownload(): Promise<boolean> {
  if (landmarker || assets) return false;
  const fileset = await resolveFileset();
  return !(await assetsSaved([fileset.wasmBinaryPath, MODEL_PATH]));
}

async function create(
  onProgress?: (p: LoadProgress) => void,
): Promise<{ lm: PoseLandmarker; delegate: Delegate }> {
  const report = () => onProgress?.({ phase: 'download', ...downloadState });
  downloadListeners.add(report);
  let loaded: Assets;
  try {
    const pending = loadAssets();
    if (downloadState.loaded < downloadState.total) report();
    loaded = await pending;
  } finally {
    downloadListeners.delete(report);
  }
  const { fileset, wasm, model } = loaded;
  assets = null; // MediaPipe に渡したあとは要らないので、メモリを解放できるようにする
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

/** 縮小済みの画像（キャンバス）から頭と胴の位置を取る。 */
export async function detectTorso(image: HTMLCanvasElement): Promise<PoseResult> {
  const { lm } = await loadPoseLandmarker();
  const result = lm.detect(image);
  return evaluatePoses(result.landmarks, image.width / image.height, VISIBILITY_THRESHOLD);
}

let masksOn = false;

/** 人物マスクを出すかを切り替える。ふだんは要らず、遅くなるので、使う間だけ出す。 */
export async function setPersonMasks(on: boolean): Promise<void> {
  if (masksOn === on) return;
  const { lm } = await loadPoseLandmarker();
  await lm.setOptions({ outputSegmentationMasks: on });
  masksOn = on;
}

/**
 * 本人（一番大きく写っている人）だけの人物マスクを取る。見つからなければ null。
 * 先に setPersonMasks(true) を済ませておくこと。
 * 要実機確認：iPhone Safari でマスクを読み出せること（GPU からの読み出し）。
 */
export async function segmentPerson(image: HTMLCanvasElement): Promise<PersonMask | null> {
  const { lm } = await loadPoseLandmarker();
  const result = lm.detect(image);
  try {
    const i = pickLargestPose(result.landmarks, image.width / image.height);
    if (i < 0) return null;
    const mask = result.segmentationMasks?.[i];
    if (!mask) throw new Error('人物の切り出しを使えません');
    return { data: mask.getAsFloat32Array().slice(), width: mask.width, height: mask.height };
  } finally {
    result.close();
  }
}

/** 撮影のお手本用：頭と胴に加えて、同じ人の腕の位置も取る。先に loadPoseLandmarker を済ませておくこと。 */
export async function detectBody(
  image: HTMLCanvasElement,
): Promise<{ pose: PoseResult; arms: Arms | null }> {
  const { lm } = await loadPoseLandmarker();
  const { landmarks } = lm.detect(image);
  const aspect = image.width / image.height;
  const i = pickLargestPose(landmarks, aspect);
  return {
    pose: evaluatePoses(landmarks, aspect, VISIBILITY_THRESHOLD),
    arms: i < 0 ? null : extractArms(landmarks[i]!),
  };
}
