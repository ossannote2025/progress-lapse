/**
 * 動画の書き出し。
 *
 * - 基本は WebCodecs の VideoEncoder（H.264）＋ MP4 マルチプレクサ（mediabunny）。
 *   フレームを1枚ずつ描いてエンコーダーに渡すので、実時間より速く書き出せる。
 * - VideoEncoder が使えない、または H.264 1080×1440 の設定が通らない環境では、
 *   canvas.captureStream() ＋ MediaRecorder にフォールバックする（実時間かかる）。
 * - 写真は使う直前に1枚ずつデコードして 1080×1440 に描き、使い終わったら解放する。
 *   クロスフェードのため、同時に持つのは最大2枚分。
 */
import { BufferTarget, CanvasSource, canEncodeVideo, Mp4OutputFormat, Output } from 'mediabunny';
import {
  MAX_SOURCE_LONG_SIDE,
  OUTPUT_BITRATE,
  OUTPUT_FPS,
  OUTPUT_HEIGHT,
  OUTPUT_WIDTH,
} from '../config';
import { type Similarity, sourceLongSideFor } from './align';
import { decodeScaled, releaseCanvas } from './load';
import { drawAligned, outputCanvas } from './render';
import { buildTimeline, type FrameSpec, frameAt, type Timeline } from './timeline';

export interface ExportItem {
  file: Blob;
  transform: Similarity;
  /** 写真の縦横比（幅 / 高さ） */
  aspect: number;
  /** 画面に出す日付（「2026.12.20」） */
  dateLabel: string;
}

export interface ExportSettings {
  frameDuration: number;
  fade: number;
  endHold: number;
  showDate: boolean;
}

export type ExportMethod = 'webcodecs' | 'mediarecorder';

export interface ExportResult {
  blob: Blob;
  mimeType: string;
  extension: string;
  method: ExportMethod;
  duration: number;
}

export interface ExportCallbacks {
  onProgress?: (done: number, total: number) => void;
  signal?: AbortSignal;
}

export class ExportCanceled extends Error {
  constructor() {
    super('canceled');
  }
}

export function makeTimeline(count: number, s: ExportSettings): Timeline {
  return buildTimeline(count, { ...s, fps: OUTPUT_FPS });
}

/** この端末で使える書き出し方法。どちらも使えなければ null。 */
export async function detectExportMethod(): Promise<ExportMethod | null> {
  try {
    if (
      typeof VideoEncoder !== 'undefined' &&
      (await canEncodeVideo('avc', {
        width: OUTPUT_WIDTH,
        height: OUTPUT_HEIGHT,
        bitrate: OUTPUT_BITRATE,
      }))
    ) {
      return 'webcodecs';
    }
  } catch {
    // フォールバックを試す
  }
  if (typeof MediaRecorder !== 'undefined' && pickRecorderMimeType()) return 'mediarecorder';
  return null;
}

/** MediaRecorder で使える形式（MP4 を優先）。 */
function pickRecorderMimeType(): string | null {
  const candidates = [
    'video/mp4;codecs=avc1',
    'video/mp4',
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ];
  return candidates.find((t) => MediaRecorder.isTypeSupported(t)) ?? null;
}

/** 写真を位置合わせして 1080×1440 のキャンバスに描く（元の写真はすぐ解放する）。 */
async function renderItem(item: ExportItem): Promise<HTMLCanvasElement> {
  const out = outputCanvas(1);
  const ctx = out.getContext('2d')!;
  const longSide = sourceLongSideFor(item.transform, item.aspect, MAX_SOURCE_LONG_SIDE);
  const src = await decodeScaled(item.file, longSide);
  if (src) {
    drawAligned(ctx, src, src.height, item.transform);
    releaseCanvas(src);
  } else {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, out.width, out.height);
  }
  return out;
}

/** 使う写真だけを描いて持っておく小さなキャッシュ（最大2枚）。 */
class FrameCache {
  private cache = new Map<number, HTMLCanvasElement>();
  constructor(private items: ExportItem[]) {}

  has(spec: FrameSpec): boolean {
    return this.cache.has(spec.from) && (spec.to === null || this.cache.has(spec.to));
  }

  async prepare(spec: FrameSpec): Promise<void> {
    // もう使わない写真を解放する
    for (const [i, c] of this.cache) {
      if (i < spec.from) {
        releaseCanvas(c);
        this.cache.delete(i);
      }
    }
    for (const i of spec.to === null ? [spec.from] : [spec.from, spec.to]) {
      if (!this.cache.has(i)) this.cache.set(i, await renderItem(this.items[i]!));
    }
  }

  get(i: number): HTMLCanvasElement {
    return this.cache.get(i)!;
  }

  clear(): void {
    for (const c of this.cache.values()) releaseCanvas(c);
    this.cache.clear();
  }
}

const DATE_FONT = '600 52px "IBM Plex Sans JP", sans-serif';

/** 1フレーム分を描く（下の写真 → フェード中なら上の写真 → 日付）。 */
function compose(
  ctx: CanvasRenderingContext2D,
  cache: FrameCache,
  items: ExportItem[],
  spec: FrameSpec,
  showDate: boolean,
): void {
  ctx.globalAlpha = 1;
  ctx.drawImage(cache.get(spec.from), 0, 0);
  if (spec.to !== null && spec.alpha > 0) {
    ctx.globalAlpha = spec.alpha;
    ctx.drawImage(cache.get(spec.to), 0, 0);
    ctx.globalAlpha = 1;
  }
  if (showDate) {
    const i = spec.to !== null && spec.alpha >= 0.5 ? spec.to : spec.from;
    ctx.save();
    ctx.font = DATE_FONT;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'alphabetic';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.7)';
    ctx.shadowBlur = 12;
    ctx.fillStyle = '#fff';
    ctx.fillText(items[i]!.dateLabel, OUTPUT_WIDTH - 64, OUTPUT_HEIGHT - 96);
    ctx.restore();
  }
}

