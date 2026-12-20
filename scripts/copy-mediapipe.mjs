// MediaPipe の WASM を node_modules から public/mediapipe/wasm/ にコピーする。
// 外部CDNを使わず自前で配信するため（CLAUDE.md「プライバシー」2）。
// WASM は数十MBあるので git には入れず、dev / build の前に毎回コピーする。
import { copyFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'node_modules/@mediapipe/tasks-vision/wasm');
const dest = join(root, 'public/mediapipe/wasm');

// FilesetResolver.forVisionTasks() が SIMD の有無で読み分ける2組だけをコピーする
const files = [
  'vision_wasm_internal.js',
  'vision_wasm_internal.wasm',
  'vision_wasm_nosimd_internal.js',
  'vision_wasm_nosimd_internal.wasm',
];

mkdirSync(dest, { recursive: true });
for (const f of files) copyFileSync(join(src, f), join(dest, f));
console.log(`copied ${files.length} MediaPipe wasm files to public/mediapipe/wasm`);
