import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as {
  version: string;
};

// iPhoneで「いま見ているのがどのコミットの版か」を確かめられるように、
// GitHub Actions のビルドではコミットの短いハッシュを付ける。
const sha = process.env.GITHUB_SHA?.slice(0, 7);
const appVersion = sha ? `${pkg.version}+${sha}` : `${pkg.version}-dev`;

// GitHub Pages では https://<ユーザー名>.github.io/progress-lapse/ で配信されるため、
// base をリポジトリ名に合わせる。開発サーバーでは / のまま。
export default defineConfig(({ command }) => ({
  base: command === 'build' ? '/progress-lapse/' : '/',
  define: {
    __APP_VERSION__: JSON.stringify(appVersion),
  },
  build: {
    target: 'es2022',
  },
}));
