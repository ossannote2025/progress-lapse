import { describe, expect, it } from 'vitest';
import type { CaptureDate } from '../src/pipeline/exif';
import {
  decodeCsv, matchWeights, parseCsv, parseCsvDate, readWeightCsv, summarize,
} from '../src/pipeline/weightcsv';

const at = (month: number, day: number, hour = 0, minute = 0): CaptureDate => ({
  year: 2026, month, day, hour, minute, second: 0,
});
const kgs = (text: string) => readWeightCsv(text)?.records.map((r) => r.kg);

describe('decodeCsv', () => {
  it('UTF-8・Shift_JIS・UTF-16 を読む', () => {
    expect(decodeCsv(new TextEncoder().encode('体重'))).toBe('体重');
    expect(decodeCsv(new Uint8Array([0x91, 0xcc, 0x8f, 0x64]))).toBe('体重');
    expect(decodeCsv(new Uint8Array([0xff, 0xfe, 0x53, 0x4f, 0xcd, 0x91]))).toBe('体重');
  });
});

describe('parseCsv', () => {
  it('引用符の中の区切りと改行、"" を読む。空の行は除く', () => {
    expect(parseCsv('a,"b,\n""c"""\r\n\r\n,\r\nd,e')).toEqual([['a', 'b,\n"c"'], ['d', 'e']]);
  });
});

describe('parseCsvDate', () => {
  it('年が先の書き方を読む', () => {
    for (const s of ['2026/1/5', '2026-01-05', '2026.1.5', '2026年1月5日', '20260105', '２０２６/０１/０５', '2026/01/05(月)']) {
      expect(parseCsvDate(s)).toEqual({ date: at(1, 5), hasTime: false });
    }
  });
  it('時刻を読む', () => {
    for (const s of ['2026/1/5 19:05', '2026-01-05T19:05:30+09:00', '2026年1月5日 午後7時5分', '2026-01-05 7:05:30 PM', '20260105 19:05']) {
      expect(parseCsvDate(s)).toEqual({ date: at(1, 5, 19, 5), hasTime: true });
    }
    expect(parseCsvDate('2026/1/5 午前12:10')?.date).toEqual(at(1, 5, 0, 10));
  });
  it('世界標準時は端末の時刻に直す', () => {
    const local = new Date(Date.UTC(2026, 0, 5, 22, 0));
    expect(parseCsvDate('2026-01-05T22:00:00Z')?.date).toMatchObject({
      day: local.getDate(), hour: local.getHours(),
    });
  });
  it('月と日を取り違えるおそれがあるもの、ありえない日付は読まない', () => {
    for (const s of ['12/20/2026', '20/12/2026', '2026/2/30', '2026/13/1', '', '合計']) {
      expect(parseCsvDate(s)).toBeNull();
    }
  });
});

describe('readWeightCsv', () => {
  it('ほかの列が混ざっていても体重の列を選ぶ', () => {
    expect(kgs('"測定日","体脂肪率(%)","目標体重(kg)","除脂肪体重(kg)","体重(kg)"\n"2026/01/05 07:00","15.2","60","52","62.50"')).toEqual([62.5]);
    expect(kgs('Date,"Fat mass (kg)","Weight (kg)"\n"2026-01-05 07:00:00",9,62.5')).toEqual([62.5]);
  });
  it('見出しの前の説明、BOM、タブとセミコロン区切り', () => {
    expect(kgs('\uFEFF体重の記録\n期間,2026年\n日付,体重\n2026/1/5,62.5')).toEqual([62.5]);
    expect(kgs('日付\t体重\n2026/1/5\t62.5')).toEqual([62.5]);
    expect(kgs('Date;Weight\n2026-01-05;62,5')).toEqual([62.5]);
  });
  it('日付と時刻が別の列', () => {
    expect(readWeightCsv('日付,時刻,体重\n2026/1/5,7:30,62.5')?.records).toEqual([
      { date: at(1, 5, 7, 30), hasTime: true, kg: 62.5 },
    ]);
  });
  it('見出しのない2列', () => {
    expect(kgs('2026/1/5,62.5\n2026/1/6,62.3')).toEqual([62.5, 62.3]);
  });
  it('ポンドは kg に直す', () => {
    expect(kgs('Date,Weight (lb)\n2026-01-05,150')).toEqual([68]);
    expect(kgs('Date,Weight\n2026-01-05,150 lbs')).toEqual([68]);
  });
  it('測っていない日は飛ばし、読めない行は数える', () => {
    const r = readWeightCsv('日付,体重\n2026/1/5,\n2026/1/6,-\n2026/1/7,625\n1/8/2026,62\n2026/1/9,62')!;
    expect(r.records.map((x) => x.kg)).toEqual([62]);
    expect(r.unreadable).toBe(2);
  });
  it('列が見つからなければ null', () => {
    expect(readWeightCsv('日付,歩数\n2026/1/5,8000')).toBeNull();
    expect(readWeightCsv('')).toBeNull();
  });
});

describe('matchWeights', () => {
  const rec = (date: CaptureDate, kg: number, hasTime = true) => ({ date, kg, hasTime });
  const photo = (date: CaptureDate, dateSource: 'exif' | 'file' | 'manual' = 'exif', weight?: number) => ({
    date, dateSource, weight,
  });
  it('同じ日で、撮った時刻に一番近い記録を入れる', () => {
    const p = photo(at(1, 5, 19));
    const r = matchWeights([p], [rec(at(1, 5), 60, false), rec(at(1, 5, 7), 62), rec(at(1, 5, 21), 63), rec(at(1, 6), 64)]);
    expect(r.matches).toEqual([{ photo: p, kg: 63 }]);
  });
  it('入力済み・撮影日が不明・記録なしの写真には入れない', () => {
    const r = matchWeights(
      [photo(at(1, 5), 'exif', 61), photo(at(1, 5), 'file'), photo(at(1, 7)), photo(at(1, 5), 'manual')],
      [rec(at(1, 5), 62)],
    );
    expect(r).toMatchObject({ kept: 1, undated: 1, missing: 1 });
    expect(r.matches).toHaveLength(1);
  });
});

it('summarize：期間と幅', () => {
  const r = readWeightCsv('日付,体重\n2026/3/1,61\n2026/1/5,63\n2026/2/1,60.5')!.records;
  expect(summarize(r)).toEqual({ from: at(1, 5), to: at(3, 1), min: 60.5, max: 63 });
});