/** 動画を書き出す。 */
export async function exportVideo(
  items: ExportItem[],
  settings: ExportSettings,
  method: ExportMethod,
  cb: ExportCallbacks = {},
): Promise<ExportResult> {
  if (items.length === 0) throw new Error('写真がありません');
  // キャンバスは Web フォントの読み込みを待たないので、描く前に読み込んでおく（失敗したら標準のフォント）
  if (settings.showDate) await document.fonts.load(DATE_FONT, '0123456789.').catch(() => {});
  const tl = makeTimeline(items.length, settings);
  const canvas = outputCanvas(1);
  const ctx = canvas.getContext('2d', { alpha: false })!;
  const cache = new FrameCache(items);
  try {
    const run = method === 'webcodecs' ? encodeWithWebCodecs : encodeWithMediaRecorder;
    const r = await run(tl, canvas, (spec) => compose(ctx, cache, items, spec, settings.showDate), cache, cb);
    return { ...r, method, duration: tl.duration };
  } finally {
    cache.clear();
    releaseCanvas(canvas);
  }
}

type Draw = (spec: FrameSpec) => void;

async function encodeWithWebCodecs(
  tl: Timeline,
  canvas: HTMLCanvasElement,
  draw: Draw,
  cache: FrameCache,
  cb: ExportCallbacks,
): Promise<Omit<ExportResult, 'method' | 'duration'>> {
  const target = new BufferTarget();
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target });
  const source = new CanvasSource(canvas, {
    codec: 'avc',
    bitrate: OUTPUT_BITRATE,
    keyFrameInterval: 2,
  });
  output.addVideoTrack(source, { frameRate: tl.fps });
  await output.start();
  try {
    let hint = 0;
    for (let k = 0; k < tl.totalFrames; k++) {
      if (cb.signal?.aborted) throw new ExportCanceled();
      const spec = frameAt(tl, k, hint);
      hint = spec.from;
      if (!cache.has(spec)) await cache.prepare(spec);
      draw(spec);
      await source.add(k / tl.fps, 1 / tl.fps);
      cb.onProgress?.(k + 1, tl.totalFrames);
    }
    await output.finalize();
  } catch (e) {
    if (output.state !== 'finalized') await output.cancel().catch(() => {});
    throw e;
  }
  const buffer = target.buffer;
  if (!buffer) throw new Error('書き出した動画が空です');
  return { blob: new Blob([buffer], { type: 'video/mp4' }), mimeType: 'video/mp4', extension: 'mp4' };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * MediaRecorder による書き出し（フォールバック）。実時間で再生しながら録画する。
 * 写真のデコード中は録画を一時停止して、表示時間がずれないようにする。
 * 要実機確認：iPhone Safari で pause()/resume() と requestFrame() が期待どおり動くか。
 */
async function encodeWithMediaRecorder(
  tl: Timeline,
  canvas: HTMLCanvasElement,
  draw: Draw,
  cache: FrameCache,
  cb: ExportCallbacks,
): Promise<Omit<ExportResult, 'method' | 'duration'>> {
  const mimeType = pickRecorderMimeType();
  if (!mimeType) throw new Error('この端末では動画を書き出せません');
  const stream = canvas.captureStream(0);
  const track = stream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack | undefined;
  const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: OUTPUT_BITRATE });
  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data.size > 0) chunks.push(e.data);
  };
  const stopped = new Promise<void>((r) => (recorder.onstop = () => r()));

  // 最初のフレームを描いてから録画を始める
  const first = frameAt(tl, 0);
  await cache.prepare(first);
  draw(first);
  recorder.start(1000);
  track?.requestFrame();

  const frameMs = 1000 / tl.fps;
  let next = performance.now();
  let hint = 0;
  try {
    for (let k = 0; k < tl.totalFrames; k++) {
      if (cb.signal?.aborted) throw new ExportCanceled();
      const spec = frameAt(tl, k, hint);
      hint = spec.from;
      if (!cache.has(spec)) {
        recorder.pause();
        await cache.prepare(spec);
        recorder.resume();
        next = performance.now();
      }
      draw(spec);
      track?.requestFrame();
      cb.onProgress?.(k + 1, tl.totalFrames);
      next += frameMs;
      const wait = next - performance.now();
      if (wait > 0) await sleep(wait);
    }
  } finally {
    if (recorder.state !== 'inactive') recorder.stop();
    await stopped;
    for (const t of stream.getTracks()) t.stop();
  }
  const type = mimeType.split(';')[0]!;
  return {
    blob: new Blob(chunks, { type }),
    mimeType: type,
    extension: type === 'video/mp4' ? 'mp4' : 'webm',
  };
}

/**
 * 書き出した動画を保存する。iPhone では共有シート（「ビデオを保存」）、
 * 使えない環境ではダウンロード。ボタンを押した直後に呼ぶこと（共有シートはユーザー操作が必要）。
 * 要実機確認：iPhone Safari の共有シートに「ビデオを保存」が出るか。
 */
export async function saveVideo(result: ExportResult, fileName: string): Promise<'shared' | 'downloaded' | 'canceled'> {
  const file = new File([result.blob], `${fileName}.${result.extension}`, { type: result.mimeType });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return 'shared';
    } catch (e) {
      if ((e as DOMException).name === 'AbortError') return 'canceled';
      // 共有に失敗したらダウンロードにする
    }
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return 'downloaded';
}
