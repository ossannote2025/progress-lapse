/** テスト用に EXIF 入りの JPEG / HEIC のバイト列を組み立てる（実在の写真は使わない）。 */

export interface TiffOptions {
  littleEndian?: boolean;
  original?: string;
  digitized?: string;
  ifd0DateTime?: string;
}

function ascii(s: string): number[] {
  return [...s].map((c) => c.charCodeAt(0)).concat(0);
}

/** TIFF ヘッダー＋IFD0（DateTime, ExifIFD ポインタ）＋Exif IFD を作る。 */
export function buildTiff(o: TiffOptions): Uint8Array {
  const le = o.littleEndian ?? true;
  const out: number[] = [];
  const u16 = (v: number) => (le ? [v & 0xff, v >> 8] : [v >> 8, v & 0xff]);
  const u32 = (v: number) =>
    le
      ? [v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, v >>> 24]
      : [v >>> 24, (v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff];

  const ifd0Entries: [number, number, number, number[] | number][] = [];
  if (o.ifd0DateTime) ifd0Entries.push([0x0132, 2, 0, ascii(o.ifd0DateTime)]);
  const exifEntries: [number, number, number, number[] | number][] = [];
  if (o.original) exifEntries.push([0x9003, 2, 0, ascii(o.original)]);
  if (o.digitized) exifEntries.push([0x9004, 2, 0, ascii(o.digitized)]);
  const hasExif = exifEntries.length > 0;
  if (hasExif) ifd0Entries.push([0x8769, 4, 1, 0]); // 値はあとで埋める

  const ifd0Size = 2 + ifd0Entries.length * 12 + 4;
  const exifSize = hasExif ? 2 + exifEntries.length * 12 + 4 : 0;
  const ifd0Off = 8;
  const exifOff = ifd0Off + ifd0Size;
  let dataOff = exifOff + exifSize;
  const data: number[] = [];

  const writeIfd = (entries: typeof ifd0Entries) => {
    out.push(...u16(entries.length));
    for (const [tag, type, , val] of entries) {
      out.push(...u16(tag), ...u16(type));
      if (Array.isArray(val)) {
        out.push(...u32(val.length), ...u32(dataOff + data.length));
        data.push(...val);
      } else {
        out.push(...u32(1), ...u32(tag === 0x8769 ? exifOff : val));
      }
    }
    out.push(...u32(0));
  };

  out.push(...(le ? [0x49, 0x49] : [0x4d, 0x4d]), ...u16(42), ...u32(ifd0Off));
  writeIfd(ifd0Entries);
  if (hasExif) writeIfd(exifEntries);
  out.push(...data);
  return new Uint8Array(out);
}

/** SOI ＋ APP0(JFIF) ＋ APP1(Exif) ＋ EOI。 */
export function buildJpeg(tiff: Uint8Array | null): Uint8Array {
  const parts: number[] = [0xff, 0xd8];
  // APP0
  const jfif = [0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0];
  parts.push(0xff, 0xe0, 0, jfif.length + 2, ...jfif);
  if (tiff) {
    const len = 2 + 6 + tiff.length;
    parts.push(0xff, 0xe1, len >> 8, len & 0xff, 0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff);
  }
  parts.push(0xff, 0xd9);
  return new Uint8Array(parts);
}

const be32 = (v: number) => [v >>> 24, (v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff];
const be16 = (v: number) => [v >> 8, v & 0xff];
const fourcc = (s: string) => [...s].map((c) => c.charCodeAt(0));
const box = (type: string, body: number[]) => [...be32(8 + body.length), ...fourcc(type), ...body];
const fullBox = (type: string, version: number, body: number[]) =>
  box(type, [version, 0, 0, 0, ...body]);

/** ftyp ＋ meta(hdlr, iinf, iloc) ＋ mdat。Exif アイテムは mdat の中に置く。 */
export function buildHeic(tiff: Uint8Array, opts: { ilocVersion?: 0 | 1 } = {}): Uint8Array {
  const ilocVersion = opts.ilocVersion ?? 0;
  const ftyp = box('ftyp', [...fourcc('heic'), 0, 0, 0, 0, ...fourcc('mif1'), ...fourcc('heic')]);
  const hdlr = fullBox('hdlr', 0, [0, 0, 0, 0, ...fourcc('pict'), ...new Array(12).fill(0), 0]);
  const infe = (id: number, type: string) =>
    fullBox('infe', 2, [...be16(id), 0, 0, ...fourcc(type), 0]);
  const iinf = fullBox('iinf', 0, [...be16(2), ...infe(1, 'hvc1'), ...infe(2, 'Exif')]);

  const payload = [...be32(6), ...fourcc('Exif'), 0, 0, ...tiff];
  const makeIloc = (exifOffset: number) => {
    const item = (id: number, off: number, len: number) => [
      ...be16(id),
      ...(ilocVersion === 1 ? be16(0) : []), // construction_method 0
      ...be16(0), // data_reference_index
      ...be16(1), // extent_count
      ...be32(off),
      ...be32(len),
    ];
    return fullBox('iloc', ilocVersion, [
      0x44, // offset_size 4, length_size 4
      0x00, // base_offset_size 0, index_size 0
      ...be16(2),
      ...item(1, 0, 0),
      ...item(2, exifOffset, payload.length),
    ]);
  };
  // オフセットを決めるため、いったん仮の値で長さを測る
  const metaLen = fullBox('meta', 0, [...hdlr, ...iinf, ...makeIloc(0)]).length;
  const exifOffset = ftyp.length + metaLen + 8;
  const meta = fullBox('meta', 0, [...hdlr, ...iinf, ...makeIloc(exifOffset)]);
  const mdat = box('mdat', payload);
  return new Uint8Array([...ftyp, ...meta, ...mdat]);
}
