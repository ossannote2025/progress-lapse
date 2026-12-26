/**
 * バックアップ用の、無圧縮（stored）の ZIP の読み書き。
 *
 * - 中身はほとんど JPEG で、圧縮しても縮まないため圧縮しない
 * - 全体をメモリに載せないように、書くときは Blob をつなぐだけ、読むときは Blob.slice() で必要な所だけ読む
 * - ZIP64（4GB 超）・圧縮・暗号化には対応しない。更新日時は書かない（1980-01-01 で固定）
 */

const LOCAL_SIG = 0x04034b50;
const CENTRAL_SIG = 0x02014b50;
const END_SIG = 0x06054b50;
const LOCAL_SIZE = 30;
const CENTRAL_SIZE = 46;
const END_SIZE = 22;
/** 末尾に付けられるコメントの上限（仕様） */
const MAX_COMMENT = 0xffff;
const MAX_ENTRIES = 0xfffe;
const MAX_BYTES = 0xfffffffe;
/** 目次の大きさの上限。おかしなファイルで大量に読み込まないため */
const MAX_DIRECTORY = 16 * 1024 * 1024;
const VERSION = 20;
const DOS_DATE = 0x21; // 1980-01-01

export type ZipErrorKind = 'not-zip' | 'broken' | 'too-large';

export class ZipError extends Error {
  readonly kind: ZipErrorKind;
  constructor(kind: ZipErrorKind) {
    super(kind);
    this.name = 'ZipError';
    this.kind = kind;
  }
}

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});

export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

async function read(blob: Blob, start = 0, end = blob.size): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await blob.slice(start, end).arrayBuffer());
}

const viewOf = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);

/** ローカルヘッダーと目次に共通する部分（必要なバージョン〜追加情報の長さ）を書く。 */
function writeCommon(v: DataView, at: number, crc: number, size: number, nameLength: number): void {
  v.setUint16(at, VERSION, true);
  v.setUint16(at + 8, DOS_DATE, true);
  v.setUint32(at + 10, crc, true);
  v.setUint32(at + 14, size, true);
  v.setUint32(at + 18, size, true);
  v.setUint16(at + 22, nameLength, true);
}

/** 1つずつ足して ZIP を作る。名前は半角英数字だけを使うこと。 */
export class ZipWriter {
  private parts: BlobPart[] = [];
  private directory: Uint8Array<ArrayBuffer>[] = [];
  private offset = 0;

  /**
   * 中身は CRC の計算のために一度読むが、手元には残さず blob への参照だけを持つ。
   * 要実機確認：iPhone Safari で、IndexedDB から読んだ Blob をつないでもメモリに展開されないこと。
   */
  async add(name: string, blob: Blob): Promise<void> {
    const data = await read(blob);
    if (data.length !== blob.size) throw new Error('データを最後まで読めませんでした');
    const nameBytes = new TextEncoder().encode(name);
    const next = this.offset + LOCAL_SIZE + nameBytes.length + data.length;
    if (next > MAX_BYTES || this.directory.length >= MAX_ENTRIES) throw new ZipError('too-large');
    const crc = crc32(data);

    const local = new Uint8Array(LOCAL_SIZE + nameBytes.length);
    const lv = viewOf(local);
    lv.setUint32(0, LOCAL_SIG, true);
    writeCommon(lv, 4, crc, data.length, nameBytes.length);
    local.set(nameBytes, LOCAL_SIZE);

    const central = new Uint8Array(CENTRAL_SIZE + nameBytes.length);
    const cv = viewOf(central);
    cv.setUint32(0, CENTRAL_SIG, true);
    cv.setUint16(4, VERSION, true);
    writeCommon(cv, 6, crc, data.length, nameBytes.length);
    cv.setUint32(42, this.offset, true);
    central.set(nameBytes, CENTRAL_SIZE);

    this.parts.push(local, blob);
    this.directory.push(central);
    this.offset = next;
  }

