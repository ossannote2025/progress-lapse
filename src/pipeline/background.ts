/**
 * 背景のぼかし・単色化。ほかの人や更衣室の写り込みを隠すために使う。
 *
 * - 本人の切り出しは pose.ts の segmentPerson（姿勢推定モデルの人物マスク）。
 *   人ごとに切り出せるので、ほかの人は背景として隠れる
 * - 本人を切り出せなかった写真は、写り込みを残さないように写真全体をぼかす
 * - ぼかしは小さく縮めた画像の上で計算し、拡大して描く。
 *   Canvas の filter は Safari で使えないことがあり、縮めた方がずっと速いため
 */
import {
  BACKGROUND_COLOR,
  BLUR_CELL,
  BLUR_RADIUS,
  MASK_RANGE,
  OUTPUT_HEIGHT,
  OUTPUT_WIDTH,
} from '../config';
import { canvasMatrix, type Similarity } from './align';
import { releaseCanvas } from './load';

export type BackgroundMode = 'keep' | 'blur' | 'solid';

/** 人物らしさ（0〜1）。写真と同じ縦横比で、大きさは違ってよい */
export interface PersonMask {
  data: Float32Array;
  width: number;
  height: number;
}

/** 人物らしさ（0〜1）を不透明度（0〜255）に直す。境目のあいまいな部分を狭める。 */
export function maskToAlpha(v: number): number {
  const [lo, hi] = MASK_RANGE;
  const x = Math.min(1, Math.max(0, (v - lo) / (hi - lo)));
  return Math.round(x * x * (3 - 2 * x) * 255);
}

/** 1方向の移動平均。端の外側は 0 とみなす（重みも同じ計算をするので、割れば正しい平均になる）。 */
function boxBlur(src: Float32Array, w: number, h: number, r: number, vertical: boolean): Float32Array {
  const out = new Float32Array(src.length);
  const [lines, len, step, stride] = vertical ? [w, h, w, 1] : [h, w, 1, w];
  for (let l = 0; l < lines; l++) {
    const o = l * stride;
    let sum = 0;
    for (let i = 0; i < Math.min(r, len); i++) sum += src[o + i * step]!;
    for (let i = 0; i < len; i++) {
      if (i + r < len) sum += src[o + (i + r) * step]!;
      if (i - r - 1 >= 0) sum -= src[o + (i - r - 1) * step]!;
      out[o + i * step] = sum / (2 * r + 1);
    }
  }
  return out;
}

/**
 * 本人を除いた背景だけをぼかす（rgba を書き換える。不透明になる）。
 * 本人の色を混ぜないので、体のまわりに輪郭のにじみが出ず、体の幅が太く見えない。
 * person は本人の不透明度（0〜255）。
 */
export function blurBackground(
  rgba: Uint8ClampedArray,
  person: Uint8ClampedArray | null,
  w: number,
  h: number,
  radius: number,
): void {
  const n = w * h;
  const weight = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    // 本人が少しでもかかったマスは使わない（縁の色を拾わないため）
    const p = person ? Math.min(1, (person[i]! / 255) * 4) : 0;
    weight[i] = (rgba[i * 4 + 3]! / 255) * (1 - p);
  }
  const smooth = (a: Float32Array) => {
    // 移動平均を3回かけると、なめらかなぼかし（ガウスぼかし）に近くなる
    for (let k = 0; k < 3; k++) a = boxBlur(boxBlur(a, w, h, radius, false), w, h, radius, true);
    return a;
  };
  const total = weight.reduce((s, v) => s + v, 0);
  const sw = smooth(weight);
  for (let c = 0; c < 3; c++) {
    const ch = new Float32Array(n);
    let sum = 0;
    for (let i = 0; i < n; i++) sum += ch[i] = rgba[i * 4 + c]! * weight[i]!;
    const mean = total > 0 ? sum / total : 0;
    const sc = smooth(ch);
    // 背景から遠いところ（本人の内側）は平均の色に近づける。本人を重ねるので見えない
    for (let i = 0; i < n; i++) rgba[i * 4 + c] = (sc[i]! + mean * 1e-3) / (sw[i]! + 1e-3);
  }
  for (let i = 0; i < n; i++) rgba[i * 4 + 3] = 255;
}

function newCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d', { willReadFrequently: w < OUTPUT_WIDTH })!];
}

function maskCanvas(mask: PersonMask): HTMLCanvasElement {
  const [c, ctx] = newCanvas(mask.width, mask.height);
  const img = ctx.createImageData(mask.width, mask.height);
  for (let i = 0; i < mask.data.length; i++) img.data[i * 4 + 3] = maskToAlpha(mask.data[i]!);
  ctx.putImageData(img, 0, 0);
  return c;
}

/** 写真またはマスクを、位置合わせした位置に描く（外側は透明のまま）。 */
function place(ctx: CanvasRenderingContext2D, src: HTMLCanvasElement, t: Similarity, scale: number): void {
  ctx.save();
  ctx.setTransform(...canvasMatrix(t, src.height, scale));
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0);
  ctx.restore();
}

/**
 * 背景を隠した写真を、位置合わせして出力キャンバス（1080×1440）に描く。
 * mask が null（本人を切り出せなかった）なら、mode によらず写真全体をぼかす。
 */
export function drawWithBackground(
  ctx: CanvasRenderingContext2D,
  src: HTMLCanvasElement,
  mask: PersonMask | null,
  t: Similarity,
  mode: Exclude<BackgroundMode, 'keep'>,
): void {
  const cut = mask && maskCanvas(mask);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (mode === 'solid' && cut) {
    ctx.fillStyle = BACKGROUND_COLOR;
    ctx.fillRect(0, 0, OUTPUT_WIDTH, OUTPUT_HEIGHT);
  } else {
    const w = OUTPUT_WIDTH / BLUR_CELL;
    const h = OUTPUT_HEIGHT / BLUR_CELL;
    const [small, sctx] = newCanvas(w, h);
    place(sctx, src, t, 1 / BLUR_CELL);
    const img = sctx.getImageData(0, 0, w, h);
    let person: Uint8ClampedArray | null = null;
    if (cut) {
      sctx.clearRect(0, 0, w, h);
      place(sctx, cut, t, 1 / BLUR_CELL);
      const m = sctx.getImageData(0, 0, w, h).data;
      person = new Uint8ClampedArray(w * h).map((_, i) => m[i * 4 + 3]!);
    }
    blurBackground(img.data, person, w, h, BLUR_RADIUS);
    sctx.putImageData(img, 0, 0);
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, OUTPUT_WIDTH, OUTPUT_HEIGHT);
    // 写真の外側は黒のまま残す
    ctx.save();
    ctx.setTransform(...canvasMatrix(t, src.height));
    ctx.beginPath();
    ctx.rect(0, 0, src.width, src.height);
    ctx.clip();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(small, 0, 0, OUTPUT_WIDTH, OUTPUT_HEIGHT);
    ctx.restore();
    releaseCanvas(small);
  }
  if (cut) {
    const [person, pctx] = newCanvas(OUTPUT_WIDTH, OUTPUT_HEIGHT);
    place(pctx, src, t, 1);
    pctx.globalCompositeOperation = 'destination-in';
    place(pctx, cut, t, 1);
    ctx.drawImage(person, 0, 0);
    releaseCanvas(person);
    releaseCanvas(cut);
  }
  ctx.restore();
}
