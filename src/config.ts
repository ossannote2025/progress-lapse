/** 調整用の定数をここにまとめる。 */

/** 肩・腰の4点の visibility がすべてこの値以上なら「自動合わせ成功」。 */
export const VISIBILITY_THRESHOLD = 0.5;

/** 姿勢推定に渡す画像の長辺（px）。大きな写真のまま推論するとiPhoneでメモリが足りなくなる。 */
export const ANALYSIS_LONG_SIDE = 1024;

/** 1枚の写真から検出する人数の上限。複数人いれば一番大きい人を使う。 */
export const MAX_POSES = 3;

/** 書き出す動画（と位置合わせの基準）のキャンバスの大きさ。スマホの写真と同じ 3:4 */
export const OUTPUT_WIDTH = 1080;
export const OUTPUT_HEIGHT = 1440;

/**
 * 位置合わせの基準の配置（出力キャンバス上の px）。
 * どの写真も、体の中心線（肩の中点と腰の中点を通る線）が縦にまっすぐになり、
 * 頭（両耳の中点の高さ）と腰の中点がここに来るように拡大縮小・回転・平行移動する。
 * 肩幅や腰幅は体型で変わるので基準にしない（変化はそのまま映る）。
 * 体をできるだけ大きく見せつつ、スマホを構えて横に張ったひじが左右で切れない大きさにしている。
 * 縦の位置は、頭から腰下までの 3:4 の写真で上下に黒い余白が出にくいように決めている。
 */
export const TARGET_HEAD = { x: 540, y: 550 } as const;
export const TARGET_HIP_MID = { x: 540, y: 1300 } as const;

/**
 * 端末内に保存する「手動で直した位置」の基準の配置。
 * 上の基準の配置を変えても、保存済みの位置をほかの写真とそろえ直せるように、保存する値はこの配置のまま変えない。
 */
export const STORED_HEAD = { x: 540, y: 607 } as const;
export const STORED_HIP_MID = { x: 540, y: 1260 } as const;

/**
 * 自動合わせの結果が怪しいとみなす条件（満たせば「要確認」にする）。
 * 胴の傾きが大きすぎる、または写真の中で胴が小さすぎる場合。
 */
export const MAX_TORSO_TILT_DEG = 30;
export const MIN_TORSO_LENGTH = 0.05; // 画像の高さに対する割合

/**
 * 「頭〜腰」の長さが「肩〜腰」の何倍か。頭が写っていない・隠れている写真で、頭の高さを見積もるのに使う。
 * ほかの写真から本人の値がわかるときはそちらを使い、この値は1枚もわからないときだけ使う。
 */
export const DEFAULT_HEAD_RATIO = 1.42;
/** この範囲を外れたら、頭の検出を間違えているとみなす */
export const HEAD_RATIO_RANGE = [1.15, 1.9] as const;

/** 書き出し・拡大表示で写真をデコードするときの長辺の上限（iPhone のメモリ対策） */
export const MAX_SOURCE_LONG_SIDE = 2048;

/** 端末内に保存する写真の長辺。書き出しで使う大きさの上限と同じにする（それ以上は使わない） */
export const STORE_LONG_SIDE = MAX_SOURCE_LONG_SIDE;

/** 書き出しのフレームレート */
export const OUTPUT_FPS = 30;
/** H.264 のビットレート（bps）。静止画が多いので控えめ */
export const OUTPUT_BITRATE = 6_000_000;

/** 書き出し設定の初期値（秒） */
export const DEFAULT_FRAME_DURATION = 0.4;
export const DEFAULT_FADE_DURATION = 0.2;
export const DEFAULT_END_HOLD = 1.0;
/** 書き出し設定のスライダーの範囲（秒） */
export const EXPORT_RANGES = {
  frameDuration: { min: 0.1, max: 2, step: 0.1 },
  fade: { min: 0, max: 1, step: 0.1 },
  endHold: { min: 0.4, max: 3, step: 0.2 },
} as const;

/** 背景をぼかすとき、出力の何 px を1マスに縮めて計算するか（1080 と 1440 の公約数にする） */
export const BLUR_CELL = 12;
/** ぼかしの強さ（マス）。ほかの人の顔が見分けられない強さにする */
export const BLUR_RADIUS = 3;
/** 背景を単色にするときの色 */
export const BACKGROUND_COLOR = '#8E9693';
/** 人物らしさがこの範囲の間だけ半透明にする（下回れば背景、上回れば本人） */
export const MASK_RANGE = [0.35, 0.75] as const;

/** 撮影中の姿勢推定に渡す画像の高さ（px）。速さを優先して小さめ */
export const LIVE_ANALYSIS_HEIGHT = 640;
/** 撮影中の姿勢推定と推定の間に空ける時間の下限（ms）。画面の動きを止めないため */
export const LIVE_ANALYSIS_GAP_MS = 80;

/**
 * 撮影のお手本と「合っている」とみなす範囲。長さは出力キャンバス（1080×1440）の px。
 * 頭〜腰が 750px なので、90px はおよそ 9cm。撮ったあとに自動で合わせるので、厳しくしすぎない。
 */
export const GUIDE_TOLERANCE = { scale: 0.07, x: 55, y: 70, tiltDeg: 5, arm: 90 } as const;

/** 撮影画面で切り替えられるタイマー（秒）。0 はなし */
export const TIMER_CHOICES = [0, 3, 10] as const;
/** 撮影した写真の JPEG 品質 */
export const SHOT_JPEG_QUALITY = 0.92;
