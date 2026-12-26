import { STORE_LONG_SIDE } from '../config';
import { prepareImage, resolveDate } from '../pipeline/load';
import { type Photo, photoKey, sortPhotos } from '../pipeline/photos';
import { alignAll } from '../pipeline/autoalign';
import { newPhotoId, state } from '../state';
import * as db from '../storage/db';
import { nextPaint } from './progress';

/** 同時に処理する写真の数。大きな写真を一度にたくさんデコードするとiPhoneでタブが落ちるので少なめ。 */
const CONCURRENCY = 2;

export interface ImportResult {
  added: number;
  /** すでに入っていた写真 */
  skipped: number;
  /** 画像として開けなかった写真 */
  unreadable: number;
  /** 端末に保存できなかった写真（今回だけ使える） */
  saveFailed: number;
}

/**
 * 選んだ写真を読み込み、端末内に保存して、撮影日時順に state.photos へ加える。
 * weight は、撮った直後に入れた体重（kg）。
 */
export async function importPhotos(
  files: File[],
  onProgress: (done: number, total: number) => void,
  weight?: number,
): Promise<ImportResult> {
  const result: ImportResult = { added: 0, skipped: 0, unreadable: 0, saveFailed: 0 };
  const queue = [...files];
  const added: Photo[] = [];
  // すでに入っている写真（保存から戻した写真を含む）は入れない
  const known = new Set(state.photos.map((p) => p.storeKey).filter(Boolean));
  let done = 0;

  const importOne = async (file: File) => {
    const { date, source } = await resolveDate(file);
    const key = photoKey(date, source, file);
    if (known.has(key)) {
      result.skipped++;
      return;
    }
    known.add(key);
    const img = await prepareImage(file, STORE_LONG_SIDE);
    if (!img) {
      result.unreadable++;
      return;
    }
    const photo: Photo = {
      id: newPhotoId(),
      // 今回は元のファイルを使う（ディスク上にあり、メモリを使わない）
      file,
      lastModified: file.lastModified,
      date,
      dateSource: source,
      original: { date, source },
      thumb: { url: URL.createObjectURL(img.thumb), width: img.thumbWidth, height: img.thumbHeight },
      weight,
    };
    if (state.canSave) {
      const ok =
        img.image !== null &&
        (await db.put({
          key,
          image: img.image,
          thumb: img.thumb,
          thumbWidth: img.thumbWidth,
          thumbHeight: img.thumbHeight,
          date,
          dateSource: source,
          lastModified: file.lastModified,
          weight,
        }));
      if (ok) {
        photo.storeKey = key;
        photo.storedBytes = img.image!.size + img.thumb.size;
      } else result.saveFailed++;
    }
    added.push(photo);
  };

  const worker = async () => {
    for (let file = queue.shift(); file; file = queue.shift()) {
      try {
        await importOne(file);
      } catch (e) {
        console.error(e);
        result.unreadable++;
      }
      onProgress(++done, files.length);
      await nextPaint();
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  if (added.some((p) => p.storeKey)) void db.requestPersist();

  result.added = added.length;
  state.photos = sortPhotos([...state.photos, ...added]);
  alignAll(state.photos);
  return result;
}
