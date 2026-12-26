import { describe, expect, it } from 'vitest';
import { captureDateFromMillis, dateSortKey, formatDate } from '../src/pipeline/date';
import { needsReview, photoKey, photoStatus, pickForExport, setManualDate, sortPhotos } from '../src/pipeline/photos';
import type { PoseResult } from '../src/pipeline/torso';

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
      id, date, lastModified,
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

describe('photoKey', () => {
  it('撮影日時と大きさが同じなら同じ目印（更新日時は見ない）', () => {
    const d = D(2026, 12, 20, 9);
    expect(photoKey(d, 'exif', { size: 100, lastModified: 1 })).toBe(
      photoKey(d, 'exif', { size: 100, lastModified: 2 }),
    );
  });
  it('大きさか撮影日時が違えば別の目印', () => {
    const d = D(2026, 12, 20, 9);
    const k = photoKey(d, 'exif', { size: 100, lastModified: 1 });
    expect(photoKey(d, 'exif', { size: 101, lastModified: 1 })).not.toBe(k);
    expect(photoKey(D(2026, 12, 20, 10), 'exif', { size: 100, lastModified: 1 })).not.toBe(k);
  });
  it('撮影日時が読めなければ更新日時で見分ける', () => {
    const d = D(2026, 12, 20);
    expect(photoKey(d, 'file', { size: 100, lastModified: 1 })).not.toBe(
      photoKey(d, 'file', { size: 100, lastModified: 2 }),
    );
  });
});

describe('setManualDate', () => {
  it('直すと順番が変わり、元の日時に戻せる', () => {
    const p = (id: number, date: ReturnType<typeof D>) => ({
      id, date, lastModified: 0, dateSource: 'file' as 'exif' | 'file' | 'manual',
      original: { date, source: 'file' as const },
    });
    const a = p(0, D(2026, 1, 1));
    const b = p(1, D(2026, 5, 1));
    setManualDate(b, D(2025, 5, 1));
    expect(b.dateSource).toBe('manual');
    expect(sortPhotos([a, b]).map((x) => x.id)).toEqual([1, 0]);
    setManualDate(b, undefined);
    expect(b.dateSource).toBe('file');
    expect(sortPhotos([a, b]).map((x) => x.id)).toEqual([0, 1]);
  });
});

describe('needsReview と pickForExport', () => {
  const thumb = { url: '', width: 3, height: 4 };
  const transform = { a: 1, b: 0, tx: 0, ty: 0 };
  const align = (source: 'auto' | 'fallback' | 'manual') => ({ transform, source, suspicious: false });
  const pose = (status: 'ok' | 'review' | 'none') => ({ status, torso: null }) as unknown as PoseResult;
  const ok = { thumb, pose: pose('ok'), align: align('auto') };
  const review = { thumb, pose: pose('review'), align: align('auto') };
  const none = { thumb, pose: pose('none'), align: align('fallback') };
  const failed = { thumb, pose: null, align: align('fallback') };
  const pending = { thumb, pose: undefined, align: align('fallback') };
  const fixed = { thumb, pose: pose('none'), align: align('manual') };
  const all = [ok, review, none, failed, pending, fixed];

  it('自信のない写真だけに印を付け、手で直した写真と解析前の写真には付けない', () => {
    expect(all.filter(needsReview)).toEqual([review, none, failed]);
  });
  it('入れない写真を理由ごとに数える', () => {
    expect(pickForExport(all, false)).toEqual({
      photos: [ok, review, fixed], noPerson: 1, failed: 1, pending: 1,
    });
  });
  it('体が見つからない写真は、設定で入れられる', () => {
    expect(pickForExport(all, true)).toEqual({
      photos: [ok, review, none, fixed], noPerson: 0, failed: 1, pending: 1,
    });
  });
});