  finish(): Blob {
    const size = this.directory.reduce((n, d) => n + d.length, 0);
    if (this.offset + size + END_SIZE > MAX_BYTES) throw new ZipError('too-large');
    const end = new Uint8Array(END_SIZE);
    const v = viewOf(end);
    v.setUint32(0, END_SIG, true);
    v.setUint16(8, this.directory.length, true);
    v.setUint16(10, this.directory.length, true);
    v.setUint32(12, size, true);
    v.setUint32(16, this.offset, true);
    return new Blob([...this.parts, ...this.directory, end], { type: 'application/zip' });
  }
}

interface ZipEntry {
  offset: number;
  size: number;
  crc: number;
  /** 無圧縮で、暗号化もされていない（このアプリで読める） */
  plain: boolean;
}

export class ZipReader {
  private file: Blob;
  private entries: Map<string, ZipEntry>;

  private constructor(file: Blob, entries: Map<string, ZipEntry>) {
    this.file = file;
    this.entries = entries;
  }

  /** 目次だけを読む。ZIP でない・途中で切れているなどは ZipError。 */
  static async open(file: Blob): Promise<ZipReader> {
    const tailStart = Math.max(0, file.size - END_SIZE - MAX_COMMENT);
    const tail = await read(file, tailStart);
    const tv = viewOf(tail);
    let end = tail.length - END_SIZE;
    while (
      end >= 0 &&
      !(tv.getUint32(end, true) === END_SIG && end + END_SIZE + tv.getUint16(end + 20, true) === tail.length)
    ) {
      end--;
    }
    if (end < 0) {
      const head = await read(file, 0, 4);
      const isZip = head.length === 4 && viewOf(head).getUint32(0, true) === LOCAL_SIG;
      throw new ZipError(isZip ? 'broken' : 'not-zip');
    }
    const count = tv.getUint16(end + 10, true);
    const size = tv.getUint32(end + 12, true);
    const start = tv.getUint32(end + 16, true);
    if (start + size !== tailStart + end || size > MAX_DIRECTORY) throw new ZipError('broken');

    const dir = await read(file, start, start + size);
    const dv = viewOf(dir);
    const entries = new Map<string, ZipEntry>();
    let at = 0;
    for (let i = 0; i < count; i++) {
      if (at + CENTRAL_SIZE > dir.length || dv.getUint32(at, true) !== CENTRAL_SIG) {
        throw new ZipError('broken');
      }
      const flags = dv.getUint16(at + 8, true);
      const method = dv.getUint16(at + 10, true);
      const packed = dv.getUint32(at + 20, true);
      const e: ZipEntry = {
        offset: dv.getUint32(at + 42, true),
        size: dv.getUint32(at + 24, true),
        crc: dv.getUint32(at + 16, true),
        plain: method === 0 && (flags & 1) === 0,
      };
      const nameEnd = at + CENTRAL_SIZE + dv.getUint16(at + 28, true);
      const next = nameEnd + dv.getUint16(at + 30, true) + dv.getUint16(at + 32, true);
      if (next > dir.length || e.offset + LOCAL_SIZE + packed > start || (e.plain && packed !== e.size)) {
        throw new ZipError('broken');
      }
      entries.set(new TextDecoder().decode(dir.subarray(at + CENTRAL_SIZE, nameEnd)), e);
      at = next;
    }
    if (at !== dir.length) throw new ZipError('broken');
    return new ZipReader(file, entries);
  }

  has(name: string): boolean {
    return this.entries.has(name);
  }

  /** 1つ分の中身を読む。読めない形式・maxBytes より大きい・壊れている（CRC が違う）ときは ZipError。 */
  async read(name: string, maxBytes: number): Promise<Uint8Array<ArrayBuffer>> {
    const e = this.entries.get(name);
    if (!e || !e.plain || e.size > maxBytes) throw new ZipError('broken');
    const head = await read(this.file, e.offset, e.offset + LOCAL_SIZE);
    const v = viewOf(head);
    if (head.length !== LOCAL_SIZE || v.getUint32(0, true) !== LOCAL_SIG) throw new ZipError('broken');
    const start = e.offset + LOCAL_SIZE + v.getUint16(26, true) + v.getUint16(28, true);
    const data = await read(this.file, start, start + e.size);
    if (data.length !== e.size || crc32(data) !== e.crc) throw new ZipError('broken');
    return data;
  }
}
