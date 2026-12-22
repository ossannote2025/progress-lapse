# Third-Party Notices

progress-lapse が利用しているサードパーティのコンポーネントと、そのライセンスの一覧です。

## 配布物（ビルド後のアプリ）に含まれるもの

| コンポーネント | バージョン | ライセンス | 配布物の中の場所 | 入手元 |
|---|---|---|---|---|
| MediaPipe Tasks Vision（JavaScript） | 0.10.35 | Apache-2.0 | `assets/index-*.js` に同梱 | npm `@mediapipe/tasks-vision` |
| MediaPipe Tasks Vision（WASM） | 0.10.35 | Apache-2.0（同梱コンポーネントは下記） | `mediapipe/wasm/vision_wasm_internal.*`, `mediapipe/wasm/vision_wasm_nosimd_internal.*` | 同上の `wasm/` からビルド時にコピー（`scripts/copy-mediapipe.mjs`） |
| Pose Landmarker（Full）モデル | float16 / 1 | Apache-2.0 | `mediapipe/pose_landmarker_full.task` | `https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task` |
| Mediabunny | 1.66.8 | MPL-2.0 | `assets/export-*.js` に同梱（書き出し画面を開いたときに読み込む） | npm `mediabunny`（ソース：https://github.com/Vanilagy/mediabunny ） |
| IBM Plex Sans JP（フォント、400・600） | 5.3.2 | OFL-1.1 | `assets/ibm-plex-sans-jp-*.woff2` | npm `@fontsource/ibm-plex-sans-jp` |

- Apache License 2.0 の全文は [`public/mediapipe/LICENSE`](public/mediapipe/LICENSE) に置き、配布物（`mediapipe/LICENSE`）にも含めています。このファイルは MediaPipe リポジトリの LICENSE と同じ内容です（0.10.35 の npm パッケージには LICENSE が入っていないため、同じプロジェクトの `@mediapipe/tasks-vision@1.4.0` 同梱の LICENSE を使用）。
- モデルのライセンスは、モデルカード「BlazePose GHUM 3D」の “LICENSED UNDER: Apache License, Version 2.0” によります。
  - SHA-256: `5134a3aad27a58b93da0088d431f366da362b44e3ccfbe3462b3827a839011b1`
- EXIF の撮影日時の読み込みは、外部ライブラリを使わず `src/pipeline/exif.ts` で自前実装しています。

### Mediabunny（MP4 マルチプレクサ）について

- 採用前の確認（2026-12-21）
  - メンテナンス：最新版 1.66.8 は 2026-12-15 公開。11〜12月だけで6回リリースがあり、活発に保守されている
  - ライセンス：MPL-2.0（CLAUDE.md で許可されているライセンス）。依存は型定義 `@types/dom-webcodecs`・`@types/dom-mediacapture-transform`（どちらも MIT、型だけなので配布物には入らない）
  - 同じ作者の `mp4-muxer`（MIT）は npm 上で “superseded by Mediabunny” として非推奨になっているため不採用。`mp4box`（BSD-3-Clause）は主に分離（demux）用で、多重化の API が書き出し用途に向かないため不採用
  - 通信：バンドルに含まれる `fetch` は URL から動画を読み込む機能（`UrlSource`）だけで、このアプリでは使っていない。送信処理やテレメトリはない
- MPL-2.0 はファイル単位のコピーレフトです。このアプリは Mediabunny のソースを改変せずに使っています。配布物には各ファイルのライセンス告知（`/*! ... */`）を残し（`vite.config.ts` の `comments.legal`）、ライセンス全文を `licenses/mediabunny-MPL-2.0.txt`（[`public/licenses/mediabunny-MPL-2.0.txt`](public/licenses/mediabunny-MPL-2.0.txt)）に置いています。ソースコードは上記の npm パッケージと GitHub リポジトリで入手できます。

### IBM Plex Sans JP について

- 画面と動画の日付に使うフォント（オーナー指定）。著作権表示は “Copyright 2018 IBM Corp.”。ライセンス全文は `licenses/IBM-Plex-Sans-JP-OFL-1.1.txt`（[`public/licenses/IBM-Plex-Sans-JP-OFL-1.1.txt`](public/licenses/IBM-Plex-Sans-JP-OFL-1.1.txt)）に置き、配布物にも含めています
- SIL Open Font License 1.1 は、フォント単体での販売を禁じるほかは、アプリへの同梱・再配布を認めるライセンスです。アプリ本体のコードには影響しません
- npm パッケージの woff2 を変換・サブセット化せずにそのまま配信しています（改変版には名前の制限がかかる場合があるため）。ビルドでは CSS から旧形式（woff）への参照だけを外しています
- フォントは文字の範囲ごとに分割されていて、画面に出る文字の分だけをアプリ自身のサーバーから読み込みます

### MediaPipe を 0.10.35 に固定している理由

`@mediapipe/tasks-vision` は **1.0.0 以降、利用状況のメトリクス（端末の種類、タスクの種類、処理時間など）を Google のサーバー（`odml.pa.googleapis.com`）に送る処理** が組み込まれており、止めるオプションがありません（1.5.0 同梱の NOTICE 冒頭「MediaPipe Tasks Privacy Notice」とバンドルのコードで確認）。写真そのものは送られませんが、このアプリの「外部へ通信しない」方針に合わないため、送信処理を含まない最後のバージョン 0.10.35（2026-04-27 公開）を使っています。

あわせて、本番ビルドの HTML に Content-Security-Policy（`connect-src 'self'`）を入れ、アプリ自身のオリジン以外への通信をブラウザ側でも止めています（`vite.config.ts`）。

### WASM に含まれるサードパーティのコンポーネント

0.10.35 の npm パッケージには NOTICE ファイルが含まれていません。参考として、同じプロジェクトの 1.5.0 に同梱されている NOTICE（Abseil、Protocol Buffers、TensorFlow Lite、Eigen など、約500項目）のライセンスを確認した結果は次のとおりです。

- 含まれるライセンス：Apache-2.0、BSD、MIT、ISC、zlib、Unicode、Boost Software License、MPL-2.0（Eigen）、パブリックドメイン相当
- GPL / LGPL / AGPL のコンポーネントは見つかりませんでした（“General Public License” の文字列は MPL-2.0 本文の定義の中だけ）

0.10.35 の WASM の構成が 1.5.0 と完全に同じかは確認できていません。

## 開発時だけ使うもの（配布物には含まれない）

| パッケージ | バージョン | ライセンス |
|---|---|---|
| vite | 8.4.4 | MIT |
| typescript | 7.1.2 | Apache-2.0 |
| vitest | 5.1.2 | MIT |
| @types/node | 26.6.12 | MIT |

これらの推移的な依存関係のライセンスは `npx license-checker` などで確認できます。
