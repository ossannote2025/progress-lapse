import './style.css';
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
      <li aria-current="step"><span class="mono">01</span>選ぶ</li>
      <li><span class="mono">02</span>合わせる</li>
      <li><span class="mono">03</span>書き出す</li>
    </ol>
    <main class="stage" data-stage></main>
    <footer class="foot">
      <span class="mono">写真は端末の外に送信されません</span>
    </footer>
  </div>
`;

mountSelect(app.querySelector<HTMLElement>('[data-stage]')!);
