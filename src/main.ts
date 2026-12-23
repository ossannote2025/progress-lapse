import '@fontsource/ibm-plex-sans-jp/400.css';
import '@fontsource/ibm-plex-sans-jp/600.css';
import './style.css';
import { registerServiceWorker } from './pwa';
import { restoreSaved } from './state';
import { mountHome } from './ui/home';

const app = document.querySelector<HTMLDivElement>('#app');
if (!app) throw new Error('#app が見つかりません');

// 前回までに保存した写真を読み戻してから画面を開く
restoreSaved()
  .catch((e) => console.error(e))
  .finally(() => {
    mountHome(app);
    registerServiceWorker();
  });
