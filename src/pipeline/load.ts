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
 * 要実機確認：iPhone の写真ピッカー経由で渡されたファイルの lastModified が、
 * 撮影日時なのか選んだ時刻なのか。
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
 * 要実機確認：iPhone Safari で縦向きの写真が横倒しにならないこと。
 * 要実機確認：HEIC のまま渡された場合に Safari でデコードできること。
 */
export async function decodeScaled(file: File, longSide: number): Promise<HTMLCanvasElement | null> {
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

/** 一覧用の小さなサムネイルを作り、object URL を返す。デコードできなければ null。 */
export async function makeThumbnail(
  file: File,
): Promise<{ url: string; width: number; height: number } | null> {
  const canvas = await decodeScaled(file, THUMB_LONG_SIDE);
  if (!canvas) return null;
  const { width, height } = canvas;
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/jpeg', 0.8),
  );
  releaseCanvas(canvas);
  return blob ? { url: URL.createObjectURL(blob), width, height } : null;
}
