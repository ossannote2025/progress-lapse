/**
 * 選んだ写真を端末内（IndexedDB）に保存し、次に開いたときに続きから使えるようにする。
 *
 * - 保存先はこの端末のブラウザの中だけ。ネットワークには送らない
 * - 元の写真ではなく、長辺 STORE_LONG_SIDE に縮小して JPEG にし直したものを保存する。
 *   書き出しでも長辺 2048px までしか使わないので画質は変わらず、容量は元の数分の1になる。
 *   キャンバスで描き直すので、EXIF（位置情報を含む）は保存したデータに残らない
 * - ファイル名は保存しない（CLAUDE.md「プライバシー」5）
 * - 保存できない環境（プライベートブラウズなど）では、これまでどおり保存せずに動く
 *
 * 実機確認済み（iPhone、2026-12-23）：ページを閉じて開き直しても写真が残っている。
 * 要実機確認：Safari は、しばらくサイトを開かないと保存したデータを消すことがある（7日が目安）。
 * navigator.storage.persist() が認められれば消されにくくなる。
 */
import type { CaptureDate } from '../pipeline/exif';
import type { Similarity } from '../pipeline/align';
import type { PoseResult } from '../pipeline/torso';

const DB_NAME = 'progress-lapse';
const DB_VERSION = 1;
const STORE = 'photos';

export interface StoredPhoto {
  /** 同じ写真を二重に入れないための目印（photoKey） */
  key: string;
  /** 縮小して JPEG にし直した写真 */
  image: Blob;
  thumb: Blob;
  thumbWidth: number;
  thumbHeight: number;
  date: CaptureDate;
  dateSource: 'exif' | 'file';
  lastModified: number;
  /** 姿勢推定の結果。まだなら undefined（次に開いたとき推定し直さずに済む） */
  pose?: PoseResult | null;
  /** 手動で直した位置（config.ts の STORED_* の配置での値）。直していなければ undefined */
  manual?: Similarity;
  /** 手動で直した日時。直していなければ undefined（date は写真から読んだ日時のまま） */
  manualDate?: CaptureDate;
  /** 手か CSV で入れた体重（kg）。入れていなければ undefined */
  weight?: number;
}

let opening: Promise<IDBDatabase | null> | null = null;

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('保存を中断しました'));
  });
}

/** データベースを開く。使えない環境では null。 */
export function openDb(): Promise<IDBDatabase | null> {
  opening ??= new Promise<IDBDatabase | null>((resolve) => {
    try {
      const r = indexedDB.open(DB_NAME, DB_VERSION);
      r.onupgradeneeded = () => {
        if (!r.result.objectStoreNames.contains(STORE)) {
          r.result.createObjectStore(STORE, { keyPath: 'key' });
        }
      };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => resolve(null);
      r.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return opening;
}

async function store(mode: IDBTransactionMode): Promise<{ s: IDBObjectStore; tx: IDBTransaction } | null> {
  const db = await openDb();
  if (!db) return null;
  const tx = db.transaction(STORE, mode);
  return { s: tx.objectStore(STORE), tx };
}

export async function loadAll(): Promise<StoredPhoto[]> {
  try {
    const t = await store('readonly');
    if (!t) return [];
    return await req(t.s.getAll() as IDBRequest<StoredPhoto[]>);
  } catch (e) {
    console.error(e);
    return [];
  }
}

/** 保存した写真の key の一覧。読めなければ null。 */
export async function loadKeys(): Promise<string[] | null> {
  try {
    const t = await store('readonly');
    return t && ((await req(t.s.getAllKeys())) as string[]);
  } catch (e) {
    console.error(e);
    return null;
  }
}

/** 1枚だけ読む。なければ undefined（読めなければ例外）。 */
export async function load(key: string): Promise<StoredPhoto | undefined> {
  const t = await store('readonly');
  return t ? await req(t.s.get(key) as IDBRequest<StoredPhoto | undefined>) : undefined;
}

/**
 * 新しく1枚保存する。同じ key の写真があれば上書きせずに 'failed'、空き容量が足りなければ 'full'。
 * 要実機確認：iPhone Safari でも、容量不足のときに QuotaExceededError になるか（違えば 'failed' として数える）。
 */
export async function add(p: StoredPhoto): Promise<'ok' | 'full' | 'failed'> {
  let cause: unknown = null;
  try {
    const t = await store('readwrite');
    if (!t) return 'failed';
    const r = t.s.add(p);
    // tx.error は中断が終わるまで入らないので、書き込みそのものの失敗はここで拾う
    r.onerror = () => (cause = r.error);
    await done(t.tx);
    return 'ok';
  } catch (e) {
    cause ??= e;
    console.error(cause);
    return (cause as Error | null)?.name === 'QuotaExceededError' ? 'full' : 'failed';
  }
}

/** 1枚保存する。保存できたら true（空き容量不足などで失敗したら false）。 */
export async function put(p: StoredPhoto): Promise<boolean> {
  try {
    const t = await store('readwrite');
    if (!t) return false;
    t.s.put(p);
    await done(t.tx);
    return true;
  } catch (e) {
    console.error(e);
    return false;
  }
}

/** 姿勢推定の結果・手で入れた内容（位置・日時・体重）だけを書き換える。保存できたら true。 */
export async function patch(
  key: string,
  fields: Partial<Pick<StoredPhoto, 'pose' | 'manual' | 'manualDate' | 'weight'>>,
): Promise<boolean> {
  try {
    const t = await store('readwrite');
    if (!t) return false;
    const r = (await req(t.s.get(key))) as StoredPhoto | undefined;
    if (r) t.s.put({ ...r, ...fields });
    await done(t.tx);
    return r !== undefined;
  } catch (e) {
    console.error(e);
    return false;
  }
}

/** 保存した写真を1枚消す。消せたら true。 */
export async function remove(key: string): Promise<boolean> {
  try {
    const t = await store('readwrite');
    if (!t) return false;
    t.s.delete(key);
    await done(t.tx);
    return true;
  } catch (e) {
    console.error(e);
    return false;
  }
}

/** 保存した写真をすべて消す。消せたら true（保存できない環境では消すものがないので true）。 */
export async function clearAll(): Promise<boolean> {
  try {
    const t = await store('readwrite');
    if (!t) return true;
    t.s.clear();
    await done(t.tx);
    return true;
  } catch (e) {
    console.error(e);
    return false;
  }
}

/**
 * ブラウザに「このデータを勝手に消さないで」と頼む。認められたかを返す。
 * 要実機確認：iPhone Safari で認められるか（ホーム画面に追加すると認められやすい）。
 */
export async function requestPersist(): Promise<boolean> {
  try {
    if (await navigator.storage?.persisted?.()) return true;
    return (await navigator.storage?.persist?.()) ?? false;
  } catch {
    return false;
  }
}
