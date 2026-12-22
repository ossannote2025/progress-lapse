import type { CaptureDate } from './exif';

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

/** 「2026.12.20」の形式。 */
export function formatDate(d: CaptureDate): string {
  return `${d.year}.${pad(d.month)}.${pad(d.day)}`;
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
