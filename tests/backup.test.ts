import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BackupCanceled,
  createBackup,
  describeRestore,
  missingFields,
  openBackup,
  parseManifest,
  restorePhotos,
  type RestoreTarget,
} from '../src/pipeline/backup';
import { ZipWriter } from '../src/pipeline/zip';
import type { StoredPhoto } from '../src/storage/db';

// 画像はダミー（JPEG の先頭3バイト＋適当な値）
const jpeg = (...n: number[]) => new Blob([new Uint8Array([0xff, 0xd8, 0xff, ...n])], { type: 'image/jpeg' });
const date = (day: number) => ({ year: 2026, month: 12, day, hour: 9, minute: 5, second: 0 });
const pt = (x: number, y: number) => ({ x, y, visibility: 0.9 });
const pose = {
  status: 'ok' as const,
  torso: { shoulderLeft: pt(0.4, 0.3), shoulderRight: pt(0.6, 0.3), hipLeft: pt(0.4, 0.6), hipRight: pt(0.6, 0.6) },
  head: pt(0.5, -0.02),
  poseCount: 1,
};
const manual = { a: 1400.5, b: -3, tx: 12, ty: -40 };

const photo = (n: number, extra: Partial<StoredPhoto> = {}): StoredPhoto => ({
  key: `k${n}`,
  image: jpeg(n, 1),
  thumb: jpeg(n, 2),
  thumbWidth: 270,
  thumbHeight: 360,
  date: date(n),
  dateSource: 'exif',
  lastModified: 1000 + n,
  ...extra,
});
const settings = { frameDuration: 0.6 };

/** IndexedDB の代わり */
function fakeDb(photos: StoredPhoto[] = [], capacity = Infinity) {
  const map = new Map(photos.map((p) => [p.key, p]));
  const target: RestoreTarget = {
    current: async (key) => map.get(key),
    add: async (p) => {
      if (map.has(p.key)) return 'failed';
      if (map.size >= capacity) return 'full';
      map.set(p.key, p);
      return 'ok';
    },
    fill: async (key, fields) => {
      map.set(key, { ...map.get(key)!, ...fields });
      return true;
    },
  };
  return { map, target };
}
const backupOf = async (photos: StoredPhoto[]) => {
  const { map } = fakeDb(photos);
  return createBackup([...map.keys()], async (k) => map.get(k), settings);
};
const contents = async (p: StoredPhoto) => ({
  ...p,
  image: [...new Uint8Array(await p.image.arrayBuffer())],
  thumb: [...new Uint8Array(await p.thumb.arrayBuffer())],
});

// 1枚の失敗は console.error に出すので、テストの出力では黙らせる
beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => {}));
afterEach(() => void vi.restoreAllMocks());

describe('バックアップを作って戻す', () => {
  it('すべての項目と写真の中身が元どおりになる（manual は保存用の座標のまま）', async () => {
    const photos = [
      photo(1, { pose, manual, manualDate: date(20), weight: 70.4 }),
      photo(2, { pose: { status: 'none', torso: null, poseCount: 0 } }),
      photo(3, { pose: { ...pose, head: null }, dateSource: 'file' }),
      photo(4),
    ];
    const { blob, count, unreadable } = await backupOf(photos);
    expect([count, unreadable]).toEqual([4, 0]);
    const backup = await openBackup(blob);
    expect(backup.exportSettings).toEqual(settings);
    const { map, target } = fakeDb();
    const r = await restorePhotos(backup, target);
    expect(r).toEqual({ added: ['k1', 'k2', 'k3', 'k4'], filled: [], same: 0, failed: 0, stopped: null, rest: 0 });
    for (const p of photos) expect(await contents(map.get(p.key)!)).toEqual(await contents(p));
  });
  it('読み出せない写真は飛ばして数え、1枚も読めなければ失敗にする', async () => {
    const load = async (k: string) => (k === 'k1' ? photo(1) : undefined);
    expect(await createBackup(['k0', 'k1'], load, settings)).toMatchObject({ count: 1, unreadable: 1 });
    await expect(createBackup(['k0'], load, settings)).rejects.toThrow('読み出せません');
  });
  it('中止できる', async () => {
    const c = new AbortController();
    const p = createBackup(['k1', 'k2'], async () => photo(1), settings, () => c.abort(), c.signal);
    await expect(p).rejects.toBeInstanceOf(BackupCanceled);
  });
});

describe('使えないファイルを断る', () => {
  const zipOf = async (files: Record<string, string>) => {
    const w = new ZipWriter();
    for (const [name, text] of Object.entries(files)) await w.add(name, new Blob([text]));
    return w.finish();
  };
  it('ZIP ではない・途中で切れている', async () => {
    await expect(openBackup(new Blob(['日付,体重']))).rejects.toThrow('ZIPファイルではありません');
    const { blob } = await backupOf([photo(1)]);
    await expect(openBackup(blob.slice(0, blob.size - 10))).rejects.toThrow('壊れている');
  });
  it('別の ZIP', async () => {
    const others: Record<string, string>[] = [{ 'a.txt': 'a' }, { 'manifest.json': '{"name":"app"}' }, { 'manifest.json': '{' }];
    for (const files of others) {
      await expect(openBackup(await zipOf(files))).rejects.toThrow(
        'このアプリのバックアップではありません',
      );
    }
  });
  it('新しすぎる formatVersion', () => {
    const text = (formatVersion: unknown) =>
      JSON.stringify({ format: 'progress-lapse-backup', formatVersion, photos: [] });
    expect(parseManifest(text(1)).photos).toEqual([]);
    expect(() => parseManifest(text(2))).toThrow('新しい版');
    for (const v of [0, 1.5, '1', null]) expect(() => parseManifest(text(v))).toThrow('壊れている');
  });
});

