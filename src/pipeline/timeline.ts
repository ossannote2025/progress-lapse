/**
 * 動画のタイムライン（純粋な関数）。
 *
 * 写真 i には表示時間の「枠」があり（最初と最後は endHold、それ以外は frameDuration）、
 * 枠の最後の fade 秒で次の写真にクロスフェードする。動画の長さは枠の合計。
 */

export interface TimelineSettings {
  /** 1枚あたりの表示時間（秒） */
  frameDuration: number;
  /** クロスフェードの時間（秒）。枠の長さを超える分は枠の長さに切り詰める */
  fade: number;
  /** 最初と最後の写真の表示時間（秒） */
  endHold: number;
  fps: number;
}

export interface Slot {
  start: number;
  end: number;
  /** この枠の終わりで次の写真へ移るフェードの長さ（最後の枠は 0） */
  fade: number;
}

export interface Timeline {
  slots: Slot[];
  duration: number;
  totalFrames: number;
  fps: number;
}

export function buildTimeline(count: number, s: TimelineSettings): Timeline {
  const slots: Slot[] = [];
  let t = 0;
  for (let i = 0; i < count; i++) {
    const isEnd = i === 0 || i === count - 1;
    const d = Math.max(0, isEnd ? s.endHold : s.frameDuration);
    const fade = i < count - 1 ? Math.min(Math.max(0, s.fade), d) : 0;
    slots.push({ start: t, end: t + d, fade });
    t += d;
  }
  return { slots, duration: t, totalFrames: Math.round(t * s.fps), fps: s.fps };
}

export interface FrameSpec {
  /** 下に描く写真の番号 */
  from: number;
  /** 上に重ねる写真の番号（フェード中だけ） */
  to: number | null;
  /** 上に重ねる写真の不透明度（0〜1） */
  alpha: number;
}

/** k 番目のフレームに何を描くか。hint に前回の枠の番号を渡すと探索が速い。 */
export function frameAt(tl: Timeline, k: number, hint = 0): FrameSpec {
  const n = tl.slots.length;
  if (n === 0) return { from: -1, to: null, alpha: 0 };
  const t = k / tl.fps;
  let i = Math.min(Math.max(0, hint), n - 1);
  while (i > 0 && t < tl.slots[i]!.start) i--;
  while (i < n - 1 && t >= tl.slots[i]!.end) i++;
  const slot = tl.slots[i]!;
  if (slot.fade > 0 && i < n - 1) {
    const fadeStart = slot.end - slot.fade;
    if (t >= fadeStart) {
      const alpha = Math.min(1, Math.max(0, (t - fadeStart) / slot.fade));
      return { from: i, to: i + 1, alpha };
    }
  }
  return { from: i, to: null, alpha: 0 };
}

/** 秒を「12.3秒」「1分05秒」の形にする。 */
export function formatDuration(sec: number): string {
  // 先に丸めてから分ける（あとで丸めると「1分60秒」になる）
  const tenths = Math.round(sec * 10);
  if (tenths < 600) return `${(tenths / 10).toFixed(1)}秒`;
  const total = Math.round(sec);
  return `${Math.floor(total / 60)}分${String(total % 60).padStart(2, '0')}秒`;
}
