/**
 * EXIF から「撮影日時」だけを読む最小限のパーサー（純粋な関数）。
 *
 * - プライバシーのため、DateTimeOriginal / DateTimeDigitized / DateTime 以外のタグは読まない。
 *   GPS IFD（0x8825）にはたどり着かない作りにしてある。
 * - 対応形式：JPEG（APP1 の Exif）と HEIC/HEIF（ISOBMFF の Exif アイテム）。
 * - 外部ライブラリを使わないのは、依存を最小限にするため（CLAUDE.md「依存ライブラリのルール」）。
 */

export interface CaptureDate {
  year: number;
  month: number; // 1-12
  day: number;
  hour: number;
  minute: number;
  second: number;
}

const TAG_DATETIME = 0x0132; // IFD0
const TAG_EXIF_IFD = 0x8769; // IFD0 → Exif IFD へのポインタ
const TAG_DATETIME_ORIGINAL = 0x9003; // Exif IFD
const TAG_DATETIME_DIGITIZED = 0x9004; // Exif IFD
const TYPE_ASCII = 2;
const TYPE_LONG = 4;

/** "YYYY:MM:DD HH:MM:SS" を CaptureDate にする。不正な値（0000:00:00 など）は null。 */
export function parseExifDateString(s: string): CaptureDate | null {
  const m = /^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(s.trim());
  if (!m) return null;
  const [year, month, day, hour, minute, second] = m.slice(1).map(Number) as [
    number, number, number, number, number, number,
  ];
  if (year < 1900 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  if (hour > 23 || minute > 59 || second > 60) return null;
  return { year, month, day, hour, minute, second };
}

/** TIFF ヘッダー（"II*\0" / "MM\0*"）から撮影日時を読む。start は TIFF ヘッダーの位置。 */
export function readTiffDate(buf: Uint8Array, start: number): CaptureDate | null {
  if (start < 0 || start + 8 > buf.length) return null;
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const order = view.getUint16(start);
  let le: boolean;
  if (order === 0x4949) le = true;
  else if (order === 0x4d4d) le = false;
  else return null;
  if (view.getUint16(start + 2, le) !== 42) return null;

  const u16 = (p: number) => view.getUint16(p, le);
  const u32 = (p: number) => view.getUint32(p, le);

  // IFD のエントリを tag → エントリ位置 の Map にする（範囲外は無視）
  const readIfd = (rel: number): Map<number, number> => {
    const out = new Map<number, number>();
    const p = start + rel;
    if (rel <= 0 || p + 2 > buf.length) return out;
    const count = u16(p);
    for (let i = 0; i < count; i++) {
      const e = p + 2 + i * 12;
      if (e + 12 > buf.length) break;
      out.set(u16(e), e);
    }
    return out;
  };

  const readAscii = (entry: number | undefined): CaptureDate | null => {
    if (entry === undefined || u16(entry + 2) !== TYPE_ASCII) return null;
    const len = u32(entry + 4);
    const p = len <= 4 ? entry + 8 : start + u32(entry + 8);
    if (len < 19 || p + len > buf.length) return null;
    let s = '';
    for (let i = 0; i < len && buf[p + i] !== 0; i++) s += String.fromCharCode(buf[p + i]!);
    return parseExifDateString(s);
  };

  const ifd0 = readIfd(u32(start + 4));
  const exifPtr = ifd0.get(TAG_EXIF_IFD);
  if (exifPtr !== undefined && u16(exifPtr + 2) === TYPE_LONG) {
    const exif = readIfd(u32(exifPtr + 8));
    const d =
      readAscii(exif.get(TAG_DATETIME_ORIGINAL)) ?? readAscii(exif.get(TAG_DATETIME_DIGITIZED));
    if (d) return d;
  }
  // IFD0 の DateTime は「最終更新日時」なので最後の手段
  return readAscii(ifd0.get(TAG_DATETIME));
}

/** JPEG の先頭部分から撮影日時を読む。 */
export function readJpegDate(buf: Uint8Array): CaptureDate | null {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let p = 2;
  while (p + 4 <= buf.length) {
    if (buf[p] !== 0xff) return null;
    const marker = buf[p + 1]!;
    if (marker === 0xff) {
      p++; // 埋め草
      continue;
    }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      p += 2;
      continue;
    }
    if (marker === 0xda || marker === 0xd9) return null; // 画像データに入ったら終わり
    const len = (buf[p + 2]! << 8) | buf[p + 3]!;
    if (len < 2) return null;
    if (
      marker === 0xe1 &&
      buf[p + 4] === 0x45 && // E
      buf[p + 5] === 0x78 && // x
      buf[p + 6] === 0x69 && // i
      buf[p + 7] === 0x66 && // f
      buf[p + 8] === 0 &&
      buf[p + 9] === 0
    ) {
      const d = readTiffDate(buf, p + 10);
      if (d) return d;
    }
    p += 2 + len;
  }
  return null;
}