describe('manifest の検証', () => {
  const entry = {
    key: 'k', image: 'i', thumb: 't', thumbWidth: 270, thumbHeight: 360,
    date: date(1), dateSource: 'exif', lastModified: 1,
  };
  const parse = (...photos: unknown[]) =>
    parseManifest(JSON.stringify({ format: 'progress-lapse-backup', formatVersion: 1, photos }));

  it('おかしい写真だけを飛ばして数える', () => {
    const bad = [
      null, 3, [], {},
      { ...entry, key: '' },
      { ...entry, image: 1 },
      { ...entry, thumbWidth: 0 },
      { ...entry, thumbHeight: 1.5 },
      { ...entry, date: { ...date(1), month: 13 } },
      { ...entry, date: '2026-12-20' },
      { ...entry, dateSource: 'manual' },
      { ...entry, lastModified: '1' },
      { ...entry, manual: { ...manual, a: null } },
      { ...entry, manual: { a: 0, b: 0, tx: 0, ty: 0 } },
      { ...entry, manualDate: { ...date(1), day: 32 } },
      { ...entry, weight: 5 },
      { ...entry, weight: '70' },
    ];
    const r = parse(...bad, entry);
    expect(r.invalid).toBe(bad.length);
    expect(r.photos).toEqual([entry]);
  });
  it('知らない項目は捨てる', () => {
    expect(parse({ ...entry, fileName: 'IMG_0001.HEIC' }).photos).toEqual([entry]);
  });
  it('姿勢推定の結果だけがおかしければ、未解析として戻す', () => {
    for (const p of [{ ...pose, status: 'x' }, { ...pose, torso: null }, { ...pose, head: { x: 'a' } }, 1]) {
      expect(parse({ ...entry, pose: p })).toMatchObject({ invalid: 0, photos: [entry] });
      expect(parse({ ...entry, pose: p }).photos[0]!.pose).toBeUndefined();
    }
  });
});

describe('復元のルール', () => {
  it('入っていない項目だけを補う', () => {
    const incoming = { manual, manualDate: date(3), weight: 70 };
    expect(missingFields({}, incoming)).toEqual(incoming);
    expect(missingFields({ weight: 65 }, incoming)).toEqual({ manual, manualDate: date(3) });
    expect(missingFields({ manual: { ...manual, a: 1 }, manualDate: date(1), weight: 65 }, incoming)).toBeNull();
    expect(missingFields({}, {})).toBeNull();
  });
  it('追加・補完・変更なしに分け、バックアップにない写真も残す', async () => {
    const backup = await openBackup(
      (await backupOf([photo(1), photo(2, { weight: 70, manual }), photo(3, { weight: 70 })])).blob,
    );
    const { map, target } = fakeDb([photo(2, { weight: 65 }), photo(3, { weight: 65 }), photo(9)]);
    const r = await restorePhotos(backup, target);
    expect(r).toMatchObject({ added: ['k1'], filled: [{ key: 'k2', fields: { manual } }], same: 1, failed: 0 });
    expect(describeRestore(r)).toBe('追加1枚・補完1枚・変更なし1枚・失敗0枚');
    expect([...map.keys()].sort()).toEqual(['k1', 'k2', 'k3', 'k9']);
    expect(map.get('k2')).toMatchObject({ weight: 65, manual });
    expect(map.get('k3')!.weight).toBe(65);
    // もう一度戻しても何も変わらない
    expect(await restorePhotos(backup, target)).toMatchObject({ added: [], filled: [], same: 3 });
  });
  it('中身が壊れた写真だけを飛ばす', async () => {
    const { blob } = await backupOf([photo(1), photo(2)]);
    const data = new Uint8Array(await blob.arrayBuffer());
    data[30 + 'photos/00001.jpg'.length + 4]! ^= 1;
    const { target } = fakeDb();
    const r = await restorePhotos(await openBackup(new Blob([data])), target);
    expect(r).toMatchObject({ added: ['k2'], failed: 1 });
  });
  it('容量不足になったら止め、保存できた枚数と残りを伝える', async () => {
    const backup = await openBackup((await backupOf([photo(1), photo(2), photo(3), photo(4)])).blob);
    const { map, target } = fakeDb([photo(9)], 3);
    const r = await restorePhotos(backup, target);
    expect(r).toMatchObject({ added: ['k1', 'k2'], stopped: 'full', rest: 2 });
    expect(describeRestore(r)).toMatch(/空き容量.*追加2枚.*残り2枚/);
    expect(map.has('k9')).toBe(true);
  });
  it('中止したら、そこまでの分を残して止める', async () => {
    const backup = await openBackup((await backupOf([photo(1), photo(2)])).blob);
    const c = new AbortController();
    const r = await restorePhotos(backup, fakeDb().target, () => c.abort(), c.signal);
    expect(r).toMatchObject({ added: ['k1'], stopped: 'canceled', rest: 1 });
  });
});
