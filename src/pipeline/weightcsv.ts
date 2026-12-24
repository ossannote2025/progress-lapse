/**
 * 体重の CSV を読み、写真の撮影日に合わせる（純粋な関数）。
 *
 * - 体重計アプリごとに列の並びや名前が違うので、見出しの言葉から日付と体重の列を探す
 * - 体重と日付以外の列（体脂肪率など）は使わない
 * - 日付は年が先のもの（2026/12/20、2026-12-20、2026年12月20日、20261220）だけを読む。
 *   12/20/2026 のような書き方は、月と日を取り違えるおそれがあるので読まない
 */
import { captureDateFromMillis, dateSortKey, fromInputValue } from './date';
import type { CaptureDate } from './exif';
import type { Photo } from './photos';
import { parseWeight } from './weight';

export interface WeightRecord {
  date: CaptureDate;
  /** 時刻が書かれていたか */
  hasTime: boolean;
  kg: number;
}

export interface WeightCsv {
  records: WeightRecord[];
  /** 体重が書かれているのに、日付か体重を読めなかった行の数 */
  unreadable: number;
}

/** ファイルの中身を文字にする。日本のアプリや Excel の CSV は Shift_JIS のことがある。 */
export function decodeCsv(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('shift_jis').decode(bytes);
  }
}

/** CSV を行と列に分ける。引用符の中の区切り・改行・"" に対応する。空の行は除く。 */
export function parseCsv(text: string, delimiter = ','): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const endRow = () => {
    row.push(cell.trim());
    cell = '';
    if (row.some((c) => c !== '')) rows.push(row);
    row = [];
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = false;
    } else if (c === '"' && cell.trim() === '') {
      cell = '';
      quoted = true;
    } else if (c === delimiter) {
      row.push(cell.trim());
      cell = '';
    } else if (c === '\n' || c === '\r') endRow();
    else cell += c;
  }
  endRow();
  return rows;
}

/** 「2026/12/20 7:05」「2026年12月20日 午後7時5分」「2026-12-20T07:05:00+09:00」などを読む。 */
export function parseCsvDate(text: string): { date: CaptureDate; hasTime: boolean } | null {
  const s = text.normalize('NFKC').trim();
  const m =
    /^(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})(?!\d)\s*日?(.*)$/.exec(s) ??
    /^(\d{4})(\d{2})(\d{2})(?!\d)(.*)$/.exec(s);
  if (!m) return null;
  const rest = m[4]!;
  const t = /(午前|午後|[ap]m)?\s*(\d{1,2})[:時](\d{1,2})(?::\d{1,2}(?:\.\d+)?)?\s*([ap]m)?/i.exec(rest);
  // 時刻らしいものがあるのに読めないときは、時刻なしとして日付だけを使う
  let hour = t ? Number(t[2]) : 0;
  const half = (t?.[1] ?? t?.[4])?.toLowerCase();
  if (half === '午後' || half === 'pm') hour = (hour % 12) + 12;
  else if (half === '午前' || half === 'am') hour %= 12;
  const pad = (v: string | number) => String(v).padStart(2, '0');
  const iso = `${m[1]}-${pad(m[2]!)}-${pad(m[3]!)}T${pad(hour)}:${pad(t?.[3] ?? 0)}`;
  const date = fromInputValue(iso);
  if (!date) return null;
  // 世界標準時で書かれていたら、この端末の時刻に直す（日付が変わることがある）
  if (t && /(?:Z|[+-]00:?00)$/.test(rest)) {
    return { date: captureDateFromMillis(Date.parse(`${iso}Z`)), hasTime: true };
  }
  return { date, hasTime: t !== null };
}

const LB_TO_KG = 0.45359237;
const POUND = /lbs?\b|pound|ポンド/i;

function parseCsvWeight(cell: string, header: string): number | null {
  const s = cell.normalize('NFKC');
  if (!POUND.test(s) && !POUND.test(header)) return parseWeight(s) ?? null;
  const lb = Number(s.replace(/\s*(lbs?|pounds?|ポンド)\.?\s*$/i, '').replace(',', '.'));
  return Number.isFinite(lb) ? (parseWeight((lb * LB_TO_KG).toFixed(4)) ?? null) : null;
}

const WEIGHT = /体重|weight/;
/** 体重という言葉を含むが、測った体重ではない列 */
const NOT_WEIGHT = /目標|標準|理想|適正|除脂肪|前日|前回|差|変化|増減|比|率|goal|target|ideal|lean|change|diff|fat|%/;
const DATE = /日付|日時|年月日|日$|date/;
const NOT_DATE = /誕生|生年|更新|作成|登録|birth|update|create|zone/;
const TIME = /時刻|時間|time/;

interface Columns {
  date: number;
  time: number;
  weight: number;
  weightHeader: string;
}

