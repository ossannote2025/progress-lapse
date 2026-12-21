import { describe, expect, it } from 'vitest';
import { captureDateFromMillis, dateSortKey, formatDate } from '../src/pipeline/date';
import { photoStatus, sortPhotos } from '../src/pipeline/photos';

const D = (y: number, mo: number, d: number, h = 0) => ({
  year: y, month: mo, day: d, hour: h, minute: 0, second: 0,
});

describe('formatDate', () => {
  it('2026.12.20 の形式', () => {
    expect(formatDate(D(2026, 12, 20))).toBe('2026.12.20');
    expect(formatDate(D(2025, 1, 3))).toBe('2025.01.03');
  });
});

describe('dateSortKey', () => {
  it('日時の順に大きくなる', () => {
    expect(dateSortKey(D(2025, 12, 31, 23))).toBeLessThan(dateSortKey(D(2026, 1, 1, 0)));
  });
});

describe('captureDateFromMillis', () => {
  it('ローカル時刻に直す', () => {
    const ms = new Date(2026, 11, 20, 9, 8, 7).getTime();
    expect(captureDateFromMillis(ms)).toEqual({
      year: 2026, month: 12, day: 20, hour: 9, minute: 8, second: 7,
    });
  });
});

describe('sortPhotos', () => {
  it('撮影日時 → 更新日時 → 選んだ順', () => {
    const p = (id: number, date: ReturnType<typeof D>, lastModified = 0) => ({
      id, date, file: { lastModified },
    });
    const sorted = sortPhotos([
      p(0, D(2026, 3, 1)),
      p(1, D(2025, 1, 1)),
      p(2, D(2025, 6, 1), 20),
      p(3, D(2025, 6, 1), 10),
      p(4, D(2025, 6, 1), 10),
    ]);
    expect(sorted.map((x) => x.id)).toEqual([1, 3, 4, 2, 0]);
  });
});

describe('photoStatus', () => {
  const torso = null;
  const t = { a: 1, b: 0, tx: 0, ty: 0 };
  it('判定の優先順位', () => {
    expect(photoStatus({})).toBe('pending');
    expect(photoStatus({ pose: null })).toBe('error');
    expect(photoStatus({ pose: { status: 'none', torso, poseCount: 0 } })).toBe('none');
    expect(
      photoStatus({
        pose: { status: 'ok', torso, poseCount: 1 },
        align: { transform: t, source: 'auto', suspicious: false },
      }),
    ).toBe('ok');
    expect(
      photoStatus({
        pose: { status: 'ok', torso, poseCount: 1 },
        align: { transform: t, source: 'auto', suspicious: true },
      }),
    ).toBe('review');
    expect(
      photoStatus({
        pose: { status: 'review', torso, poseCount: 1 },
        align: { transform: t, source: 'auto', suspicious: false },
      }),
    ).toBe('review');
  });
});
