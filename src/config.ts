/** 調整用の定数をここにまとめる。 */

/** 肩・腰の4点の visibility がすべてこの値以上なら「自動合わせ成功」。 */
export const VISIBILITY_THRESHOLD = 0.5;

/** 姿勢推定に渡す画像の長辺（px）。大きな写真のまま推論するとiPhoneでメモリが足りなくなる。 */
export const ANALYSIS_LONG_SIDE = 1024;

/** 1枚の写真から検出する人数の上限。複数人いれば一番大きい人を使う。 */
export const MAX_POSES = 3;