function findColumns(row: string[]): Columns | null {
  const names = row.map((c) => c.normalize('NFKC').toLowerCase());
  const weight = names.findIndex((n) => WEIGHT.test(n) && !NOT_WEIGHT.test(n));
  const isTime = (n: string) => TIME.test(n) && !NOT_DATE.test(n);
  let date = names.findIndex((n) => DATE.test(n) && !NOT_DATE.test(n));
  if (date < 0) date = names.findIndex(isTime);
  if (weight < 0 || date < 0 || weight === date) return null;
  const time = names.findIndex((n, i) => i !== date && i !== weight && isTime(n));
  return { date, time, weight, weightHeader: names[weight]! };
}

/** 見出しの前に説明の行が入っていることがあるので、はじめの数十行から探す */
const HEADER_SEARCH_ROWS = 30;

/** CSV から体重の記録を取り出す。日付と体重の列が見つからなければ null。 */
export function readWeightCsv(text: string): WeightCsv | null {
  const body = text.replace(/^\uFEFF/, '');
  for (const delimiter of [',', '\t', ';']) {
    const rows = parseCsv(body, delimiter);
    for (let i = 0; i < Math.min(rows.length, HEADER_SEARCH_ROWS); i++) {
      const cols = findColumns(rows[i]!);
      if (cols) return readRows(rows.slice(i + 1), cols);
    }
    // 見出しのない「日付,体重」の2列だけの表
    if (rows.length > 0 && rows.every((r) => r.length === 2) && parseCsvDate(rows[0]![0]!)) {
      return readRows(rows, { date: 0, time: -1, weight: 1, weightHeader: '' });
    }
  }
  return null;
}

function readRows(rows: string[][], cols: Columns): WeightCsv {
  const out: WeightCsv = { records: [], unreadable: 0 };
  for (const r of rows) {
    const cell = r[cols.weight] ?? '';
    if (/^[-−ー–—]*$/.test(cell)) continue; // 測っていない日
    const kg = parseCsvWeight(cell, cols.weightHeader);
    const day = r[cols.date] ?? '';
    let d = parseCsvDate(day);
    if (d && !d.hasTime && cols.time >= 0) d = parseCsvDate(`${day} ${r[cols.time] ?? ''}`) ?? d;
    if (kg === null || !d) out.unreadable++;
    else out.records.push({ ...d, kg });
  }
  return out;
}

export interface WeightMatch<T> {
  /** 体重を入れる写真 */
  matches: { photo: T; kg: number }[];
  /** すでに体重が入っているので変えない写真の数 */
  kept: number;
  /** 撮影日が読めず、ファイルの日付で代用しているので入れない写真の数 */
  undated: number;
  /** 同じ日の記録がない写真の数 */
  missing: number;
}

const dayKey = (d: CaptureDate) => (d.year * 100 + d.month) * 100 + d.day;
const minutes = (d: CaptureDate) => d.hour * 60 + d.minute;

/**
 * 写真に、同じ日の体重を割り当てる。1日に何度も測っていれば、撮った時刻に一番近いもの。
 * 別の日の体重で埋めることはしない（その日の体重だと誤解されるため）。
 */
export function matchWeights<T extends Pick<Photo, 'date' | 'dateSource' | 'weight'>>(
  photos: readonly T[],
  records: readonly WeightRecord[],
): WeightMatch<T> {
  const byDay = new Map<number, WeightRecord[]>();
  for (const r of records) {
    const list = byDay.get(dayKey(r.date));
    if (list) list.push(r);
    else byDay.set(dayKey(r.date), [r]);
  }
  const out: WeightMatch<T> = { matches: [], kept: 0, undated: 0, missing: 0 };
  for (const photo of photos) {
    if (photo.weight !== undefined) {
      out.kept++;
      continue;
    }
    if (photo.dateSource === 'file') {
      out.undated++;
      continue;
    }
    const gap = (r: WeightRecord) =>
      r.hasTime ? Math.abs(minutes(r.date) - minutes(photo.date)) : Infinity;
    const best = byDay
      .get(dayKey(photo.date))
      ?.reduce((a, b) => (gap(b) < gap(a) ? b : a));
    if (best) out.matches.push({ photo, kg: best.kg });
    else out.missing++;
  }
  return out;
}

/** 記録の期間と体重の幅（確認画面用）。records は1件以上。 */
export function summarize(records: readonly WeightRecord[]): {
  from: CaptureDate;
  to: CaptureDate;
  min: number;
  max: number;
} {
  let { date: from, date: to, kg: min, kg: max } = records[0]!;
  for (const { date, kg } of records) {
    if (dateSortKey(date) < dateSortKey(from)) from = date;
    if (dateSortKey(date) > dateSortKey(to)) to = date;
    min = Math.min(min, kg);
    max = Math.max(max, kg);
  }
  return { from, to, min, max };
}
