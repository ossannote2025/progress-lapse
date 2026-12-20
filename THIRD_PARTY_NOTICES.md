# Third-Party Notices

progress-lapse が利用しているサードパーティのコンポーネントと、そのライセンスの一覧です。

## 配布物（ビルド後のアプリ）に含まれるもの

現時点（v0.1 ステップ1）では、ビルド後のアプリに同梱しているサードパーティのコードはありません。

> Vite がビルド時に挿入する小さなランタイム（modulepreload のポリフィル）は Vite（MIT）由来です。

今後追加する予定のもの（追加時に下の表へ記載）：

- `@mediapipe/tasks-vision`（npm）
- `public/mediapipe/` に置く MediaPipe の WASM ファイル
- `public/mediapipe/` に置くモデルファイル（`.task`）
- MP4 マルチプレクサ
- EXIF 読み込みライブラリ

| コンポーネント | バージョン | ライセンス | 入手元 |
|---|---|---|---|
| （なし） | | | |

## 開発時だけ使うもの（配布物には含まれない）

| パッケージ | バージョン | ライセンス |
|---|---|---|
| vite | 8.4.4 | MIT |
| typescript | 7.1.2 | Apache-2.0 |
| vitest | 5.1.2 | MIT |
| @types/node | 26.6.12 | MIT |

これらの推移的な依存関係のライセンスは `npx license-checker` などで確認できます。
