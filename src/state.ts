import { fromStored } from './pipeline/align';
import { alignAll } from './pipeline/autoalign';
import { type Photo, releasePhoto, sortPhotos } from './pipeline/photos';
import * as db from './storage/db';
import { loadExportSettings, type SavedExportSettings } from './storage/settings';

/** 画面をまたいで持つ状態。写真は端末内（IndexedDB）にも保存する。 */
export const state: {
  photos: Photo[];
  /** 書き出し設定。変えるたびに端末内に保存する */
  exportSettings: SavedExportSettings;
  /** 端末内に保存できる環境か（restoreSaved のあとで決まる） */
  canSave: boolean;
} = {
  photos: [],
  exportSettings: loadExportSettings(),
  canSave: false,
};

let nextId = 0;
export const newPhotoId = (): number => nextId++;

/** 端末内に保存したデータから、画面で使う写真を作る。 */
export function fromSaved(r: db.StoredPhoto): Photo {
  return {
    id: newPhotoId(),
    file: r.image,
    lastModified: r.lastModified,
    storeKey: r.key,
    storedBytes: r.image.size + r.thumb.size,
    date: r.manualDate ?? r.date,
    dateSource: r.manualDate ? 'manual' : r.dateSource,
    original: { date: r.date, source: r.dateSource },
    thumb: { url: URL.createObjectURL(r.thumb), width: r.thumbWidth, height: r.thumbHeight },
    pose: r.pose,
    manual: r.manual && fromStored(r.manual),
    weight: r.weight,
  };
}

/** 保存してある写真を読み戻す（起動時に1回）。 */
export async function restoreSaved(): Promise<void> {
  state.canSave = (await db.openDb()) !== null;
  if (!state.canSave) return;
  const saved = await db.loadAll();
  state.photos = sortPhotos([...state.photos, ...saved.map(fromSaved)]);
  alignAll(state.photos);
}

/** 写真を1枚だけ取り除き、object URL と保存したデータも消す。見つかれば true。 */
export function removePhoto(id: number): boolean {
  return removePhotos(new Set([id])) > 0;
}

/** 写真をまとめて取り除き、object URL と保存したデータも消す。取り除いた枚数を返す。 */
export function removePhotos(ids: ReadonlySet<number>): number {
  const keep: Photo[] = [];
  const keys: string[] = [];
  for (const p of state.photos) {
    if (ids.has(p.id)) {
      releasePhoto(p);
      if (p.storeKey) keys.push(p.storeKey);
    } else keep.push(p);
  }
  const removed = state.photos.length - keep.length;
  state.photos = keep;
  void db.remove(keys);
  return removed;
}

/** すべての写真を取り除き、保存したデータも消す。消せなければ何も変えずに false。 */
export async function clearPhotos(): Promise<boolean> {
  if (!(await db.clearAll())) return false;
  for (const p of state.photos) releasePhoto(p);
  state.photos = [];
  return true;
}
