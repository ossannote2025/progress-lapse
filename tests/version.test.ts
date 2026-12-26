import { describe, expect, it } from 'vitest';
import { isNewer, parseVersion } from '../src/version';

describe('isNewer', () => {
  it('けたごとに数として比べる', () => {
    expect(isNewer('0.0.100', '0.0.99')).toBe(true);
    expect(isNewer('0.1.5', '0.0.99')).toBe(true);
    expect(isNewer('0.0.99', '0.0.100')).toBe(false);
  });
  it('同じなら新しくない', () => {
    expect(isNewer('0.0.52', '0.0.52')).toBe(false);
    expect(isNewer('0.0.1-dev', '0.0.1-dev')).toBe(false);
  });
});

describe('parseVersion', () => {
  it('バージョンを取り出す', () => {
    expect(parseVersion({ version: '0.0.52' })).toBe('0.0.52');
  });
  it('形が違えば例外', () => {
    for (const bad of [null, {}, { version: 52 }, { version: '<b>1.0</b>' }]) {
      expect(() => parseVersion(bad)).toThrow();
    }
  });
});
