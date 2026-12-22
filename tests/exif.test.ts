import { describe, expect, it } from 'vitest';
import {
  findHeicExif,
  parseExifDateString,
  readHeicExifPayload,
  readJpegDate,
  readTiffDate,
  withJpegDate,
} from '../src/pipeline/exif';
import { buildHeic, buildJpeg, buildTiff } from './exif-fixtures';

const D = (y: number, mo: number, d: number, h = 0, mi = 0, s = 0) => ({
  year: y, month: mo, day: d, hour: h, minute: mi, second: s,
});

describe('parseExifDateString', () => {
  it('EXIF の日時文字列を読む', () => {
    expect(parseExifDateString('2026:12:20 07:15:30')).toEqual(D(2026, 12, 20, 7, 15, 30));
  });
  it('空や 0000:00:00 は null', () => {
    expect(parseExifDateString('0000:00:00 00:00:00')).toBeNull();
    expect(parseExifDateString('    :  :     :  :  ')).toBeNull();
    expect(parseExifDateString('')).toBeNull();
  });
});

describe('readTiffDate', () => {
  it('DateTimeOriginal を優先する（リトルエンディアン）', () => {
    const t = buildTiff({
      original: '2025:01:03 08:00:00',
      digitized: '2025:01:04 08:00:00',
      ifd0DateTime: '2025:02:01 00:00:00',
    });
    expect(readTiffDate(t, 0)).toEqual(D(2025, 1, 3, 8));
  });
  it('ビッグエンディアンでも読める', () => {
    const t = buildTiff({ littleEndian: false, original: '2024:06:30 23:59:59' });
    expect(readTiffDate(t, 0)).toEqual(D(2024, 6, 30, 23, 59, 59));
  });
  it('Original がなければ Digitized、それもなければ IFD0 の DateTime', () => {
    expect(readTiffDate(buildTiff({ digitized: '2023:03:03 03:03:03' }), 0)).toEqual(
      D(2023, 3, 3, 3, 3, 3),
    );
    expect(readTiffDate(buildTiff({ ifd0DateTime: '2022:02:02 02:02:02' }), 0)).toEqual(
      D(2022, 2, 2, 2, 2, 2),
    );
  });
  it('日時がなければ null', () => {
    expect(readTiffDate(buildTiff({}), 0)).toBeNull();
  });
  it('壊れたデータでも例外を出さない', () => {
    const t = buildTiff({ original: '2025:01:03 08:00:00' });
    expect(readTiffDate(t.slice(0, 20), 0)).toBeNull();
    expect(readTiffDate(new Uint8Array([1, 2, 3]), 0)).toBeNull();
  });
});

describe('readJpegDate', () => {
  it('APP1 の Exif から読む', () => {
    const jpg = buildJpeg(buildTiff({ original: '2026:12:20 06:30:00' }));
    expect(readJpegDate(jpg)).toEqual(D(2026, 12, 20, 6, 30));
  });
  it('Exif がない JPEG は null', () => {
    expect(readJpegDate(buildJpeg(null))).toBeNull();
  });
  it('JPEG でなければ null', () => {
    expect(readJpegDate(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBeNull();
  });
});

describe('HEIC', () => {
  for (const ilocVersion of [0, 1] as const) {
    it(`iloc version ${ilocVersion} から Exif の位置を見つけて読む`, () => {
      const heic = buildHeic(buildTiff({ original: '2025:07:07 19:45:00' }), { ilocVersion });
      const loc = findHeicExif(heic);
      expect(loc).not.toBeNull();
      const payload = heic.slice(loc!.offset, loc!.offset + loc!.length);
      expect(readHeicExifPayload(payload)).toEqual(D(2025, 7, 7, 19, 45));
    });
  }
  it('ISOBMFF でなければ null', () => {
    expect(findHeicExif(buildJpeg(null))).toBeNull();
  });
});

describe('withJpegDate', () => {
  it('入れた撮影日時を読み戻せて、元のデータは変わらない', () => {
    const src = buildJpeg(null);
    const out = withJpegDate(src, D(2026, 1, 2, 3, 4, 5));
    expect(readJpegDate(out)).toEqual(D(2026, 1, 2, 3, 4, 5));
    expect([...out.slice(out.length - src.length + 2)]).toEqual([...src.slice(2)]);
  });
  it('JPEG でなければ何もしない', () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    expect(withJpegDate(png, D(2026, 1, 2))).toBe(png);
  });
});
