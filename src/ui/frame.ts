import { MAX_SOURCE_LONG_SIDE, OUTPUT_HEIGHT, OUTPUT_WIDTH } from '../config';
import {
  containTransform,
  type Similarity,
  similarityRotationDeg,
  similarityScale,
  sourceLongSideFor,
} from '../pipeline/align';
import { decodeScaled } from '../pipeline/load';
import { type Photo, photoAspect } from '../pipeline/photos';

/**
 * 位置合わせした写真の表示。
 * .plane は出力キャンバス（3:4）と同じ座標の枠で、その中に写真を CSS の
 * 移動・回転・大きさだけで置く。写真ごとに合わせた画像を作らないので、枚数が多くても軽い。
 */
export function createPlane(): HTMLDivElement {
  const el = document.createElement('div');
  el.className = 'plane';
  return el;
}

/** 写真を相似変換の位置に置く。aspect は写真の縦横比（幅 / 高さ）で、必ずそのまま保つ。 */
export function place(media: HTMLElement, t: Similarity, aspect: number): void {
  const s = similarityScale(t);
  media.style.width = `${((s * aspect) / OUTPUT_WIDTH) * 100}%`;
  media.style.height = `${(s / OUTPUT_HEIGHT) * 100}%`;
  // translate の % は写真自身の大きさが基準
  media.style.transform =
    `translate(${(t.tx / (s * aspect)) * 100}%, ${(t.ty / s) * 100}%) ` +
    `rotate(${similarityRotationDeg(t)}deg)`;
}

export function photoTransform(p: Photo): Similarity {
  return p.align?.transform ?? containTransform(photoAspect(p) ?? 0.75);
}

/** サムネイルを置いた枠。 */
export function thumbPlane(p: Photo): HTMLDivElement {
  const plane = createPlane();
  if (p.thumb) {
    const img = document.createElement('img');
    img.alt = '';
    img.decoding = 'async';
    img.draggable = false;
    img.src = p.thumb.url;
    place(img, photoTransform(p), p.thumb.width / p.thumb.height);
    plane.append(img);
  }
  return plane;
}

/** 幅 cssWidth で枠を表示するのに十分な細かさで写真をデコードする。 */
export function decodeForPlane(p: Photo, cssWidth: number): Promise<HTMLCanvasElement | null> {
  const aspect = photoAspect(p) ?? 0.75;
  const zoom = Math.min(1, (cssWidth * Math.min(3, window.devicePixelRatio || 1)) / OUTPUT_WIDTH);
  const full = sourceLongSideFor(photoTransform(p), aspect, MAX_SOURCE_LONG_SIDE);
  return decodeScaled(p.file, Math.ceil(full * zoom));
}

/** 長押し（0.5秒）で fn を呼ぶ。指が動いたら（スクロールなど）取り消す。 */
export function onLongPress(el: HTMLElement, fn: (target: Element) => void): void {
  let timer: number | undefined;
  let x = 0;
  let y = 0;
  const cancel = () => window.clearTimeout(timer);
  el.addEventListener('pointerdown', (e) => {
    cancel();
    if (!e.isPrimary || e.button !== 0) return;
    x = e.clientX;
    y = e.clientY;
    const target = e.target as Element;
    timer = window.setTimeout(() => fn(target), 500);
  });
  el.addEventListener('pointermove', (e) => {
    if (Math.hypot(e.clientX - x, e.clientY - y) > 10) cancel();
  });
  for (const type of ['pointerup', 'pointercancel', 'pointerleave']) el.addEventListener(type, cancel);
  // 長押しで出るブラウザのメニュー（画像の保存など）を止める
  el.addEventListener('contextmenu', (e) => e.preventDefault());
}
