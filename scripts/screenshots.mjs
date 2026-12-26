/**
 * README の画面イメージ（docs/screenshots/*.png）を撮り直す。
 * 実行: npm run screenshots（先にビルドしてから、このスクリプトを実行する）
 *
 * - 写真は scripts/demo-figure.mjs が図形で描いた架空の人だけを使う。体重も架空
 * - 画面はビルドした本物のアプリで、位置合わせも動画の作成も実際に動かして撮る
 * - Playwright は依存に入れていない。使うときだけ入れる：
 *     npm install --no-save playwright && npx playwright install chromium
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { preview } from 'vite';
import { withJpegDate } from '../src/pipeline/exif.ts';
import { figureSvg } from './demo-figure.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const OUT = join(ROOT, 'docs/screenshots');

let chromium;
try {
  ({ chromium } = createRequire(import.meta.url)('playwright'));
} catch {
  console.error('Playwright が見つかりません。このファイルの先頭の説明を見て入れてください。');
  process.exit(1);
}

/** 架空の写真。カメラの近さ・傾き・位置を、わざと1枚ずつずらす */
const PHOTOS = [
  ['2025-12-07', 76.4, { scale: 0.86, deg: -3, x: 0.45, y: 0.35 }],
  ['2026-01-11', 75.8, { scale: 1.12, deg: 2.5, x: 0.56, y: 0.33 }],
  ['2026-02-08', 75.1, { scale: 0.92, deg: 3, x: 0.53, y: 0.36 }],
  ['2026-03-15', 74.3, { scale: 1.0, deg: -2, x: 0.44, y: 0.3 }],
  ['2026-04-12', 73.9, { scale: 0.86, deg: 1, x: 0.56, y: 0.36 }],
  ['2026-05-17', 73.0, { scale: 1.08, deg: -3, x: 0.49, y: 0.34 }],
  ['2026-06-14', 72.4, { scale: 0.95, deg: 2.5, x: 0.45, y: 0.35 }],
  ['2026-07-12', 71.7, { scale: 0.84, deg: -1.5, x: 0.56, y: 0.37 }],
  ['2026-08-16', 71.2, { scale: 1.06, deg: 2, x: 0.5, y: 0.35 }],
  ['2026-09-13', 70.5, { scale: 0.9, deg: -2.5, x: 0.54, y: 0.36 }],
  ['2026-10-11', 70.1, { scale: 1.0, deg: 1.5, x: 0.46, y: 0.33 }],
  ['2026-11-15', 69.6, { scale: 0.95, deg: -1, x: 0.52, y: 0.37 }],
].map(([date, weight, camera], i, all) => ({ date, weight, camera, t: i / (all.length - 1) }));

/** 位置合わせの前後を並べて見せる写真（PHOTOS の番号） */
const COMPARE = [0, 1, 7, 11];

const tmp = mkdtempSync(join(tmpdir(), 'progress-lapse-shots-'));
const cameraFile = join(tmp, 'camera.mjpeg');
const server = await preview({ root: ROOT, logLevel: 'warn', preview: { port: 4199, host: '127.0.0.1' } });
const url = server.resolvedUrls.local[0];
let browser;
let appBrowser;

