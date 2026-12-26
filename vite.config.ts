import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as {
  version: string;
};

// iPhoneで「アプリが新しくなったか」を見分けられるように、GitHub Actions のビルドでは
// バージョンの末尾を実行番号にする（デプロイのたびに自動で増える）。
// 上2けた（メジャー・マイナー）は package.json の version で決める。
const runNumber = process.env.GITHUB_RUN_NUMBER;
const appVersion = runNumber
  ? `${pkg.version.split('.').slice(0, 2).join('.')}.${runNumber}`
  : `${pkg.version}-dev`;

// 画面の一番下に出す更新日時（日本時間）とコミットの短いハッシュ。例：2026.12.20 09:05 a1b2c3d
const jst = new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString();
const buildInfo = [
  jst.slice(0, 10).replaceAll('-', '.'),
  jst.slice(11, 16),
  process.env.GITHUB_SHA?.slice(0, 7),
]
  .filter(Boolean)
  .join(' ');

/**
 * 本番ビルドにだけ Content-Security-Policy を入れる。
 * connect-src 'self' により、アプリ自身のオリジン以外への fetch / XHR / WebSocket /
 * sendBeacon をブラウザが止める。依存ライブラリが将来どこかへ送信しようとしても届かない
 * （CLAUDE.md「プライバシー」1・3 の二重の備え）。
 * 'wasm-unsafe-eval' は MediaPipe の WASM を動かすために必要。
 * 開発サーバーは Vite が inline スクリプトを使うので入れない。
 */
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self'",
  "img-src 'self' blob: data:",
  "media-src 'self' blob:",
  // blob: は端末の中のデータ（読み込んだ WASM を MediaPipe に渡すため）。外へは出ない
  "connect-src 'self' blob:",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
].join('; ');

function csp(): Plugin {
  return {
    name: 'progress-lapse-csp',
    apply: 'build',
    transformIndexHtml: (html) =>
      html.replace(
        '<meta charset="UTF-8" />',
        `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`,
      ),
  };
}

/**
 * フォントの CSS から woff（旧形式）への参照を外し、woff2 だけを配信する。
 * フォントファイルそのものは npm パッケージのまま変えない（OFL-1.1 の Reserved Font Name のため）。
 */
function woff2Only(): Plugin {
  return {
    name: 'progress-lapse-woff2-only',
    enforce: 'pre',
    transform(code, id) {
      if (!/@fontsource\/.*\.css/.test(id)) return;
      return { code: code.replace(/,\s*url\([^)]*\.woff\)\s*format\((['"])woff\1\)/g, ''), map: null };
    },
  };
}

/**
 * src/sw.js に、端末に保存するファイルの一覧を埋めて sw.js として出力する。
 * フォントは数が多いので一覧に入れず、使った分だけを sw.js が保存する。
 * 一覧はファイル名のハッシュを含むので、アプリが変われば sw.js も変わり、ブラウザが更新に気づく。
 */
function serviceWorker(): Plugin {
  return {
    name: 'progress-lapse-sw',
    apply: 'build',
    generateBundle(_, bundle) {
      const files = [
        './',
        'manifest.webmanifest',
        'icons/icon-192.png',
        'mediapipe/wasm/vision_wasm_internal.js',
        ...Object.keys(bundle)
          .filter((f) => /\.(js|css)$/.test(f))
          .sort(),
      ];
      const source = readFileSync(new URL('./src/sw.js', import.meta.url), 'utf8');
      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: source.replace('self.__PRECACHE__', JSON.stringify(files)),
      });
    },
  };
}

/** 公開中のバージョンを version.json として出力する。設定画面の「最新か確認する」が読む（src/version.ts）。 */
function versionFile(): Plugin {
  return {
    name: 'progress-lapse-version',
    apply: 'build',
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'version.json',
        source: JSON.stringify({ version: appVersion }),
      });
    },
  };
}

/**
 * MediaPipe の WASM とモデルの大きさ（バイト）と中身のハッシュ。
 * 大きさは読み込みの進み具合を出すため、ハッシュは端末に保存したデータが古くないかを見分けるために使う。
 * GitHub Pages は圧縮して配信するので、Content-Length からは展開後の大きさがわからない。
 */
const mediapipeFile = (rel: string) => {
  const data = readFileSync(new URL(rel, import.meta.url));
  return { size: data.byteLength, hash: createHash('sha256').update(data).digest('hex').slice(0, 12) };
};
const MEDIAPIPE_FILES = {
  'vision_wasm_internal.wasm': mediapipeFile(
    './node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.wasm',
  ),
  'vision_wasm_nosimd_internal.wasm': mediapipeFile(
    './node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_nosimd_internal.wasm',
  ),
  'pose_landmarker_full.task': mediapipeFile('./public/mediapipe/pose_landmarker_full.task'),
};

// GitHub Pages では https://<ユーザー名>.github.io/progress-lapse/ で配信されるため、
// base をリポジトリ名に合わせる（ビルドしたものを見る preview も同じ）。開発サーバーでは / のまま。
export default defineConfig(({ command, isPreview }) => ({
  base: command === 'build' || isPreview ? '/progress-lapse/' : '/',
  plugins: [csp(), woff2Only(), serviceWorker(), versionFile()],
  define: {
    __APP_VERSION__: JSON.stringify(appVersion),
    __BUILD_INFO__: JSON.stringify(buildInfo),
    __MEDIAPIPE_FILES__: JSON.stringify(MEDIAPIPE_FILES),
  },
  build: {
    target: 'es2022',
    // 小さなフォントを data: にすると CSP（default-src 'self'）で止まるので、ファイルのまま配信する
    assetsInlineLimit: (file) => (file.endsWith('.woff2') ? false : undefined),
    rolldownOptions: {
      // 依存ライブラリのライセンス表記（/*! ... */）を配布物に残す。
      // mediabunny（MPL-2.0）はファイルごとにライセンスの告知が必要なため
      output: { comments: { legal: true } },
    },
  },
}));
