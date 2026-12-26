import { describe, expect, it } from 'vitest';
import { crc32, ZipReader, ZipWriter } from '../src/pipeline/zip';

const bytes = (...n: number[]) => new Uint8Array(n);
const make = async (files: Record<string, Uint8Array<ArrayBuffer>>) => {
  const w = new ZipWriter();
  for (const [name, data] of Object.entries(files)) await w.add(name, new Blob([data]));
  return w.finish();
};
const kindOf = (p: Promise<unknown>) => p.then(() => 'ok', (e) => e.kind);

describe('crc32', () => {
  it('決まった値になる', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  });
});

describe('ZIP の読み書き', () => {
  const big = new Uint8Array(200_000).map((_, i) => (i * 7) % 251);
  const files = { 'a.jpg': bytes(1, 2, 3), 'dir/big.jpg': big, 'empty.txt': bytes() };

  it('書いて読み戻すと中身が一致する', async () => {
    const zip = await ZipReader.open(await make(files));
    for (const [name, data] of Object.entries(files)) {
      expect(await zip.read(name, 1e6)).toEqual(data);
    }
    expect(zip.has('b.jpg')).toBe(false);
  });
  it('0個でも開ける', async () => {
    expect((await ZipReader.open(await make({}))).has('a')).toBe(false);
  });
  it('どこで切れていても broken、4バイト未満なら not-zip', async () => {
    const zip = await make({ 'a.jpg': bytes(1, 2, 3), 'b.jpg': bytes(4) });
    for (let n = 0; n < zip.size; n++) {
      expect(await kindOf(ZipReader.open(zip.slice(0, n)))).toBe(n < 4 ? 'not-zip' : 'broken');
    }
  });
  it('途中が抜けたファイルは broken', async () => {
    const zip = await make(files);
    const cut = new Blob([zip.slice(0, 1000), zip.slice(2000)]);
    expect(await kindOf(ZipReader.open(cut))).toBe('broken');
  });
  it('ZIP でないファイルは not-zip', async () => {
    expect(await kindOf(ZipReader.open(new Blob([big])))).toBe('not-zip');
  });
  it('中身が変わっていれば、そのファイルだけ読めない', async () => {
    const data = new Uint8Array(await (await make(files)).arrayBuffer());
    data[30 + 'a.jpg'.length]! ^= 1;
    const zip = await ZipReader.open(new Blob([data]));
    expect(await kindOf(zip.read('a.jpg', 100))).toBe('broken');
    expect(await zip.read('dir/big.jpg', 1e6)).toEqual(big);
  });
  it('上限より大きいファイルは読まない', async () => {
    const zip = await ZipReader.open(await make(files));
    expect(await kindOf(zip.read('dir/big.jpg', 1000))).toBe('broken');
  });
});
