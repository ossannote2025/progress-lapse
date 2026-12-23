/**
 * 書き出し設定を端末内（localStorage）に保存し、次に開いたときも同じ設定で使えるようにする。
 *
 * - 写真とは別に保存する。数個の値だけで、IndexedDB の形を変えずに済み、起動時にすぐ読める
 * - 保存できない環境（プライベートブラウズなど）では、これまでどおり初期値で動く
 *
 * 実機確認済み（iPhone、2026-12-23）：ページを閉じて開き直しても設定が残っている。
 */
import {
  DEFAULT_END_HOLD,
  DEFAULT_FADE_DURATION,
  DEFAULT_FRAME_DURATION,
  EXPORT_RANGES,
} from '../config';
import type { ExportSettings } from '../pipeline/encode';

export type SavedExportSettings = ExportSettings & { includeNoPerson: boolean };

const KEY = 'progress-lapse:export-settings';

const DEFAULTS: Readonly<SavedExportSettings> = {
  frameDuration: DEFAULT_FRAME_DURATION,
  fade: DEFAULT_FADE_DURATION,
  endHold: DEFAULT_END_HOLD,
  showDate: true,
  // 人に見せる動画に気づかず入らないように、初期値はオフ
  showWeight: false,
  includeNoPerson: false,
  background: 'keep',
};

/** 保存した文字列を設定に戻す。読めない項目・範囲外の項目だけを初期値にする。 */
export function parseExportSettings(text: string | null): SavedExportSettings {
  const s = { ...DEFAULTS };
  let raw: unknown;
  try {
    raw = JSON.parse(text ?? 'null');
  } catch {
    return s;
  }
  if (typeof raw !== 'object' || raw === null) return s;
  const o = raw as Record<string, unknown>;
  for (const k of ['frameDuration', 'fade', 'endHold'] as const) {
    const v = o[k];
    if (typeof v === 'number' && v >= EXPORT_RANGES[k].min && v <= EXPORT_RANGES[k].max) s[k] = v;
  }
  for (const k of ['showDate', 'showWeight', 'includeNoPerson'] as const) {
    const v = o[k];
    if (typeof v === 'boolean') s[k] = v;
  }
  const bg = o.background;
  if (bg === 'keep' || bg === 'blur' || bg === 'solid') s.background = bg;
  return s;
}

export function loadExportSettings(): SavedExportSettings {
  try {
    return parseExportSettings(localStorage.getItem(KEY));
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveExportSettings(s: SavedExportSettings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // 保存できなくても、開いている間は設定どおりに動く
  }
}