export function isJpeg(buf: Uint8Array): boolean {
  return buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
}

/** ISOBMFF（HEIC/HEIF/AVIF）かどうか。先頭のボックスが ftyp なら true。 */
export function isIsoBmff(buf: Uint8Array): boolean {
  return (
    buf.length >= 12 && buf[4] === 0x66 && buf[5] === 0x74 && buf[6] === 0x79 && buf[7] === 0x70
  );
}

interface Box {
  type: string;
  start: number; // ボックスの先頭
  body: number; // ヘッダーの直後
  end: number;
}

function* boxes(view: DataView, from: number, to: number): Generator<Box> {
  let p = from;
  while (p + 8 <= to) {
    let size = view.getUint32(p);
    const type = String.fromCharCode(
      view.getUint8(p + 4), view.getUint8(p + 5), view.getUint8(p + 6), view.getUint8(p + 7),
    );
    let body = p + 8;
    if (size === 1) {
      if (p + 16 > to) return;
      const big = view.getBigUint64(p + 8);
      if (big > BigInt(Number.MAX_SAFE_INTEGER)) return;
      size = Number(big);
      body = p + 16;
    } else if (size === 0) {
      size = to - p;
    }
    if (size < body - p) return;
    yield { type, start: p, body, end: Math.min(p + size, to) };
    p += size;
  }
}

/**
 * HEIC の先頭部分（meta ボックスを含む範囲）から、Exif アイテムがファイルのどこにあるかを返す。
 * 実データは別に読み出して readHeicExifPayload に渡す。
 */
export function findHeicExif(buf: Uint8Array): { offset: number; length: number } | null {
  if (!isIsoBmff(buf)) return null;
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const meta = [...boxes(view, 0, buf.length)].find((b) => b.type === 'meta');
  if (!meta) return null;

  let exifId: number | null = null;
  let iloc: Box | null = null;
  // meta は FullBox（version + flags の4バイト）
  for (const b of boxes(view, meta.body + 4, meta.end)) {
    if (b.type === 'iinf') {
      const v = view.getUint8(b.body);
      const first = b.body + 4 + (v === 0 ? 2 : 4);
      for (const infe of boxes(view, first, b.end)) {
        if (infe.type !== 'infe') continue;
        const iv = view.getUint8(infe.body);
        if (iv < 2) continue;
        let q = infe.body + 4;
        const id = iv === 2 ? view.getUint16(q) : view.getUint32(q);
        q += (iv === 2 ? 2 : 4) + 2; // item_ID, item_protection_index
        if (q + 4 > infe.end) continue;
        const itemType = String.fromCharCode(
          view.getUint8(q), view.getUint8(q + 1), view.getUint8(q + 2), view.getUint8(q + 3),
        );
        if (itemType === 'Exif') {
          exifId = id;
          break;
        }
      }
    } else if (b.type === 'iloc') {
      iloc = b;
    }
  }
  if (exifId === null || !iloc) return null;

  const v = view.getUint8(iloc.body);
  let q = iloc.body + 4;
  const sizes1 = view.getUint8(q);
  const sizes2 = view.getUint8(q + 1);
  q += 2;
  const offsetSize = sizes1 >> 4;
  const lengthSize = sizes1 & 0xf;
  const baseOffsetSize = sizes2 >> 4;
  const indexSize = v === 1 || v === 2 ? sizes2 & 0xf : 0;
  const readN = (n: number): number => {
    let x = 0;
    for (let i = 0; i < n; i++) x = x * 256 + view.getUint8(q + i);
    q += n;
    return x;
  };
  const itemCount = readN(v < 2 ? 2 : 4);
  for (let i = 0; i < itemCount && q < iloc.end; i++) {
    const id = readN(v < 2 ? 2 : 4);
    const method = v === 1 || v === 2 ? readN(2) & 0xf : 0;
    readN(2); // data_reference_index
    const base = readN(baseOffsetSize);
    const extentCount = readN(2);
    let first: { offset: number; length: number } | null = null;
    for (let e = 0; e < extentCount; e++) {
      readN(indexSize);
      const off = readN(offsetSize);
      const len = readN(lengthSize);
      if (e === 0) first = { offset: base + off, length: len };
    }
    // construction_method 0（ファイル内のオフセット）だけに対応する
    if (id === exifId) return method === 0 && first && first.length > 4 ? first : null;
  }
  return null;
}

