/**
 * バックアップ（写真と手直しの内容をまとめた ZIP）を作る・読む・戻す。
 * 画面にも IndexedDB にも依存しない（読み書きする相手は引数で受け取る）。
 *
 * ZIP の中身：
 * - manifest.json：形式名・版・書き出し設定・写真ごとの項目（StoredPhoto の image と thumb 以外）
 * - photos/00001.jpg、thumbs/00001.jpg：写真とサムネイル。名前は連番で、元のファイル名は入れない
 *
 * manual は端末内に保存した値（STORED_* の配置）のまま読み書きする。ここでは換算しない。
 */
import type { StoredPhoto } from '../storage/db';
import type { Similarity } from './align';
import { type CaptureDate, isJpeg } from './exif';
import type { PoseResult, Torso, TorsoPoint } from './torso';
import { isWeightInRange } from './weight';
import { ZipError, ZipReader, ZipWriter } from './zip';

const FORMAT = 'progress-lapse-backup';
/** 前の版のアプリで読めない変更をしたら上げる */
const FORMAT_VERSION = 1;
const MANIFEST = 'manifest.json';
const MAX_MANIFEST_BYTES = 64 * 1024 * 1024;
/** 写真1枚の上限。長辺 2048px の JPEG なら数MB に収まる */
const MAX_IMAGE_BYTES = 64 * 1024 * 1024;

/** 画面にそのまま出せる理由（message）を持つ例外。 */
export class BackupError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BackupError';
  }
}

export class BackupCanceled extends Error {}

export type BackupPhoto = Omit<StoredPhoto, 'image' | 'thumb'> & {
  /** ZIP の中の名前 */
  image: string;
  thumb: string;
};

type Progress = (done: number, total: number) => void | Promise<void>;

// ---- 作る ----

/**
 * keys の写真を1枚ずつ読んで ZIP にする。load が undefined を返した・中身を読めなかった写真は飛ばして数える。
 */
export async function createBackup(
  keys: readonly string[],
  load: (key: string) => Promise<StoredPhoto | undefined>,
  exportSettings: object,
  onProgress: Progress = () => {},
  signal?: AbortSignal,
): Promise<{ blob: Blob; count: number; unreadable: number }> {
  const zip = new ZipWriter();
  const photos: BackupPhoto[] = [];
  let unreadable = 0;
  try {
    for (const [i, key] of keys.entries()) {
      if (signal?.aborted) throw new BackupCanceled();
      const name = `${String(i + 1).padStart(5, '0')}.jpg`;
      try {
        const p = await load(key);
        if (!p) throw new Error('保存した写真がありません');
        const { image, thumb, ...rest } = p;
        await zip.add(`photos/${name}`, image);
        await zip.add(`thumbs/${name}`, thumb);
        photos.push({ ...rest, image: `photos/${name}`, thumb: `thumbs/${name}` });
      } catch (e) {
        if (e instanceof ZipError) throw e;
        console.error(e);
        unreadable++;
      }
      await onProgress(i + 1, keys.length);
    }
    if (signal?.aborted) throw new BackupCanceled();
    if (photos.length === 0) throw new BackupError('保存した写真を読み出せませんでした');
    const manifest = { format: FORMAT, formatVersion: FORMAT_VERSION, exportSettings, photos };
    await zip.add(MANIFEST, new Blob([JSON.stringify(manifest)]));
    return { blob: zip.finish(), count: photos.length, unreadable };
  } catch (e) {
    if (e instanceof ZipError) throw new BackupError('写真が多すぎて、1つのファイル（4GBまで）に入りません');
    throw e;
  }
}

// ---- 読む ----

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown, min: number, max: number): v is number =>
  typeof v === 'number' && v >= min && v <= max;
const isInt = (v: unknown, min: number, max: number): v is number =>
  isNum(v, min, max) && Number.isInteger(v);

/** おかしな値を見つけたら投げ、その写真を飛ばす */
class Invalid extends Error {}

function parseDate(v: unknown): CaptureDate {
  if (
    !isObj(v) ||
    !isInt(v.year, 1900, 9999) ||
    !isInt(v.month, 1, 12) ||
    !isInt(v.day, 1, 31) ||
    !isInt(v.hour, 0, 23) ||
    !isInt(v.minute, 0, 59) ||
    !isInt(v.second, 0, 60) // EXIF の読み込みに合わせる（うるう秒）
  ) {
    throw new Invalid();
  }
  return { year: v.year, month: v.month, day: v.day, hour: v.hour, minute: v.minute, second: v.second };
}

