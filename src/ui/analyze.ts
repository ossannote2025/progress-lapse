import { ANALYSIS_LONG_SIDE } from '../config';
import { alignAll } from '../pipeline/autoalign';
import { formatMB } from '../pipeline/eta';
import { decodeScaled, releaseCanvas } from '../pipeline/load';
import type { Photo } from '../pipeline/photos';
import { detectTorso, loadPoseLandmarker } from '../pipeline/pose';
import { state } from '../state';
import * as db from '../storage/db';
import { nextPaint, type ProgressView } from './progress';

/** まだ解析していない写真と、頭の位置を記録していなかった版で保存した写真。 */
function needsAnalysis(p: Photo): boolean {
  return p.pose === undefined || (!!p.pose?.torso && p.pose.head === undefined);
}

async function analyzeOne(p: Photo): Promise<void> {
  const old = p.pose;
  const canvas = await decodeScaled(p.file, ANALYSIS_LONG_SIDE);
  try {
    const pose = canvas ? await detectTorso(canvas) : null;
    // 解析し直して見つからなかったときは、前の結果（胴だけ）を残す
    p.pose = old?.torso && !pose?.torso ? { ...old, head: null } : pose;
    if (p.storeKey && p.pose) void db.patch(p.storeKey, { pose: p.pose });
  } catch (e) {
    console.error(e);
    p.pose = old ? { ...old, head: null } : null;
  } finally {
    if (canvas) releaseCanvas(canvas);
  }
}

/**
 * 解析が要る写真だけを解析し、位置を合わせ直す。
 * 解析用データを読み込めなければ例外を投げる（あとでやり直せる）。
 */
export async function analyzePhotos(progress: ProgressView): Promise<void> {
  const todo = state.photos.filter(needsAnalysis);
  if (todo.length === 0) return;
  progress.busy('位置合わせの準備中');
  await loadPoseLandmarker((s) => {
    if (s.phase === 'download') {
      // 初回だけ約20MBを読み込む（2回目からは端末に保存したものを使う）
      progress.set(s.loaded, s.total, '解析用データを受信中', `${formatMB(s.loaded)} / ${formatMB(s.total)}`);
    } else {
      progress.busy('位置合わせの準備中');
    }
  });
  progress.restart();
  let n = 0;
  const report = () => progress.set(n, todo.length, `位置合わせ中 ${n}/${todo.length}`);
  report();
  await nextPaint();
  // 1枚ずつ順に処理する（大きな写真を同時にデコードしない）
  for (const p of todo) {
    // 待っている間に削除された写真は飛ばす
    if (state.photos.includes(p)) await analyzeOne(p);
    n++;
    // 最初の1枚は GPU の準備などで遅いので、残り時間は2枚目から測る
    if (n === 1) progress.restart(1);
    report();
    await nextPaint();
  }
  alignAll(state.photos);
}
