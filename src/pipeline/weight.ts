/** 体重（kg）の読み書き（純粋な関数）。0.1kg きざみで扱う。 */

/** 打ち間違い（桁の間違いなど）とみなさない範囲 */
const MIN_KG = 20;
const MAX_KG = 300;

export const isWeightInRange = (kg: number): boolean => kg >= MIN_KG && kg <= MAX_KG;

const round1 = (n: number) => Math.round(n * 10) / 10;

/**
 * 入力欄の文字を体重にする。空なら undefined（記録なし）、読めない・範囲外なら null。
 * 全角の数字、カンマの小数点、末尾の kg も受け付ける。
 */
export function parseWeight(text: string): number | undefined | null {
  const s = text.normalize('NFKC').trim().replace(',', '.').replace(/\s*kg$/i, '');
  if (s === '') return undefined;
  if (!/^\d+(\.\d*)?$/.test(s)) return null;
  const kg = round1(Number(s));
  return isWeightInRange(kg) ? kg : null;
}

/** 「62.5kg」の形式。 */
export function formatWeight(kg: number): string {
  return `${kg.toFixed(1)}kg`;
}

/** 「−3.2kg」「+1.0kg」「±0.0kg」の形式。 */
export function formatWeightChange(from: number, to: number): string {
  const d = round1(to - from);
  return `${d > 0 ? '+' : d < 0 ? '−' : '±'}${Math.abs(d).toFixed(1)}kg`;
}
