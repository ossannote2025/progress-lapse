/** 公開中のバージョンの確認と、新しい版への更新。通信先はこのアプリの公開元だけで、何も送らない。 */

const TIMEOUT_MS = 10_000;

/** a が b より新しいか。「0.1.52」の形を左のけたから数として比べる（「0.0.1-dev」の -dev は無視）。 */
export function isNewer(a: string, b: string): boolean {
  const parse = (v: string) => v.split('.').map((n) => Number.parseInt(n, 10) || 0);
  const [x, y] = [parse(a), parse(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d !== 0) return d > 0;
  }
  return false;
}

/** version.json の中身からバージョンを取り出す。形が違えば例外。 */
export function parseVersion(data: unknown): string {
  const version = (data as { version?: unknown } | null)?.version;
  if (typeof version !== 'string' || !/^\d+(\.\d+)+(-dev)?$/.test(version)) {
    throw new Error('バージョンの情報を読めません');
  }
  return version;
}

/** 公開中のバージョンを取りに行く。電波がないなど、確かめられないときは例外。 */
export async function fetchLatestVersion(): Promise<string> {
  // no-store：HTTP キャッシュに残った古い答えを使わない。sw.js もこのファイルは保存しない
  const res = await fetch(`${import.meta.env.BASE_URL}version.json`, {
    cache: 'no-store',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return parseVersion(await res.json());
}

/**
 * 新しい版で開き直す。
 * GitHub Pages の HTML は10分間キャッシュされるので、先にキャッシュを新しい HTML で置き換えておく。
 * 要実機確認（iPhone の Safari とホーム画面のアプリ）：開き直したあと、新しいバージョンになる。
 */
export async function reloadToLatest(): Promise<void> {
  const res = await fetch(import.meta.env.BASE_URL, {
    cache: 'reload',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  await res.text();
  location.reload();
}
