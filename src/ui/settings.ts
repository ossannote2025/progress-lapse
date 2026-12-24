import { formatMB } from '../pipeline/eta';
import { isStandalone } from '../pwa';
import { clearPhotos, state } from '../state';
import { freshInput } from './fileinput';
import { confirmScreen, openScreen } from './screen';
import { importWeights } from './weightimport';

/** 設定画面。 */
export function openSettings(opts: {
  isBusy: () => boolean;
  onCleared: () => void;
  onWeights: () => void;
}): void {
  const dialog = openScreen(
    '設定',
    `
    <div class="screen-body">
      <section class="block">
        <h2>写真の扱い</h2>
        <p>写真は端末の外に送信されません。位置合わせも動画の作成も、すべてこの端末の中で行います。入れた体重も、この端末の中だけに保存します。</p>
        <p class="sub">Safariは、しばらく開かないと保存した写真を消すことがあります。元の写真は写真アプリに残しておいてください。このアプリで撮った写真は、撮った直後の画面から写真アプリにも保存できます。</p>
      </section>
      <section class="block">
        <h2>保存した写真</h2>
        <dl class="facts">
          <div><dt>枚数</dt><dd data-count></dd></div>
          <div><dt>容量</dt><dd data-size></dd></div>
        </dl>
        <p class="sub" data-nosave hidden>この環境では写真を保存できません。次に開いたときは選び直しです。</p>
        <button class="btn btn-sub btn-wide" type="button" data-clear>すべて削除</button>
        <p class="sub" data-msg role="status"></p>
      </section>
      <section class="block">
        <h2>体重をまとめて入れる</h2>
        <p>体重計のアプリなどから書き出したCSVを選ぶと、写真と同じ日の体重を入れます。先に写真を追加しておいてください。</p>
        <p class="sub">日付と体重の列があるCSVを読めます。すでに入っている体重は変えません。CSVはこの端末の中で読むだけで、保存も送信もしません。</p>
        <label class="btn btn-sub btn-wide" data-csv>CSVを選ぶ<input type="file" accept=".csv,text/csv,text/comma-separated-values" class="visually-hidden" /></label>
        <p class="sub" data-csv-msg role="status"></p>
      </section>
      <section class="block" data-install>
        <h2>ホーム画面に追加</h2>
        <p>Safariの共有ボタンから「ホーム画面に追加」を選ぶと、アイコンからすぐ開けます。一度写真を追加したあとは、電波の届かない場所でも使えます。</p>
        <p class="sub">Safariとは写真の保存場所が別です。ここで追加した写真や、直した位置・日付、入れた体重は引き継がれないので、ホーム画面のアプリで追加し直してください。</p>
      </section>
      <section class="block">
        <h2>アプリ</h2>
        <dl class="facts">
          <div><dt>バージョン</dt><dd>${__APP_VERSION__}</dd></div>
          <div><dt>更新日時</dt><dd>${__BUILD_INFO__}</dd></div>
        </dl>
      </section>
    </div>
  `,
  );
  const $ = <T extends Element>(sel: string) => dialog.querySelector<T>(sel)!;
  const clearBtn = $<HTMLButtonElement>('[data-clear]');
  const msg = $<HTMLElement>('[data-msg]');

  const csvLabel = $<HTMLElement>('[data-csv]');
  const csvMsg = $<HTMLElement>('[data-csv-msg]');

  $<HTMLElement>('[data-install]').hidden = isStandalone();

  const render = () => {
    const saved = state.photos.filter((p) => p.storeKey);
    $('[data-count]').textContent = `${saved.length}枚`;
    $('[data-size]').textContent = formatMB(saved.reduce((n, p) => n + (p.storedBytes ?? 0), 0));
    $<HTMLElement>('[data-nosave]').hidden = state.canSave;
    clearBtn.disabled = state.photos.length === 0;
    csvLabel.classList.toggle('is-disabled', state.photos.length === 0);
    csvLabel.querySelector('input')!.disabled = state.photos.length === 0;
  };

  // 要実機確認：iPhone の「ファイル」から CSV を選べること（accept の指定で灰色にならないか）
  csvLabel.addEventListener('change', async (e) => {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    freshInput(input);
    if (!file) return;
    if (opts.isBusy()) {
      csvMsg.textContent = '写真の処理が終わってから選んでください';
      return;
    }
    csvMsg.textContent = '';
    const { message, changed } = await importWeights(file);
    csvMsg.textContent = message;
    if (changed) opts.onWeights();
  });

  clearBtn.addEventListener('click', async () => {
    if (opts.isBusy()) {
      msg.textContent = '写真の処理が終わってから削除してください';
      return;
    }
    const ok = await confirmScreen({
      title: `${state.photos.length}枚をすべて削除しますか？`,
      text: 'このアプリに保存した写真と、直した位置・日付、入れた体重を消します。元に戻せません。端末の写真アプリの写真は消えません。',
      ok: '削除する',
    });
    if (!ok) return;
    const cleared = await clearPhotos();
    msg.textContent = cleared ? '削除しました' : '削除できませんでした。もう一度お試しください';
    render();
    if (cleared) opts.onCleared();
  });

  render();
}
