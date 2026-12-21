import { estimateRemaining, formatRemaining } from '../pipeline/eta';

/**
 * 進み具合の表示（細いバー＋文字）。
 * - set(done, total)：割合で進むバーと「残り約○秒」
 * - busy(label)：割合がわからない待ち時間（バーが左右に動く）
 * 画面をスクロールしても見えるように、画面の上に貼りつけて使う（.progress-sticky）。
 */
export class ProgressView {
  readonly el: HTMLElement;
  private bar: HTMLElement;
  private fill: HTMLElement;
  private label: HTMLElement;
  private right: HTMLElement;
  private startedAt = 0;
  private baseDone = 0;

  constructor(extraClass = '') {
    this.el = document.createElement('div');
    this.el.className = `progress ${extraClass}`.trim();
    this.el.hidden = true;
    this.el.innerHTML = `
      <div class="pbar" role="progressbar" aria-valuemin="0" aria-valuemax="100"><div class="pbar-fill"></div></div>
      <div class="pline mono"><span data-l></span><span data-r></span></div>
    `;
    this.bar = this.el.querySelector('.pbar')!;
    this.fill = this.el.querySelector('.pbar-fill')!;
    this.label = this.el.querySelector('[data-l]')!;
    this.right = this.el.querySelector('[data-r]')!;
  }

  /**
   * 残り時間の見積もりの起点を今にする。baseDone には今の時点で終わっている件数を渡す
   * （最初の1件は準備の時間を含んで遅いので、2件目から測る使い方ができる）。
   */
  restart(baseDone = 0): void {
    this.startedAt = performance.now();
    this.baseDone = baseDone;
  }

  busy(label: string, right = ''): void {
    this.el.hidden = false;
    this.bar.classList.add('is-busy');
    this.bar.removeAttribute('aria-valuenow');
    this.fill.style.width = '';
    this.label.textContent = label;
    this.right.textContent = right;
  }

  /** right を省略すると「残り約○秒」を出す */
  set(done: number, total: number, label: string, right?: string): void {
    this.el.hidden = false;
    this.bar.classList.remove('is-busy');
    const ratio = total > 0 ? Math.min(1, Math.max(0, done / total)) : 0;
    const pct = Math.floor(ratio * 100);
    this.fill.style.width = `${ratio * 100}%`;
    this.bar.setAttribute('aria-valuenow', String(pct));
    this.label.textContent = `${label}  ${pct}%`;
    this.right.textContent =
      right ??
      formatRemaining(
        estimateRemaining(
          performance.now() - this.startedAt,
          done - this.baseDone,
          total - this.baseDone,
        ),
      );
  }

  hide(): void {
    this.el.hidden = true;
  }
}

/** 画面の描き直しを待つ（重い処理の合間に進み具合を表示させるため）。 */
export function nextPaint(): Promise<void> {
  return new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
}
