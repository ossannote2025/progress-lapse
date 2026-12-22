import { DEFAULT_HEAD_RATIO } from '../config';
import { alignBody, containTransform, headRatio } from './align';
import { type AlignState, type Photo, photoAspect } from './photos';

type Alignable = Pick<Photo, 'pose' | 'manual' | 'align' | 'thumb'>;

/** 頭がはっきり写っている写真から、本人の「頭〜腰」と「肩〜腰」の比（中央値）を求める。 */
export function personalHeadRatio(photos: Alignable[]): number {
  const ratios: number[] = [];
  for (const p of photos) {
    const aspect = photoAspect(p);
    if (!aspect || p.pose?.status !== 'ok' || !p.pose.torso) continue;
    const r = headRatio(p.pose.torso, p.pose.head, aspect);
    if (r !== null) ratios.push(r);
  }
  if (ratios.length === 0) return DEFAULT_HEAD_RATIO;
  ratios.sort((a, b) => a - b);
  const m = ratios.length >> 1;
  return ratios.length % 2 ? ratios[m]! : (ratios[m - 1]! + ratios[m]!) / 2;
}

/** 自動の位置合わせ（手動の補正は見ない）。胴が取れなければ写真全体を収める。 */
export function autoAlign(p: Alignable, ratio: number): AlignState | undefined {
  const aspect = photoAspect(p);
  if (!aspect) return undefined;
  const r = p.pose?.torso ? alignBody(p.pose.torso, p.pose.head, aspect, ratio) : null;
  return r
    ? { transform: r.transform, source: 'auto', suspicious: r.suspicious }
    : { transform: containTransform(aspect), source: 'fallback', suspicious: false };
}

/** すべての写真の位置を決め直す。手動で直した写真は手動の結果を使う。 */
export function alignAll(photos: Alignable[]): void {
  const ratio = personalHeadRatio(photos);
  for (const p of photos) {
    p.align = p.manual
      ? { transform: p.manual, source: 'manual', suspicious: false }
      : autoAlign(p, ratio);
  }
}
