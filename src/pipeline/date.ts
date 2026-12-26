import type { CaptureDate } from './exif';

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

/** 「2026.12.20」の形式。 */
export function formatDate(d: CaptureDate): string {
  return `${d.year}.${pad(d.month)}.${pad(d.day)}`;
}

/** 今日の日付を「20261220」の形式にする（保存するファイルの名前用）。 */
export function todayStamp(): string {
  const d = captureDateFromMillis(Date.now());
  return `${d.year}${pad(d.month)}${pad(d.day)}`;
}

/** a から b までの日数（時刻は見ず、カレンダーの日付で数える）。 */
export function daysBetween(a: CaptureDate, b: CaptureDate): number {
  const day = (d: CaptureDate) => Date.UTC(d.year, d.month - 1, d.day) / 86_400_000;
  return Math.round(day(b) - day(a));
}

/** 並べ替え用の数値（YYYYMMDDhhmmss）。タイムゾーンは考えない（EXIF の値をそのまま比べる）。 */
export function dateSortKey(d: CaptureDate): number {
  return (
    ((((d.year * 100 + d.month) * 100 + d.day) * 100 + d.hour) * 100 + d.minute) * 100 + d.second
  );
}

/** <input type="datetime-local"> の値にする（「2026-12-20T09:05」）。秒は入らない。 */
export function toInputValue(d: CaptureDate): string {
  return `${pad(d.year, 4)}-${pad(d.month)}-${pad(d.day)}T${pad(d.hour)}:${pad(d.minute)}`;
}

/** <input type="datetime-local"> の値を読む。空や、ありえない日時は null。 */
export function fromInputValue(s: string): CaptureDate | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(s);
  if (!m) return null;
  const [year, month, day, hour, minute] = m.slice(1).map(Number) as [
    number, number, number, number, number,
  ];
  const t = new Date(Date.UTC(year, month - 1, day, hour, minute));
  const real =
    t.getUTCMonth() === month - 1 && t.getUTCDate() === day && t.getUTCHours() === hour && minute < 60;
  return year >= 1900 && real ? { year, month, day, hour, minute, second: 0 } : null;
}

/** ローカル時刻のミリ秒（File.lastModified など）を CaptureDate にする。 */
export function captureDateFromMillis(ms: number): CaptureDate {
  const t = new Date(ms);
  return {
    year: t.getFullYear(),
    month: t.getMonth() + 1,
    day: t.getDate(),
    hour: t.getHours(),
    minute: t.getMinutes(),
    second: t.getSeconds(),
  };
}
