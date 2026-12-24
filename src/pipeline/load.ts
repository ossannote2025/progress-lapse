import { captureDateFromMillis } from './date';
import {
  type CaptureDate,
  findHeicExif,
  isIsoBmff,
  isJpeg,
  readHeicExifPayload,
  readJpegDate,
} from './exif';

/** EXIF を探すために読む先頭部分の大きさ。JPEG の APP1 も HEIC の meta ボックスもふつうはこの中に収まる。 */
const HEAD_BYTES = 512 * 1024;
/** 一覧用サムネイルの長辺（px）。3列グリッドの1コマ × 端末の画素密度3倍 くらい。 */
export const THUMB_LONG_SIDE = 360;
/** 端末に保存する縮小版の JPEG 品質 */
const STORE_JPEG_QUALITY = 0.9;

async function bytes(blob: Blob): Promise<Uint8Array> {
  return new Uint8Array(await blob.arrayBuffer());
}

/** ファイルから撮影日時を読む。EXIF が読めなければ null。 */
export async function readCaptureDate(file: File): Promise<CaptureDate | null> {
  try {
    const head = await bytes(file.slice(0, HEAD_BYTES));
    if (isJpeg(head)) return readJpegDate(head);
    if (isIsoBmff(head)) {
      const loc = findHeicExif(head);
      if (!loc) return null;
      return readHeicExifPayload(await bytes(file.slice(loc.offset, loc.offset + loc.length)));
    }
  } catch {
    // 壊れたファイルなどは「日時なし」として扱う
  }
  return null;
}

/**
 * 撮影日時を決める。EXIF がなければ File.lastModified で代用する。
 * 実機確認済み（iPhone、2026-12-24）：撮影日のない写真に付く日付。
 * lastModified が撮影日時と選んだ時刻のどちらになるかは、結果を聞いていないため未記録。
 */
export async function resolveDate(
  file: File,
): Promise<{ date: CaptureDate; source: 'exif' | 'file' }> {
  const exif = await readCaptureDate(file);
  if (exif) return { date: exif, source: 'exif' };
  return { date: captureDateFromMillis(file.lastModified), source: 'file' };
}

/**
 * 写真をデコードし、長辺を longSide 以下に縮小したキャンバスを返す。デコードできなければ null。
 * 元の大きな画像はこの関数の中で解放する（呼び出し側には縮小したキャンバスだけが残る）。
 *
 * createImageBitmap ではなく <img> でデコードしているのは、<img> は主要ブラウザで
 * EXIF Orientation を反映することが決まっているため（CSS image-orientation: from-image が既定）。
 * 実機確認済み（iPhone、2026-12-23）：縦向きの写真が横倒しにならない。
 * 実機確認済み（iPhone、2026-12-24）：HEIC の写真を読み込める。
 */
export async function decodeScaled(file: Blob, longSide: number): Promise<HTMLCanvasElement | null> {
  const src = URL.createObjectURL(file);
  const img = new Image();
  try {
    img.src = src;
    await img.decode();
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    if (!w || !h) return null;
    const scale = Math.min(1, longSide / Math.max(w, h));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas;
  } catch {
    return null;
  } finally {
    img.src = '';
    URL.revokeObjectURL(src);
  }
}

/** キャンバスのメモリを早めに手放す（iPhone Safari はキャンバスの合計サイズに上限がある）。 */
export function releaseCanvas(canvas: HTMLCanvasElement): void {
  canvas.width = canvas.height = 0;
}

export function canvasToJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
}

/** キャンバスを長辺 longSide 以下に縮小した新しいキャンバスを返す（元のキャンバスはそのまま）。 */
export function shrinkCanvas(src: HTMLCanvasElement, longSide: number): HTMLCanvasElement {
  const scale = Math.min(1, longSide / Math.max(src.width, src.height));
  const out = document.createElement('canvas');
  out.width = Math.max(1, Math.round(src.width * scale));
  out.height = Math.max(1, Math.round(src.height * scale));
  const ctx = out.getContext('2d');
  if (ctx) {
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src, 0, 0, out.width, out.height);
  }
  return out;
}

/**
 * 選んだ写真を読み込み、一覧用のサムネイルと、端末に保存する縮小版（JPEG）を作る。
 * デコードできなければ null。
 */
export async function prepareImage(
  file: Blob,
  storeLongSide: number,
): Promise<{ thumb: Blob; thumbWidth: number; thumbHeight: number; image: Blob | null } | null> {
  const canvas = await decodeScaled(file, storeLongSide);
  if (!canvas) return null;
  try {
    const small = shrinkCanvas(canvas, THUMB_LONG_SIDE);
    const thumb = await canvasToJpeg(small, 0.8);
    const { width: thumbWidth, height: thumbHeight } = small;
    releaseCanvas(small);
    if (!thumb) return null;
    const image = await canvasToJpeg(canvas, STORE_JPEG_QUALITY);
    return { thumb, thumbWidth, thumbHeight, image };
  } finally {
    releaseCanvas(canvas);
  }
}
