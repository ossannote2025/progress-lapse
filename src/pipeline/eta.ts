/** 残り時間の見積もり（純粋な関数）。 */

/**
 * これまでの平均の速さから残り時間（秒）を見積もる。
 * 最初のうち（1件も終わっていない、または1秒未満）は当てにならないので null。
 */
export function estimateRemaining(elapsedMs: number, done: number, total: number): number | null {
  if (done <= 0 || elapsedMs < 1000 || total <= 0) return null;
  if (done >= total) return 0;
  return ((elapsedMs / done) * (total - done)) / 1000;
}

/** 「残り約30秒」「残り約2分」の形にする。 */
export function formatRemaining(sec: number | null): string {
  if (sec === null) return '';
  if (sec < 10) return 'まもなく完了';
  if (sec < 60) return `残り約${Math.max(10, Math.round(sec / 5) * 5)}秒`;
  return `残り約${Math.round(sec / 60)}分`;
}

/** バイト数を「12.3MB」の形にする。 */
export function formatMB(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(1)}MB`;
}
