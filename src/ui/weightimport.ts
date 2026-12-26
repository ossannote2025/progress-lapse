import { formatDate } from '../pipeline/date';
import { formatWeight } from '../pipeline/weight';
import { decodeCsv, matchWeights, readWeightCsv, summarize } from '../pipeline/weightcsv';
import { state } from '../state';
import * as db from '../storage/db';
import { confirmScreen } from './screen';

/** 間違えて動画などを選んだときに、全部を読み込まないための上限 */
const MAX_BYTES = 20 * 1024 * 1024;

/**
 * 体重の CSV を読み、確認のうえで写真に入れる。CSV は端末の中で読むだけで、保存も送信もしない。
 * 画面に出す結果の文と、写真に入れたかどうかを返す。
 */
export async function importWeights(file: File): Promise<{ message: string; changed: boolean }> {
  const stop = (message: string) => ({ message, changed: false });
  if (file.size > MAX_BYTES) return stop('ファイルが大きすぎます。体重のCSVを選んでください');
  let csv;
  try {
    csv = readWeightCsv(decodeCsv(new Uint8Array(await file.arrayBuffer())));
  } catch (e) {
    console.error(e);
    return stop('ファイルを開けませんでした');
  }
  if (!csv) return stop('日付と体重の列が見つかりませんでした。1行目に「日付」「体重」の見出しがあるCSVを選んでください');
  if (csv.records.length === 0) {
    return stop('体重の記録を読めませんでした。日付は「2026/12/20」のように年が先のものだけ読めます');
  }

  const m = matchWeights(state.photos, csv.records);
  const notes: string[] = [];
  if (m.kept > 0) notes.push(`${m.kept}枚はすでに体重が入っているので変えません。`);
  if (m.missing > 0) notes.push(`${m.missing}枚は同じ日の記録がありません。`);
  if (m.undated > 0) notes.push(`${m.undated}枚は撮影日が読めていないので入れません（メイン画面で大きな写真を押し、日付を直すと入れられます）。`);
  if (csv.unreadable > 0) notes.push(`CSVの${csv.unreadable}行は読めませんでした。`);
  if (m.matches.length === 0) return stop(`体重を入れられる写真がありませんでした。${notes.join('')}`);

  const s = summarize(csv.records);
  const ok = await confirmScreen({
    title: `${m.matches.length}枚に体重を入れますか？`,
    text: `CSVの記録は${csv.records.length}件です（${formatDate(s.from)}〜${formatDate(s.to)}、${formatWeight(s.min)}〜${formatWeight(s.max)}）。写真と同じ日の体重を入れます。${notes.join('')}`,
    ok: '入れる',
  });
  if (!ok) return stop('');

  let failed = 0;
  for (const { photo, kg } of m.matches) {
    photo.weight = kg;
    if (photo.storeKey && !(await db.patch(photo.storeKey, { weight: kg }))) failed++;
  }
  return {
    message:
      `${m.matches.length}枚に体重を入れました` +
      (failed > 0 ? `。${failed}枚は端末に保存できなかったので、次に開いたときは元に戻ります` : ''),
    changed: true,
  };
}
