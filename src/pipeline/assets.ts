/**
 * 解析用データ（MediaPipe の WASM とモデル）のダウンロードと、端末内への保存。
 *
 * - 自分のサーバー（GitHub Pages）から受け取るだけで、写真や解析結果は送らない
 * - Cache API で端末に保存し、2回目からはダウンロードしない。ブラウザ任せの HTTP キャッシュは
 *   GitHub Pages では10分で期限が切れ、大きなファイルは残らないこともあるため
 * - 保存できない環境（プライベートブラウズなど）では、毎回ダウンロードして動く
 * 実機確認済み（iPhone、2026-12-23）：開き直しても、保存したデータが使われる（機内モードで解析できる）
 * （しばらくアプリを使わないと、Safari が保存したデータを消すことがある）。
 */
const CACHE_NAME = 'progress-lapse-mediapipe';

const fileName = (path: string) => path.split('/').pop() ?? '';

/** ファイルの大きさ（バイト、展開後）。 */
export function assetSize(url: string): number {
  return __MEDIAPIPE_FILES__[fileName(url)]?.size ?? 0;
}

/** 保存用のキー。中身が変わるとハッシュが変わるので、古いデータを使い続けない。 */
function cacheKey(url: string): string {
  return `${url}?v=${__MEDIAPIPE_FILES__[fileName(url)]?.hash ?? ''}`;
}

async function openCache(): Promise<Cache | null> {
  try {
    return await caches.open(CACHE_NAME);
  } catch {
    return null;
  }
}

/** すべて端末に保存済みか。 */
export async function assetsSaved(urls: string[]): Promise<boolean> {
  try {
    const cache = await openCache();
    if (!cache) return false;
    const hits = await Promise.all(urls.map((u) => cache.match(cacheKey(u))));
    return hits.every(Boolean);
  } catch {
    return false;
  }
}

/** 本体を少しずつ読み、読んだバイト数を知らせる。 */
async function download(url: string, onBytes: (n: number) => void): Promise<Uint8Array> {
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`${url} を読み込めませんでした（${res.status}）`);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    n += value.byteLength;
    onBytes(n);
  }
  const out = new Uint8Array(n);
  let p = 0;
  for (const c of chunks) {
    out.set(c, p);
    p += c.byteLength;
  }
  return out;
}

/** 端末に保存済みならそれを、なければダウンロードして保存する。 */
export async function loadAsset(url: string, onBytes: (n: number) => void): Promise<Uint8Array> {
  const key = cacheKey(url);
  const size = assetSize(url);
  const cache = await openCache();
  try {
    const hit = await cache?.match(key);
    if (hit) {
      const data = new Uint8Array(await hit.arrayBuffer());
      if (data.byteLength === size) {
        onBytes(size);
        return data;
      }
    }
  } catch {
    // 読めなければダウンロードし直す
  }
  const data = await download(url, onBytes);
  if (cache && data.byteLength === size) {
    try {
      // 同じファイルの古い版を消してから保存する
      await cache.delete(url, { ignoreSearch: true });
      await cache.put(key, new Response(data as BodyInit));
    } catch {
      // 空き容量が足りないなど。保存できなくても、今回の解析はできる
    }
  }
  return data;
}
