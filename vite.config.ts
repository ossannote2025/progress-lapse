import { readFileSync, statSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as {
  version: string;
};

// iPhoneで「いま見ているのがどのコミットの版か」を確かめられるように、
// GitHub Actions のビルドではコミットの短いハッシュを付ける。
const sha = process.env.GITHUB_SHA?.slice(0, 7);
const appVersion = sha ? `${pkg.version}+${sha}` : `${pkg.version}-dev`;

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
 * MediaPipe の WASM とモデルの大きさ（バイト）。読み込みの進み具合を出すために使う。
 * GitHub Pages は圧縮して配信するので、Content-Length からは展開後の大きさがわからない。
 */
const mediapipeSize = (rel: string) => statSync(new URL(rel, import.meta.url)).size;
const MEDIAPIPE_SIZES = {
  'vision_wasm_internal.wasm': mediapipeSize(
    './node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.wasm',
  ),
  'vision_wasm_nosimd_internal.wasm': mediapipeSize(
    './node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_nosimd_internal.wasm',
  ),
  'pose_landmarker_full.task': mediapipeSize('./public/mediapipe/pose_landmarker_full.task'),
};

// GitHub Pages では https://<ユーザー名>.github.io/progress-lapse/ で配信されるため、
// base をリポジトリ名に合わせる。開発サーバーでは / のまま。
export default defineConfig(({ command }) => ({
  base: command === 'build' ? '/progress-lapse/' : '/',
  plugins: [csp()],
  define: {
    __APP_VERSION__: JSON.stringify(appVersion),
    __MEDIAPIPE_SIZES__: JSON.stringify(MEDIAPIPE_SIZES),
  },
  build: {
    target: 'es2022',
    rolldownOptions: {
      // 依存ライブラリのライセンス表記（/*! ... */）を配布物に残す。
      // mediabunny（MPL-2.0）はファイルごとにライセンスの告知が必要なため
      output: { comments: { legal: true } },
    },
  },
}));
