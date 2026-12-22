import { OUTPUT_HEIGHT, OUTPUT_WIDTH } from '../config';
import { canvasMatrix, type Similarity } from './align';

/**
 * 写真を相似変換して出力キャンバスに描く。写真の外側は黒。
 * outScale はプレビュー用の縮小率（1 なら 1080×1440）。
 */
export function drawAligned(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  sourceHeight: number,
  t: Similarity,
  outScale = 1,
): void {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, OUTPUT_WIDTH * outScale, OUTPUT_HEIGHT * outScale);
  ctx.setTransform(...canvasMatrix(t, sourceHeight, outScale));
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0);
  ctx.restore();
}

/** 出力サイズ × outScale のキャンバスを作る。 */
export function outputCanvas(outScale = 1): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = Math.round(OUTPUT_WIDTH * outScale);
  c.height = Math.round(OUTPUT_HEIGHT * outScale);
  return c;
}

/** 位置合わせ後の小さなプレビューを JPEG の object URL で返す。 */
export async function renderAlignedPreview(
  source: HTMLCanvasElement,
  t: Similarity,
  outScale: number,
): Promise<string | null> {
  const c = outputCanvas(outScale);
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  drawAligned(ctx, source, source.height, t, outScale);
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', 0.85));
  c.width = c.height = 0;
  return blob ? URL.createObjectURL(blob) : null;
}