/** 範囲は、画面で直せる値より十分に広く取る（計算が壊れる値だけを断る）。 */
function parseManual(v: unknown): Similarity {
  const LIMIT = 1e8;
  if (
    !isObj(v) ||
    !isNum(v.a, -LIMIT, LIMIT) ||
    !isNum(v.b, -LIMIT, LIMIT) ||
    !isNum(v.tx, -LIMIT, LIMIT) ||
    !isNum(v.ty, -LIMIT, LIMIT) ||
    Math.hypot(v.a, v.b) < 1
  ) {
    throw new Invalid();
  }
  return { a: v.a, b: v.b, tx: v.tx, ty: v.ty };
}

/** 座標は画像の外（0〜1 の外）になることもある。 */
function parsePoint(v: unknown): TorsoPoint {
  if (!isObj(v) || !isNum(v.x, -100, 100) || !isNum(v.y, -100, 100) || !isNum(v.visibility, 0, 1)) {
    throw new Invalid();
  }
  return { x: v.x, y: v.y, visibility: v.visibility };
}

function parseTorso(v: unknown): Torso {
  if (!isObj(v)) throw new Invalid();
  return {
    shoulderLeft: parsePoint(v.shoulderLeft),
    shoulderRight: parsePoint(v.shoulderRight),
    hipLeft: parsePoint(v.hipLeft),
    hipRight: parsePoint(v.hipRight),
  };
}

/** 姿勢推定の結果。写真から作り直せるので、おかしければ写真ごと飛ばさず「まだ」（undefined）にする。 */
function parsePose(v: unknown): PoseResult | null | undefined {
  if (v === undefined || v === null) return v;
  try {
    if (!isObj(v) || !isInt(v.poseCount, 0, 1000)) return undefined;
    const { status } = v;
    if (status !== 'ok' && status !== 'review' && status !== 'none') return undefined;
    const torso = v.torso === null ? null : parseTorso(v.torso);
    if ((torso === null) !== (status === 'none')) return undefined;
    const pose: PoseResult = { status, torso, poseCount: v.poseCount };
    if (v.head !== undefined) pose.head = v.head === null ? null : parsePoint(v.head);
    return pose;
  } catch {
    return undefined;
  }
}

function parsePhoto(v: unknown): BackupPhoto {
  if (
    !isObj(v) ||
    typeof v.key !== 'string' ||
    v.key.length === 0 ||
    v.key.length > 100 ||
    typeof v.image !== 'string' ||
    typeof v.thumb !== 'string' ||
    !isInt(v.thumbWidth, 1, 4096) ||
    !isInt(v.thumbHeight, 1, 4096) ||
    (v.dateSource !== 'exif' && v.dateSource !== 'file') ||
    !isNum(v.lastModified, -8.64e15, 8.64e15) // Date で表せる範囲
  ) {
    throw new Invalid();
  }
  const p: BackupPhoto = {
    key: v.key,
    image: v.image,
    thumb: v.thumb,
    thumbWidth: v.thumbWidth,
    thumbHeight: v.thumbHeight,
    date: parseDate(v.date),
    dateSource: v.dateSource,
    lastModified: v.lastModified,
  };
  const pose = parsePose(v.pose);
  if (pose !== undefined) p.pose = pose;
  if (v.manual !== undefined) p.manual = parseManual(v.manual);
  if (v.manualDate !== undefined) p.manualDate = parseDate(v.manualDate);
  if (v.weight !== undefined) {
    if (typeof v.weight !== 'number' || !isWeightInRange(v.weight)) throw new Invalid();
    p.weight = v.weight;
  }
  return p;
}

export interface Manifest {
  photos: BackupPhoto[];
  /** 値がおかしいので飛ばした写真の数 */
  invalid: number;
  /** 検証していない値。parseExportSettings を通して使うこと */
  exportSettings: unknown;
}

const NOT_OURS = 'このアプリのバックアップではありません。「バックアップを作る」で保存したZIPを、そのまま選んでください';
const BROKEN = 'ファイルが壊れているか、途中で切れています。別のバックアップがあれば、そちらを選んでください';

/** manifest.json を読む。このアプリのものでない・新しすぎる・壊れているときは BackupError。 */
export function parseManifest(text: string): Manifest {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new BackupError(NOT_OURS);
  }
  if (!isObj(raw) || raw.format !== FORMAT) throw new BackupError(NOT_OURS);
  if (!isInt(raw.formatVersion, 1, Infinity)) throw new BackupError(BROKEN);
  if (raw.formatVersion > FORMAT_VERSION) {
    throw new BackupError('新しい版のアプリで作ったバックアップです。アプリを開き直して、新しい版にしてから試してください');
  }
  if (!Array.isArray(raw.photos)) throw new BackupError(BROKEN);
  const photos: BackupPhoto[] = [];
  let invalid = 0;
  for (const v of raw.photos as unknown[]) {
    try {
      photos.push(parsePhoto(v));
    } catch {
      invalid++;
    }
  }
  return { photos, invalid, exportSettings: raw.exportSettings };
}

export interface Backup extends Manifest {
  zip: ZipReader;
}

