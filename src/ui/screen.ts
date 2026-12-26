/** メイン画面の上に開く全画面と、確認画面。どちらも <dialog> を使う（Esc・フォーカスはブラウザ任せ）。 */

/**
 * 全画面を開く。閉じたら要素ごと片付けて onClose を呼ぶ。
 * ×・Esc・[data-cancel-screen] で閉じる前に canClose を呼び、false なら閉じない
 * （dialog.close() を直接呼んだときは確かめない）。
 */
export function openScreen(
  title: string,
  body: string,
  onClose?: () => void,
  canClose?: () => boolean | Promise<boolean>,
): HTMLDialogElement {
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
  let asking = false;
  const requestClose = async () => {
    if (asking) return;
    asking = true;
    try {
      if (!canClose || (await canClose())) dialog.close();
    } finally {
      asking = false;
    }
  };
  for (const b of dialog.querySelectorAll('[data-close], [data-cancel-screen]')) {
    b.addEventListener('click', () => void requestClose());
  }
  dialog.addEventListener('cancel', (e) => {
    // ファイル選択のキャンセルも同じ名前のイベントで上がってくる
    if (e.target !== dialog) return;
    e.preventDefault();
    void requestClose();
  });
  dialog.addEventListener('close', () => {
    onClose?.();
    dialog.remove();
  });
  document.body.append(dialog);
  dialog.showModal();
  return dialog;
}

/** 確認画面。実行するなら true。 */
export function confirmScreen(opts: {
  title: string;
  text: string;
  ok: string;
  cancel?: string;
}): Promise<boolean> {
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
    if (opts.cancel) dialog.querySelector('.btn-sub')!.textContent = opts.cancel;
    dialog.addEventListener('close', () => {
      resolve(dialog.returnValue === 'ok');
      dialog.remove();
    });
    document.body.append(dialog);
    dialog.showModal();
  });
}
