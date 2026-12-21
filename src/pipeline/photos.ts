import type { Similarity } from './align';
import { dateSortKey } from './date';
import type { CaptureDate } from './exif';
import type { PoseResult } from './torso';

export interface Photo {
  id: number;
  file: File;
  date: CaptureDate;
  /** 'exif'：EXIF の撮影日時 / 'file'：読めなかったのでファイルの更新日時で代用 */
  dateSource: 'exif' | 'file';
  /** 一覧用のサムネイル（object URL と大きさ）。デコードできなかった場合は null */
  thumb: { url: string; width: number; height: number } | null;
  /** 姿勢推定の結果。まだ実行していなければ undefined、デコードできなかったら null */
  pose?: PoseResult | null;
  /** 位置合わせの結果。まだなら undefined */
  align?: AlignState;
  /** 位置合わせ後の小さなプレビュー（object URL）。まだなら undefined */
  preview?: string | null;
}

export interface AlignState {
  /** 写真（高さを1とした単位）→ 出力キャンバス（px）の相似変換 */
  transform: Similarity;
  /** auto：胴の4点から計算 / fallback：胴が取れず、写真全体を収めただけ */
  source: 'auto' | 'fallback';
  /** 自動の結果が怪しい（傾きが大きい・胴が小さい） */
  suspicious: boolean;
  tiltDeg?: number;
}

export type PhotoStatus = 'pending' | 'ok' | 'review' | 'none' | 'error';

/** 一覧に出す判定。 */
export function photoStatus(p: Pick<Photo, 'pose' | 'align'>): PhotoStatus {
  if (p.pose === undefined) return 'pending';
  if (p.pose === null) return 'error';
  if (p.pose.status === 'none' || p.align?.source === 'fallback') return 'none';
  if (p.pose.status === 'review' || p.align?.suspicious) return 'review';
  return 'ok';
}

/** 写真の縦横比（幅 / 高さ）。サムネイルがなければ null。 */
export function photoAspect(p: Pick<Photo, 'thumb'>): number | null {
  return p.thumb ? p.thumb.width / p.thumb.height : null;
}

/** 写真に付いている object URL をすべて解放する。 */
export function releasePhoto(p: Photo): void {
  if (p.thumb) URL.revokeObjectURL(p.thumb.url);
  if (p.preview) URL.revokeObjectURL(p.preview);
}

/** 撮影日時の古い順。同じ日時ならファイルの更新日時、最後に選んだ順。 */
export function sortPhotos<
  T extends { id: number; date: CaptureDate; file: { lastModified: number } },
>(photos: T[]): T[] {
  return [...photos].sort(
    (a, b) =>
      dateSortKey(a.date) - dateSortKey(b.date) ||
      a.file.lastModified - b.file.lastModified ||
      a.id - b.id,
  );
}
