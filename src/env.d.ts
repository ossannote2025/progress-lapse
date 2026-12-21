/// <reference types="vite/client" />

/** 画面に出すバージョン（末尾はデプロイのたびに増える）。vite.config.ts の define で埋め込む。 */
declare const __APP_VERSION__: string;

/** ビルドした日時（日本時間）とコミットの短いハッシュ。vite.config.ts で埋め込む。 */
declare const __BUILD_INFO__: string;

/** MediaPipe の WASM・モデルのファイル名 → バイト数と中身のハッシュ。vite.config.ts で埋め込む。 */
declare const __MEDIAPIPE_FILES__: Record<string, { size: number; hash: string }>;
