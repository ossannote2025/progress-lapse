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
