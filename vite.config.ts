import { readFileSync } from 'node:fs';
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
  "connect-src 'self'",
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

// GitHub Pages では https://<ユーザー名>.github.io/progress-lapse/ で配信されるため、
// base をリポジトリ名に合わせる。開発サーバーでは / のまま。
export default defineConfig(({ command }) => ({
  base: command === 'build' ? '/progress-lapse/' : '/',
  plugins: [csp()],
  define: {
    __APP_VERSION__: JSON.stringify(appVersion),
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
