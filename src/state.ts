import {
  DEFAULT_END_HOLD,
  DEFAULT_FADE_DURATION,
  DEFAULT_FRAME_DURATION,
} from './config';
import type { ExportSettings } from './pipeline/encode';
import { type Photo, releasePhoto } from './pipeline/photos';

/** 画面をまたいで持つ状態（v0.3 で IndexedDB に保存する予定）。 */
export const state: {
  photos: Photo[];
  exportSettings: ExportSettings & { includeNoPerson: boolean };
} = {
  photos: [],
  exportSettings: {
    frameDuration: DEFAULT_FRAME_DURATION,
    fade: DEFAULT_FADE_DURATION,
    endHold: DEFAULT_END_HOLD,
    showDate: true,
    includeNoPerson: false,
  },
};

/** 写真を1枚だけ取り除き、object URL も解放する。見つかれば true。 */
export function removePhoto(id: number): boolean {
  const p = state.photos.find((q) => q.id === id);
  if (!p) return false;
  releasePhoto(p);
  state.photos = state.photos.filter((q) => q !== p);
  return true;
}
