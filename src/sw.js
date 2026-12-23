/**
 * Service Worker。電波が弱い・届かない場所でもアプリを開けるように、アプリ本体を端末に保存する。
 * ビルドのときに vite.config.ts が PRECACHE を埋めて sw.js として出力する（開発サーバーでは使わない）。
 *
 * - 扱うのは、このアプリ自身のファイルを受け取る GET だけ。写真は通らず、どこにも送らない
 * - 画面（HTML）は通信を優先し、公開した新しい版がすぐ出るようにする。
 *   つながらない・遅いときだけ保存した版を使う
 * - MediaPipe の WASM とモデルは pipeline/assets.ts が別に保存しているので、ここでは触らない
 */
const PRECACHE = self.__PRECACHE__;
const CACHE_NAME = 'progress-lapse-app';
/** 保存した版があるとき、通信をこれ以上待たない（ms） */
const NETWORK_WAIT_MS = 4000;

const SCOPE = self.registration.scope;
const ASSETS = `${SCOPE}assets/`;
const MATCH = { ignoreVary: true };

self.addEventListener('install', (event) => {
  // HTTP キャッシュに残った古い HTML を保存しないよう、必ずサーバーから取る
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((c) => c.addAll(PRECACHE.map((p) => new Request(new URL(p, SCOPE), { cache: 'reload' })))),
  );
  // skipWaiting はしない。開いている画面が使っている版のファイルを、途中で消さないため
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      const keep = new Set(PRECACHE.map((p) => new URL(p, SCOPE).href));
      for (const req of await cache.keys()) {
        // フォントは版が変わっても同じものを使うことが多いので残す
        if (!keep.has(req.url) && !req.url.endsWith('.woff2')) await cache.delete(req);
      }
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = req.url.split(/[?#]/)[0];
  if (req.method !== 'GET' || !url.startsWith(SCOPE) || /\.(wasm|task)$/.test(url)) return;
  if (url.startsWith(ASSETS)) event.respondWith(cacheFirst(req));
  else if (req.mode === 'navigate') {
    // ライセンスなど、アプリの画面でないページはそのまま開く
    if (url === SCOPE || url === `${SCOPE}index.html`) event.respondWith(networkFirst(req, SCOPE));
  } else if (PRECACHE.some((p) => p !== './' && url === SCOPE + p)) {
    event.respondWith(networkFirst(req, url));
  }
});

/** 名前に中身のハッシュが入っているファイル。同じ名前なら中身も同じなので、保存した方を使う。 */
async function cacheFirst(req) {
  const cache = await caches.open(CACHE_NAME);
  const hit = await cache.match(req.url, MATCH);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) {
    try {
      await cache.put(req.url, res.clone());
    } catch {
      // 空き容量が足りないなど。保存できなくても表示はできる
    }
  }
  return res;
}

/** 通信を優先し、つながらない・遅いときは保存した版を使う。 */
async function networkFirst(req, key) {
  const saved = await (await caches.open(CACHE_NAME)).match(key, MATCH);
  if (!saved) return fetch(req);
  let timer;
  const wait = new Promise((resolve) => {
    timer = setTimeout(() => resolve(saved), NETWORK_WAIT_MS);
  });
  const net = fetch(req).then(
    (res) => (res.status >= 500 ? saved : res),
    () => saved,
  );
  const res = await Promise.race([net, wait]);
  clearTimeout(timer);
  return res;
}
