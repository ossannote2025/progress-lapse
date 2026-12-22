/** メイン画面の上に開く全画面と、確認画面。どちらも <dialog> を使う（Esc・フォーカスはブラウザ任せ）。 */

/** 全画面を開く。閉じたら要素ごと片付けて onClose を呼ぶ。 */
export function openScreen(title: string, body: string, onClose?: () => void): HTMLDialogElement {
  const dialog = document.createElement('dialog');
  dialog.className = 'screen';
  dialog.setAttribute('aria-label', title);
  dialog.innerHTML = `
    <div class="screen-inner">
      <header class="bar">
        <h1>${title}</h1>
        <button class="icon-btn" type="button" data-close aria-label="閉じる">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5 19 19M19 5 5 19" /></svg>
        </button>
      </header>
      ${body}
    </div>
  `;
  dialog.querySelector('[data-close]')!.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    onClose?.();
    dialog.remove();
  });
  document.body.append(dialog);
  dialog.showModal();
  return dialog;
}

/** 確認画面。実行するなら true。 */
export function confirmScreen(opts: { title: string; text: string; ok: string }): Promise<boolean> {
  return new Promise((resolve) => {
    const dialog = document.createElement('dialog');
    dialog.className = 'confirm';
    dialog.innerHTML = `
      <form method="dialog">
        <h2></h2>
        <p></p>
        <div class="buttons">
          <button class="btn btn-sub" value="cancel" autofocus>キャンセル</button>
          <button class="btn btn-main" value="ok"></button>
        </div>
      </form>
    `;
    dialog.querySelector('h2')!.textContent = opts.title;
    dialog.querySelector('p')!.textContent = opts.text;
    dialog.querySelector('.btn-main')!.textContent = opts.ok;
    dialog.addEventListener('close', () => {
      resolve(dialog.returnValue === 'ok');
      dialog.remove();
    });
    document.body.append(dialog);
    dialog.showModal();
  });
}