/** HEIC の Exif アイテムの中身（先頭4バイトが TIFF ヘッダーまでのオフセット）から撮影日時を読む。 */
export function readHeicExifPayload(buf: Uint8Array): CaptureDate | null {
  if (buf.length < 8) return null;
  const skip = new DataView(buf.buffer, buf.byteOffset, buf.byteLength).getUint32(0);
  return readTiffDate(buf, 4 + skip);
}

/**
 * JPEG に撮影日時（DateTimeOriginal）だけの EXIF を入れる。アプリの中で撮った写真用。
 * 写真アプリに保存して、あとで選び直しても撮影日がわかるようにする。ほかの情報は入れない。
 */
export function withJpegDate(jpeg: Uint8Array, d: CaptureDate): Uint8Array {
  if (!isJpeg(jpeg)) return jpeg;
  const p2 = (n: number) => String(n).padStart(2, '0');
  const text =
    `${String(d.year).padStart(4, '0')}:${p2(d.month)}:${p2(d.day)} ` +
    `${p2(d.hour)}:${p2(d.minute)}:${p2(d.second)}\0`;
  // 配置：TIFF ヘッダー(0) → IFD0(8) → Exif IFD(26) → 日時の文字列(44)
  const TIFF = 10; // マーカー・長さ・"Exif\0\0" のあと
  const app1 = new Uint8Array(TIFF + 44 + text.length);
  const v = new DataView(app1.buffer);
  v.setUint16(0, 0xffe1);
  v.setUint16(2, app1.length - 2);
  app1.set([0x45, 0x78, 0x69, 0x66, 0, 0], 4);
  v.setUint16(TIFF, 0x4d4d); // ビッグエンディアン
  v.setUint16(TIFF + 2, 42);
  v.setUint32(TIFF + 4, 8);
  const ifd = (at: number, tag: number, type: number, count: number, value: number) => {
    const p = TIFF + at;
    v.setUint16(p, 1);
    v.setUint16(p + 2, tag);
    v.setUint16(p + 4, type);
    v.setUint32(p + 6, count);
    v.setUint32(p + 10, value); // 続く4バイト（次の IFD）は 0 のまま
  };
  ifd(8, TAG_EXIF_IFD, TYPE_LONG, 1, 26);
  ifd(26, TAG_DATETIME_ORIGINAL, TYPE_ASCII, text.length, 44);
  for (let i = 0; i < text.length; i++) app1[TIFF + 44 + i] = text.charCodeAt(i);

  const out = new Uint8Array(jpeg.length + app1.length);
  out.set(jpeg.subarray(0, 2));
  out.set(app1, 2);
  out.set(jpeg.subarray(2), 2 + app1.length);
  return out;
}
