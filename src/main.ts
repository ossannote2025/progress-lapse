import './style.css';
import { mountAlign } from './ui/align';
import { mountSelect } from './ui/select';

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
    </footer>
  </div>
`;

const stage = app.querySelector<HTMLElement>('[data-stage]')!;
type Step = 'select' | 'align';
let unmount: (() => void) | void;

function go(step: Step): void {
  unmount?.();
  for (const li of app!.querySelectorAll<HTMLElement>('[data-step]')) {
    if (li.dataset.step === step) li.setAttribute('aria-current', 'step');
    else li.removeAttribute('aria-current');
  }
  stage.replaceChildren();
  window.scrollTo(0, 0);
  unmount =
    step === 'select'
      ? mountSelect(stage, { onNext: () => go('align') })
      : mountAlign(stage, { onBack: () => go('select') });
}

go('select');
