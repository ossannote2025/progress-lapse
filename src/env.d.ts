/// <reference types="vite/client" />

/** package.json の version。vite.config.ts の define で埋め込む。 */
declare const __APP_VERSION__: string;

/** MediaPipe の WASM・モデルのファイル名 → バイト数。vite.config.ts で埋め込む。 */
declare const __MEDIAPIPE_SIZES__: Record<string, number>;
