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
 * どの写真も、肩の中点と腰の中点がここに来るように拡大縮小・回転・平行移動する。
 * 胴の長さ（2点の距離）がそろうので、肩幅などの変化はそのまま映る。
 * 縦の位置は、頭から腰下までの 3:4 の写真で上下に黒い余白が出にくいように決めている。
 */
export const TARGET_SHOULDER_MID = { x: 540, y: 800 } as const;
export const TARGET_HIP_MID = { x: 540, y: 1260 } as const;

/**
 * 自動合わせの結果が怪しいとみなす条件（満たせば「要確認」にする）。
 * 胴の傾きが大きすぎる、または写真の中で胴が小さすぎる場合。
 */
export const MAX_TORSO_TILT_DEG = 30;
export const MIN_TORSO_LENGTH = 0.05; // 画像の高さに対する割合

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