/** バックアップを開いて確かめる（写真の中身はまだ読まない）。使えなければ BackupError。 */
export async function openBackup(file: Blob): Promise<Backup> {
  let zip: ZipReader;
  let text: string;
  try {
    zip = await ZipReader.open(file);
    if (!zip.has(MANIFEST)) throw new BackupError(NOT_OURS);
    text = new TextDecoder().decode(await zip.read(MANIFEST, MAX_MANIFEST_BYTES));
  } catch (e) {
    if (e instanceof BackupError) throw e;
    if (e instanceof ZipError) {
      throw new BackupError(
        e.kind === 'not-zip' ? 'ZIPファイルではありません。「バックアップを作る」で保存したZIPを選んでください' : BROKEN,
      );
    }
    console.error(e);
    throw new BackupError('ファイルを開けませんでした。もう一度選び直してください');
  }
  return { zip, ...parseManifest(text) };
}

// ---- 戻す ----

/** すでにある写真に補う項目 */
export type Fillable = Pick<StoredPhoto, 'manual' | 'manualDate' | 'weight'>;

/** 今入っていない項目だけを取り出す。補うものがなければ null。 */
export function missingFields(current: Fillable, incoming: Fillable): Fillable | null {
  const out: Fillable = {};
  if (current.manual === undefined && incoming.manual !== undefined) out.manual = incoming.manual;
  if (current.manualDate === undefined && incoming.manualDate !== undefined) {
    out.manualDate = incoming.manualDate;
  }
  if (current.weight === undefined && incoming.weight !== undefined) out.weight = incoming.weight;
  return Object.keys(out).length > 0 ? out : null;
}

/** 戻す先（ふだんは IndexedDB）。 */
export interface RestoreTarget {
  /** 今ある写真の項目。なければ undefined */
  current: (key: string) => Promise<Fillable | undefined>;
  /** 新しく1枚保存する。同じ key があれば上書きせずに failed */
  add: (p: StoredPhoto) => Promise<'ok' | 'full' | 'failed'>;
  fill: (key: string, fields: Fillable) => Promise<boolean>;
}

export interface RestoreResult {
  added: string[];
  filled: { key: string; fields: Fillable }[];
  same: number;
  failed: number;
  /** 途中で止めた理由。full：空き容量が足りない / canceled：中止した */
  stopped: 'full' | 'canceled' | null;
  /** 止めたために手を付けていない枚数 */
  rest: number;
}

async function readJpeg(zip: ZipReader, name: string): Promise<Blob> {
  const data = await zip.read(name, MAX_IMAGE_BYTES);
  if (!isJpeg(data)) throw new Error('JPEG ではありません');
  return new Blob([data], { type: 'image/jpeg' });
}

/** 1枚ずつ戻す。今ある写真は消さず、入っている値も変えない。1枚の失敗ではほかを止めない。 */
export async function restorePhotos(
  backup: Backup,
  target: RestoreTarget,
  onProgress: Progress = () => {},
  signal?: AbortSignal,
): Promise<RestoreResult> {
  const { photos, zip } = backup;
  const r: RestoreResult = {
    added: [], filled: [], same: 0, failed: backup.invalid, stopped: null, rest: 0,
  };
  for (const [i, p] of photos.entries()) {
    if (signal?.aborted) r.stopped = 'canceled';
    if (r.stopped) {
      r.rest = photos.length - i;
      break;
    }
    try {
      const now = await target.current(p.key);
      if (now) {
        const fields = missingFields(now, p);
        if (!fields) r.same++;
        else if (await target.fill(p.key, fields)) r.filled.push({ key: p.key, fields });
        else r.failed++;
      } else {
        const image = await readJpeg(zip, p.image);
        const thumb = await readJpeg(zip, p.thumb);
        const saved = await target.add({ ...p, image, thumb });
        if (saved === 'ok') r.added.push(p.key);
        else if (saved === 'failed') r.failed++;
        else {
          r.stopped = 'full';
          r.rest = photos.length - i;
          break;
        }
      }
    } catch (e) {
      console.error(e);
      r.failed++;
    }
    await onProgress(i + 1, photos.length);
  }
  return r;
}

/** 結果を画面に出す文にする。 */
export function describeRestore(r: RestoreResult): string {
  const head = `追加${r.added.length}枚・補完${r.filled.length}枚・変更なし${r.same}枚・失敗${r.failed}枚`;
  if (r.stopped === 'full') {
    return `空き容量が足りないため、途中で止めました。${head}。残り${r.rest}枚は戻していません。空き容量を増やして同じファイルを選ぶと、続きから戻せます`;
  }
  if (r.stopped === 'canceled') {
    return `復元を途中で止めました。${head}。残り${r.rest}枚は戻していません。同じファイルを選ぶと、続きから戻せます`;
  }
  return head;
}
