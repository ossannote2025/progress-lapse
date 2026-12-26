import type { Similarity } from './align';
import { dateSortKey } from './date';
import type { CaptureDate } from './exif';
import type { PoseResult } from './torso';

export interface Photo {
  id: number;
  /** 写真の中身。今回選んだ写真は元のファイル、保存から戻した写真は縮小して保存したもの */
  file: Blob;
  /** ファイルの更新日時（並べ替え用） */
  lastModified: number;
  /** 端末内に保存した写真の目印（photoKey）。保存していなければ undefined */
  storeKey?: string;
  /** 端末内に保存した量（バイト） */
  storedBytes?: number;
  /** 並べ替えと表示に使う日時。手動で直していればその日時 */
  date: CaptureDate;
  /** 'exif'：EXIF の撮影日時 / 'file'：読めなかったのでファイルの更新日時で代用 / 'manual'：手動で直した */
  dateSource: 'exif' | 'file' | 'manual';
  /** 写真から読んだ日時（手動で直しても残しておき、元に戻せるようにする） */
  original: { date: CaptureDate; source: 'exif' | 'file' };
  /** 一覧用のサムネイル（object URL と大きさ）。デコードできなかった場合は null */
  thumb: { url: string; width: number; height: number } | null;
  /** 姿勢推定の結果。まだ実行していなければ undefined、デコードできなかったら null */
  pose?: PoseResult | null;
  /** 位置合わせの結果。まだなら undefined */
  align?: AlignState;
  /** 手動で直した位置。あれば自動の結果より優先する */
  manual?: Similarity;
  /** 手か CSV で入れた体重（kg）。入れていなければ undefined */
  weight?: number;
}

export interface AlignState {
  /** 写真（高さを1とした単位）→ 出力キャンバス（px）の相似変換 */
  transform: Similarity;
  /** auto：頭と胴から計算 / fallback：胴が取れず、写真全体を収めただけ / manual：手動で直した */
  source: 'auto' | 'fallback' | 'manual';
  /** 自動の結果が怪しい（傾きが大きい・胴が小さい・頭が見えない） */
  suspicious: boolean;
}

export type PhotoStatus = 'pending' | 'ok' | 'review' | 'none' | 'error';

/** 一覧に出す判定。 */
export function photoStatus(p: Pick<Photo, 'pose' | 'align'>): PhotoStatus {
  if (p.align?.source === 'manual') return 'ok';
  if (p.pose === undefined) return 'pending';
  if (p.pose === null) return 'error';
  if (p.pose.status === 'none' || p.align?.source === 'fallback') return 'none';
  if (p.pose.status === 'review' || p.align?.suspicious) return 'review';
  return 'ok';
}

/** 位置を人に確かめてもらいたい写真か（一覧に「要確認」の印を付ける）。 */
export function needsReview(p: Pick<Photo, 'pose' | 'align'>): boolean {
  return ['review', 'none', 'error'].includes(photoStatus(p));
}

/** 動画に入れる写真と、入れない写真の枚数（理由ごと）。 */
export function pickForExport<T extends Pick<Photo, 'pose' | 'align' | 'thumb'>>(
  photos: T[],
  includeNoPerson: boolean,
): { photos: T[]; noPerson: number; failed: number; pending: number } {
  const r = { photos: [] as T[], noPerson: 0, failed: 0, pending: 0 };
  for (const p of photos) {
    const s = photoStatus(p);
    if (s === 'pending') r.pending++;
    else if (s === 'error' || !p.align || !photoAspect(p)) r.failed++;
    else if (s === 'none' && !includeNoPerson) r.noPerson++;
    else r.photos.push(p);
  }
  return r;
}

/** 写真の縦横比（幅 / 高さ）。サムネイルがなければ null。 */
export function photoAspect(p: Pick<Photo, 'thumb'>): number | null {
  return p.thumb ? p.thumb.width / p.thumb.height : null;
}

/** 写真に付いている object URL をすべて解放する。 */
export function releasePhoto(p: Photo): void {
  if (p.thumb) URL.revokeObjectURL(p.thumb.url);
}

/**
 * 同じ写真かどうかを見分ける目印。撮影日時（秒まで）と元のファイルの大きさを使う。
 * ファイル名は使わない（保存もしない）。撮影日時が読めなかった写真は更新日時で代わりにする。
 * 実機確認済み（iPhone、2026-12-24）：同じ写真を選び直しても二重に入らない
 * （HEIC → JPEG の変換で大きさが変わると、同じ写真でも別の写真として入る点に注意）。
 */
export function photoKey(
  date: CaptureDate,
  dateSource: 'exif' | 'file',
  file: { size: number; lastModified: number },
): string {
  return dateSource === 'exif'
    ? `e${dateSortKey(date)}-${file.size}`
    : `f${file.lastModified}-${file.size}`;
}

/** 日時を手動で直す。undefined なら写真から読んだ日時に戻す。並べ替えは呼び出し側で行う。 */
export function setManualDate(
  p: Pick<Photo, 'date' | 'dateSource' | 'original'>,
  manual: CaptureDate | undefined,
): void {
  p.date = manual ?? p.original.date;
  p.dateSource = manual ? 'manual' : p.original.source;
}

/** 撮影日時の古い順。同じ日時ならファイルの更新日時、最後に選んだ順。 */
export function sortPhotos<T extends { id: number; date: CaptureDate; lastModified: number }>(
  photos: T[],
): T[] {
  return [...photos].sort(
    (a, b) =>
      dateSortKey(a.date) - dateSortKey(b.date) ||
      a.lastModified - b.lastModified ||
      a.id - b.id,
  );
}