try {
  // ---- 架空の写真を作る ----
  browser = await chromium.launch();
  const drawPage = await browser.newPage();
  const jpeg = async (svg, width, height) => {
    await drawPage.setViewportSize({ width, height });
    await drawPage.setContent(`<style>body{margin:0}svg{display:block}</style>${svg}`);
    return drawPage.screenshot({ type: 'jpeg', quality: 90 });
  };
  const files = [];
  for (const { date, t, camera } of PHOTOS) {
    const [year, month, day] = date.split('-').map(Number);
    const plain = new Uint8Array(await jpeg(figureSvg(t, camera), 1200, 1600));
    const dated = withJpegDate(plain, { year, month, day, hour: 10, minute: 0, second: 0 });
    files.push({ name: `${date}.jpg`, mimeType: 'image/jpeg', buffer: Buffer.from(dated) });
  }
  // 撮影画面に映す「今の体」。お手本から少しずらす
  writeFileSync(
    cameraFile,
    await jpeg(figureSvg(1, { scale: 1.1, deg: 0, x: 0.51, y: 0.37 }, 960, 1280), 960, 1280),
  );
  // 位置合わせの前：撮ったままの写真を並べる
  const dataUrl = (bytes) => `data:image/png;base64,${bytes.toString('base64')}`;
  const row = async (name, urls) => {
    await drawPage.setViewportSize({ width: 1200, height: 394 });
    await drawPage.setContent(
      '<style>body{margin:0;display:flex;gap:8px}img{width:294px;height:392px;flex:none}</style>' +
        urls.map((u) => `<img src="${u}">`).join(''),
    );
    await drawPage.locator('body').screenshot({ path: join(OUT, `${name}.png`) });
    console.log(`${name}.png`);
  };
  mkdirSync(OUT, { recursive: true });
  await row('align-before', COMPARE.map((i) => dataUrl(files[i].buffer).replace('image/png', 'image/jpeg')));

  // ---- アプリを開く ----
  const app = (appBrowser = await chromium.launch({
    // 日付の入力欄を日本の表記にする
    env: { ...process.env, LANG: 'ja_JP.UTF-8', LANGUAGE: 'ja' },
    args: [
      '--lang=ja',
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      `--use-file-for-fake-video-capture=${cameraFile}`,
    ],
  }));
  const context = await app.newContext({
    viewport: { width: 390, height: 763 }, // iPhone の Safari で実際に見える大きさに近い
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    locale: 'ja-JP',
    timezoneId: 'Asia/Tokyo',
    permissions: ['camera'],
  });
  const page = await context.newPage();
  page.on('pageerror', (e) => console.error('画面のエラー:', e));
  const shot = async (name) => {
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(500);
    await page.screenshot({ path: join(OUT, `${name}.png`) });
    console.log(`${name}.png`);
  };
  page.setDefaultTimeout(15_000);
  const screen = page.locator('dialog.screen[open]');

  await page.goto(url);

  // ---- 写真を追加（位置合わせが終わるまで待つ） ----
  await page.locator('[data-add] input').setInputFiles(files);
  await page.locator('[data-video]:enabled').waitFor({ timeout: 300_000 });

  // ---- 体重を CSV で入れる ----
  await page.locator('[data-settings]').click();
  await screen.locator('[data-csv] input').setInputFiles({
    name: 'weight.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(['日付,体重', ...PHOTOS.map((p) => `${p.date},${p.weight}`)].join('\n')),
  });
  await page.locator('dialog.confirm .btn-main').click();
  await screen.locator('[data-csv-msg]:not(:empty)').waitFor();
  console.log(await screen.locator('[data-csv-msg]').textContent());
  await page.keyboard.press('Escape');

  // ---- 位置合わせの後：同じ写真を、アプリの画面に出た位置のまま並べる ----
  const strip = page.locator('[data-strip]');
  const right = page.locator('[data-pair] button.photo').last();
  const aligned = [];
  for (const i of COMPARE) {
    await strip.locator('button').nth(i).click();
    await right.locator('canvas').waitFor();
    aligned.push(dataUrl(await right.screenshot()));
  }
  await row('align-after', aligned);

  // ---- メイン画面 ----
  // 直前に押したボタンの枠（iPhone では出ない）を消す
  await page.evaluate(() => document.activeElement?.blur());
  await strip.evaluate((el) => (el.scrollLeft = el.scrollWidth));
  console.log(await page.locator('[data-hint]').textContent());
  await shot('home');

  // ---- 位置を直す（長押しで開く） ----
  await right.click({ delay: 700 });
  await screen.waitFor();
  await shot('adjust');
  await screen.locator('[data-cancel]').click();

  // ---- 撮る ----
  await page.locator('[data-camera]').click();
  await screen.locator('[data-live-pose] polyline').first().waitFor({ state: 'attached', timeout: 60_000 });
  await page.waitForTimeout(4000);
  console.log(await screen.locator('[data-status]').textContent());
  await shot('camera');
  await page.keyboard.press('Escape');

  // ---- 動画を作る ----
  await page.locator('[data-video]').click();
  await screen.locator('[data-export]:enabled').waitFor();
  await screen.locator('[name=showWeight]').check();
  // iPhone では出ない、撮影用のブラウザだけの注意書きと再生ボタンを隠す
  await screen.locator('[data-method]').evaluate((el) => el.remove());
  await shot('export');
  const makeVideo = async (name) => {
    await screen.locator('[data-export]').click();
    await screen.locator('[data-save]:visible').waitFor({ timeout: 60_000 });
    await screen.locator('video').evaluate(async (v) => {
      v.controls = false;
      v.pause();
      const seeked = new Promise((r) => v.addEventListener('seeked', r, { once: true }));
      v.currentTime = 2.75; // 写真が切り替わる途中でないところ
      await seeked;
    });
    await shot(name);
  };
  await makeVideo('video');
  await screen.locator('[name=background][value=solid]').check();
  await makeVideo('video-solid');
} finally {
  await browser?.close();
  await appBrowser?.close();
  await new Promise((r) => server.httpServer.close(r));
  rmSync(tmp, { recursive: true, force: true });
}
