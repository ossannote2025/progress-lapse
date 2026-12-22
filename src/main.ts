import './style.css';
import { mountAlign } from './ui/align';
import { mountSelect } from './ui/select';
import { restoreSaved } from './state';

const app = document.querySelector<HTMLDivElement>('#app');
if (!app) throw new Error('#app が見つかりません');

app.innerHTML = `
  <div class="app">
    <header class="bar">
      <h1>progress-lapse</h1>
      <span class="mono">v${__APP_VERSION__}</span>
    </header>
    <ol class="steps">
      <li data-step="select"><span class="mono">01</span>選ぶ</li>
      <li data-step="align"><span class="mono">02</span>合わせる</li>
      <li data-step="export"><span class="mono">03</span>書き出す</li>
    </ol>
    <main class="stage" data-stage></main>
    <footer class="foot">
      <span class="mono">写真は端末の外に送信されません</span>
      <span class="mono">更新 ${__BUILD_INFO__}</span>
    </footer>
  </div>
`;

const stage = app.querySelector<HTMLElement>('[data-stage]')!;
type Step = 'select' | 'align' | 'export';
let unmount: (() => void) | void;
let navigation = 0;

function go(step: Step): void {
  const nav = ++navigation;
  unmount?.();
  unmount = undefined;
  for (const li of app!.querySelectorAll<HTMLElement>('[data-step]')) {
    if (li.dataset.step === step) li.setAttribute('aria-current', 'step');
    else li.removeAttribute('aria-current');
  }
  stage.replaceChildren();
  window.scrollTo(0, 0);
  if (step === 'select') {
    unmount = mountSelect(stage, { onNext: () => go('align') });
  } else if (step === 'align') {
    unmount = mountAlign(stage, { onBack: () => go('select'), onNext: () => go('export') });
  } else {
    // 書き出し（mediabunny を含む）は最初の表示に要らないので、開いたときに読み込む
    void import('./ui/export').then(({ mountExport }) => {
      if (nav === navigation) unmount = mountExport(stage, { onBack: () => go('align') });
    });
  }
}

// 前回までに保存した写真を読み戻してから「選ぶ」を開く
restoreSaved()
  .catch((e) => console.error(e))
  .finally(() => go('select'));
