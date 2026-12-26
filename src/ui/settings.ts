import { formatMB } from '../pipeline/eta';
import { isStandalone } from '../pwa';
import { clearPhotos, state } from '../state';
import { fetchLatestVersion, isNewer, reloadToLatest } from '../version';
import { mountBackup } from './backup';
import { freshInput } from './fileinput';
import { confirmScreen, openScreen } from './screen';
import { importWeights } from './weightimport';

/** 設定画面。 */
export function openSettings(opts: {
  isBusy: () => boolean;
  /** この画面で写真を読み書きしている間、ほかの処理が始まらないようにする */
  setBusy: (busy: boolean) => void;
  onCleared: () => void;
  onWeights: () => void;
  /** バックアップから戻したとき。messages はメイン画面に出す文 */
  onRestored: (messages: string[]) => void;
}): void {
  const closed = new AbortController();
  const dialog = openScreen(
    '設定',
    `
    <div class="screen-body">
      <section class="block">
        <h2>写真の扱い</h2>
        <p>写真は端末の外に送信されません。位置合わせも動画の作成も、すべてこの端末の中で行います。入れた体重も、この端末の中だけに保存します。</p>
        <p class="sub">Safariは、しばらく開かないと保存した写真を消すことがあります。元の写真は写真アプリに残し、ときどき下の「バックアップを作る」で、直した位置・日付・体重も残しておいてください。このアプリで撮った写真は、撮った直後の画面から写真アプリにも保存できます。</p>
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
      <section class="block" data-backup></section>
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
        <p class="sub">Safariとは写真の保存場所が別です。ここで追加した写真は、ホーム画面のアプリに自動では引き継がれません。引っ越すには、ここで「バックアップを作る」を押して「ファイル」に保存し、ホーム画面のアプリの設定で「バックアップから戻す」を押してそのファイルを選んでください。直した位置・日付、入れた体重も移ります。</p>
      </section>
      <section class="block">
        <h2>アプリ</h2>
        <dl class="facts">
          <div><dt>バージョン</dt><dd>${__APP_VERSION__}</dd></div>
          <div><dt>更新日時</dt><dd>${__BUILD_INFO__}</dd></div>
        </dl>
        <button class="btn btn-sub btn-wide" type="button" data-version-check>最新か確認する</button>
        <button class="btn btn-main btn-wide" type="button" data-version-update hidden>新しいバージョンに更新する</button>
        <p class="sub" data-version-msg role="status"></p>
      </section>
    </div>
  `,
    () => closed.abort(),
  );
  const $ = <T extends Element>(sel: string) => dialog.querySelector<T>(sel)!;
  const clearBtn = $<HTMLButtonElement>('[data-clear]');
  const msg = $<HTMLElement>('[data-msg]');

  const csvLabel = $<HTMLElement>('[data-csv]');
  const csvMsg = $<HTMLElement>('[data-csv-msg]');

  $<HTMLElement>('[data-install]').hidden = isStandalone();

  const backup = mountBackup($('[data-backup]'), {
    isBusy: opts.isBusy,
    setBusy: opts.setBusy,
    closed: closed.signal,
    onRestored: (messages) => {
      render();
      opts.onRestored(messages);
    },
  });

  const render = () => {
    const saved = state.photos.filter((p) => p.storeKey);
    $('[data-count]').textContent = `${saved.length}枚`;
    $('[data-size]').textContent = formatMB(saved.reduce((n, p) => n + (p.storedBytes ?? 0), 0));
    $<HTMLElement>('[data-nosave]').hidden = state.canSave;
    clearBtn.disabled = state.photos.length === 0;
    csvLabel.classList.toggle('is-disabled', state.photos.length === 0);
    csvLabel.querySelector('input')!.disabled = state.photos.length === 0;
    backup.refresh();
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
    opts.setBusy(true);
    const { message, changed } = await importWeights(file).finally(() => opts.setBusy(false));
    csvMsg.textContent = message;
    if (changed) {
      backup.discard();
      opts.onWeights();
    }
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
    opts.setBusy(true);
    const cleared = await clearPhotos().finally(() => opts.setBusy(false));
    if (cleared) backup.discard();
    msg.textContent = cleared ? '削除しました' : '削除できませんでした。もう一度お試しください';
    render();
    if (cleared) opts.onCleared();
  });

  const checkBtn = $<HTMLButtonElement>('[data-version-check]');
  const updateBtn = $<HTMLButtonElement>('[data-version-update]');
  const versionMsg = $<HTMLElement>('[data-version-msg]');

  checkBtn.addEventListener('click', async () => {
    checkBtn.disabled = true;
    versionMsg.textContent = '確認しています…';
    try {
      const latest = await fetchLatestVersion();
      const found = isNewer(latest, __APP_VERSION__);
      versionMsg.textContent = found
        ? `新しいバージョン ${latest} があります。`
        : '最新のバージョンです。';
      checkBtn.hidden = found;
      updateBtn.hidden = !found;
    } catch (e) {
      console.warn('バージョンを確認できません', e);
      versionMsg.textContent = '確認できませんでした。電波の届く場所でもう一度お試しください。';
    } finally {
      checkBtn.disabled = false;
    }
  });

  updateBtn.addEventListener('click', async () => {
    if (opts.isBusy()) {
      versionMsg.textContent = '写真の処理が終わってから更新してください';
      return;
    }
    // 端末に保存できていない写真は、開き直すと消える
    const unsaved = state.photos.filter((p) => !p.storeKey).length;
    if (unsaved > 0) {
      const ok = await confirmScreen({
        title: '更新しますか？',
        text: `保存できていない写真が${unsaved}枚あります。更新すると画面を開き直すので、その写真は選び直しになります。`,
        ok: '更新する',
      });
      if (!ok) return;
    }
    updateBtn.disabled = true;
    versionMsg.textContent = '更新しています…';
    opts.setBusy(true);
    try {
      await reloadToLatest();
    } catch (e) {
      console.warn('更新できません', e);
      opts.setBusy(false);
      updateBtn.disabled = false;
      versionMsg.textContent = '更新できませんでした。電波の届く場所でもう一度お試しください。';
    }
  });

  render();
}
