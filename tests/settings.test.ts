import { describe, expect, it } from 'vitest';
import { parseExportSettings } from '../src/storage/settings';

const defaults = {
  frameDuration: 0.4,
  fade: 0.2,
  endHold: 1.0,
  showDate: true,
  showWeight: false,
  includeNoPerson: false,
  background: 'keep',
};

describe('parseExportSettings', () => {
  it('保存した値をそのまま戻す', () => {
    const s = {
      frameDuration: 1.2,
      fade: 0,
      endHold: 2,
      showDate: false,
      showWeight: true,
      includeNoPerson: true,
      background: 'blur',
    };
    expect(parseExportSettings(JSON.stringify(s))).toEqual(s);
  });
  it('保存がない・壊れているときは初期値', () => {
    for (const t of [null, '', '{', 'null', '3', '[]']) {
      expect(parseExportSettings(t)).toEqual(defaults);
    }
  });
  it('おかしい項目だけを初期値にし、知らない項目は捨てる', () => {
    const t = JSON.stringify({ frameDuration: 99, fade: '0.5', endHold: 2, showDate: 0, background: 'x', other: 1 });
    expect(parseExportSettings(t)).toEqual({ ...defaults, endHold: 2 });
  });
});
