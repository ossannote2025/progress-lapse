import type { Photo } from './pipeline/photos';

/** 画面をまたいで持つ状態。いまは写真の一覧だけ（v0.3 で IndexedDB に保存する予定）。 */
export const state: { photos: Photo[] } = {
  photos: [],
};
