import { daysBetween, formatDate } from '../pipeline/date';
import { releaseCanvas } from '../pipeline/load';
import { needsReview, type Photo, photoStatus } from '../pipeline/photos';
import { formatWeight, formatWeightChange } from '../pipeline/weight';
import { needsPoseDownload, preloadPoseAssets } from '../pipeline/pose';
import { isStandalone } from '../pwa';
import { state } from '../state';
import { openAdjust } from './adjust';
import { analyzePhotos } from './analyze';
import { freshInput } from './fileinput';
import { decodeForPlane, onLongPress, photoTransform, place, thumbPlane } from './frame';
import { importPhotos, type ImportResult } from './importer';
import { nextPaint, ProgressView } from './progress';
import { openCamera } from './camera';
import { openSettings } from './settings';

/** 日付。撮影日時が読めずファイルの日付で代用したものには印を付ける。 */
const dateText = (p: Photo) => formatDate(p.date) + (p.dateSource === 'file' ? '*' : '');

function importMessages(r: ImportResult): string[] {
  const msgs: string[] = [];
  if (r.skipped > 0) msgs.push(`${r.skipped}枚はすでに入っているので追加しませんでした`);
  if (r.unreadable > 0) msgs.push(`${r.unreadable}枚は写真として開けませんでした`);
  if (r.saveFailed > 0) msgs.push(`${r.saveFailed}枚は端末に保存できませんでした（空き容量を確認してください）`);
  return msgs;
}

/** 位置合わせについての一言（見出しの下に出す）。 */
function hint(shown: Photo[]): string {
  // 選んだ写真（右）を先に見る
  const bad = [...shown].reverse().find(needsReview);
  if (!bad) return '大きな写真を押すと、位置と日付を直したり、体重を入れたりできます';
  const s = photoStatus(bad);
  return s === 'review'
    ? `${formatDate(bad.date)} の写真は位置がずれているかもしれません。大きな写真を押すと直せます`
    : `${formatDate(bad.date)} の写真は体を見つけられませんでした。大きな写真を押すと位置を合わせられます`;
}

/** メイン画面：最初の写真と選択中の写真を並べて比べる。 */
export function mountHome(root: HTMLElement): void {
  let selectedId: number | null = null;
  let busy = false;
  /** 描き直しの世代。古い読み込みの結果を捨てるために使う */
  let generation = 0;
  let canvases: HTMLCanvasElement[] = [];

  root.innerHTML = `
    <div class="app">
      <header class="bar">
        <h1>progress-lapse</h1>
        <button class="icon-btn" type="button" data-settings aria-label="設定">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="12" cy="12" r="3.2" />
            <path d="M10.3 2.8h3.4l.5 2.6 1.9.8 2.2-1.5 2.4 2.4-1.5 2.2.8 1.9 2.6.5v3.4l-2.6.5-.8 1.9 1.5 2.2-2.4 2.4-2.2-1.5-1.9.8-.5 2.6h-3.4l-.5-2.6-1.9-.8-2.2 1.5-2.4-2.4 1.5-2.2-.8-1.9-2.6-.5v-3.4l2.6-.5.8-1.9-1.5-2.2 2.4-2.4 2.2 1.5 1.9-.8z" transform="translate(1.2 1.2) scale(.9)" />
          </svg>
        </button>
      </header>
      <main>
        <section class="empty" data-empty hidden>
          <h2>最初の写真を撮るか、追加してください</h2>
          <p>体の写真を追加すると、大きさと位置を自動でそろえて並べます。まとめて選ぶこともできます。</p>
          <p>写真は端末の外に送信されません。</p>
          <p data-install-note hidden>ホーム画面のアイコンから使う場合は、写真を入れる前に、Safariの共有ボタンから「ホーム画面に追加」を選んでください。写真の保存場所がSafariとは別なので、あとから追加すると、バックアップでの引っ越しが必要になります。</p>
          <p data-standalone-note hidden>Safariで追加した写真は、ホーム画面のアプリに自動では引き継がれません。Safariの設定画面でバックアップを作り、このアプリの設定画面の「バックアップから戻す」で選ぶと移せます。</p>
          <p class="sub" data-download-note hidden>初回だけ、解析用データ（最大約20MB）をダウンロードします。Wi-Fiでの利用をおすすめします。</p>
        </section>
        <div class="pair" data-pair></div>
        <section class="change" data-change>
          <h2><span data-days></span><span data-weight-change hidden></span></h2>
          <p class="sub" data-hint></p>
          <button class="link" type="button" data-review hidden></button>
        </section>
        <ol class="strip" data-strip aria-label="すべての写真"></ol>
        <p class="sub note" data-date-note hidden>* 撮影日が読めず、ファイルの日付で代用。大きな写真を押すと直せます</p>
        <p class="sub note" data-save-note hidden>この環境では写真を保存できません。次に開いたときは選び直しです。</p>
        <div class="note" data-msg role="status"></div>
      </main>
      <div class="dock">
        <div class="buttons">
          <button class="btn btn-sub" type="button" data-camera>撮る</button>
          <label class="btn btn-sub" data-add>写真を追加<input type="file" accept="image/*" multiple class="visually-hidden" /></label>
          <button class="btn btn-main" type="button" data-video>動画を作る</button>
        </div>
      </div>
    </div>
  `;
  const $ = <T extends Element>(sel: string) => root.querySelector<T>(sel)!;
  const pair = $<HTMLElement>('[data-pair]');
  const strip = $<HTMLOListElement>('[data-strip]');
  const msg = $<HTMLElement>('[data-msg]');
  const addLabel = $<HTMLLabelElement>('[data-add]');
  const videoBtn = $<HTMLButtonElement>('[data-video]');
  const cameraBtn = $<HTMLButtonElement>('[data-camera]');
  const reviewBtn = $<HTMLButtonElement>('[data-review]');
  const progress = new ProgressView();
  $('.dock').prepend(progress.el);

  const byId = (id: string | undefined) => state.photos.find((p) => String(p.id) === id);
  const selected = () =>
    state.photos.find((p) => p.id === selectedId) ?? state.photos[state.photos.length - 1];

  const caption = (p: Photo): string => {
    const i = state.photos.indexOf(p);
    if (i === 0) return '最初の写真';
    if (i === state.photos.length - 1) return '最新の写真';
    const d = daysBetween(state.photos[0]!.date, p.date);
    return d === 0 ? '同じ日' : `${d}日後`;
  };

  const showMessages = (lines: string[], retry?: () => void) => {
    msg.replaceChildren(
      ...lines.map((text) => {
        const el = document.createElement('p');
        el.textContent = text;
        return el;
      }),
    );
    if (retry) {
      const b = document.createElement('button');
      b.className = 'link';
      b.type = 'button';
      b.textContent = 'もう一度試す';
      b.addEventListener('click', retry);
      msg.append(b);
    }
  };

  // ---- 大きな写真 ----

  const figure = (p: Photo): HTMLElement => {
    const fig = document.createElement('figure');
    const box = document.createElement('button');
    box.type = 'button';
    box.className = 'photo';
    box.dataset.id = String(p.id);
    box.setAttribute('aria-label', `${dateText(p)} ${caption(p)}。位置・日付・体重を直す`);
    box.append(thumbPlane(p));
    const cap = document.createElement('figcaption');
    const date = document.createElement('span');
    date.className = 'date';
    date.textContent = dateText(p);
    const label = document.createElement('span');
    label.className = 'sub';
    label.textContent = caption(p);
    cap.append(date, label);
    if (p.weight !== undefined) {
      const weight = document.createElement('span');
      weight.textContent = formatWeight(p.weight);
      cap.append(weight);
    }
    fig.append(box, cap);
    return fig;
  };

  /** サムネイルで先に出し、細かい画像が用意できたら差し替える */
  const sharpen = async (p: Photo, fig: HTMLElement, gen: number) => {
    const plane = fig.querySelector<HTMLElement>('.plane')!;
    const canvas = await decodeForPlane(p, plane.clientWidth);
    if (!canvas) return;
    if (gen !== generation) {
      releaseCanvas(canvas);
      return;
    }
    canvases.push(canvas);
    place(canvas, photoTransform(p), canvas.width / canvas.height);
    plane.replaceChildren(canvas);
  };

  const renderPair = () => {
    const gen = ++generation;
    const old = canvases;
    canvases = [];
    const first = state.photos[0];
    const right = selected();
    const shown = first && right ? (first === right ? [first] : [first, right]) : [];
    const figs = shown.map(figure);
    const alone = state.photos.length === 1;
    pair.classList.toggle('is-single', alone);
    pair.classList.toggle('is-unpaired', shown.length === 1);
    pair.replaceChildren(...figs);
    if (shown.length === 1 && !alone) {
      // 最初の写真を選んだとき：同じ写真を2枚並べず、右は空けておく
      const blank = document.createElement('p');
      blank.className = 'photo pair-blank';
      blank.textContent = '下の一覧から選んでください';
      pair.append(blank);
    }
    old.forEach(releaseCanvas);

    if (first && right) {
      const days = daysBetween(first.date, right.date);
      $('[data-days]').textContent = alone
        ? '次の写真を追加すると比べられます'
        : first === right
          ? 'ほかの写真を選ぶと比べられます'
          : days === 0
            ? '同じ日の写真'
            : `${days}日間の変化`;
      const change = $<HTMLElement>('[data-weight-change]');
      change.hidden = first === right || first.weight === undefined || right.weight === undefined;
      if (!change.hidden) change.textContent = formatWeightChange(first.weight!, right.weight!);
      $('[data-hint]').textContent = busy ? '位置を合わせています' : hint(shown);
    }
    // 大きな写真を同時にデコードしないように、1枚ずつ
    void (async () => {
      for (const [i, p] of shown.entries()) if (gen === generation) await sharpen(p, figs[i]!, gen);
    })();
  };

  // ---- 一覧 ----

  const markSelected = () => {
    const id = String(selected()?.id);
    for (const b of strip.querySelectorAll<HTMLButtonElement>('button')) {
      b.setAttribute('aria-pressed', String(b.dataset.id === id));
    }
  };

  const scrollToSelected = () => {
    const el = strip.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (el) strip.scrollLeft = el.offsetLeft - (strip.clientWidth - el.offsetWidth) / 2;
  };

  const renderStrip = () => {
    strip.replaceChildren(
      ...state.photos.map((p) => {
        const li = document.createElement('li');
        const b = document.createElement('button');
        b.type = 'button';
        b.dataset.id = String(p.id);
        const pic = document.createElement('span');
        pic.className = 'thumb';
        pic.append(thumbPlane(p));
        if (needsReview(p)) {
          const mark = document.createElement('span');
          mark.className = 'mark';
          mark.textContent = '要確認';
          pic.append(mark);
        }
        const date = document.createElement('span');
        date.textContent = dateText(p);
        b.append(pic, date);
        li.append(b);
        return li;
      }),
    );
    markSelected();
  };

  const render = () => {
    const n = state.photos.length;
    $<HTMLElement>('[data-empty]').hidden = n > 0 || busy;
    pair.hidden = n === 0;
    $<HTMLElement>('[data-change]').hidden = n === 0;
    strip.hidden = n < 2;
    $<HTMLElement>('[data-date-note]').hidden = !state.photos.some((p) => p.dateSource === 'file');
    $<HTMLElement>('[data-save-note]').hidden = state.canSave || n === 0;
    renderPair();
    renderStrip();
    renderDock();
  };

  const renderDock = () => {
    const review = state.photos.filter(needsReview).length;
    reviewBtn.hidden = busy || review === 0;
    reviewBtn.textContent = `確認が必要な写真 ${review}枚を順に直す`;
    addLabel.classList.toggle('is-disabled', busy);
    addLabel.querySelector('input')!.disabled = busy;
    cameraBtn.disabled = busy;
    videoBtn.disabled = busy || state.photos.length < 2;
  };

  // ---- 追加と自動の位置合わせ ----

  const analyze = async (messages: string[] = []) => {
    busy = true;
    render();
    scrollToSelected();
    try {
      await analyzePhotos(progress);
      showMessages(messages);
    } catch (e) {
      console.error(e);
      showMessages(
        [...messages, '位置合わせに使うデータを読み込めませんでした。通信状態を確認してください。'],
        () => void analyze(messages),
      );
    } finally {
      busy = false;
      progress.hide();
      const left = strip.scrollLeft;
      render();
      strip.scrollLeft = left;
    }
  };

  const add = async (files: File[], weight?: number) => {
    const images = files.filter((f) => f.type.startsWith('image/') || f.type === '');
    if (images.length === 0 || busy) return;
    busy = true;
    // 写真を読み込んでいる間に、位置合わせで使うデータを裏で読んでおく
    preloadPoseAssets();
    showMessages([]);
    render();
    const report = (done: number, total: number) =>
      progress.set(done, total, `読み込み中 ${done}/${total}`);
    progress.restart();
    report(0, images.length);
    await nextPaint();
    const result = await importPhotos(images, report, weight);
    if (result.added > 0) selectedId = null; // 最新の写真に戻す
    await analyze(importMessages(result));
  };

  root.addEventListener('change', (e) => {
    const input = e.target;
    if (!(input instanceof HTMLInputElement) || input.type !== 'file') return;
    const files = Array.from(input.files ?? []);
    freshInput(input);
    void add(files);
  });

  // ---- 操作 ----

  const adjust = (p: Photo) => {
    const first = state.photos[0]!;
    // 最初の写真を直すときは、右に出ている写真（同じなら次の写真）と重ねる
    const right = selected()!;
    const ref = p !== first ? first : right !== first ? right : (state.photos[1] ?? null);
    openAdjust(p, ref, (saveFailed) => {
      // 日付を直して順番が変わっても、見ていた写真を右に出したままにする（最初の写真になったら直した写真）
      selectedId = state.photos[0] === right ? p.id : right.id;
      const left = strip.scrollLeft;
      render();
      strip.scrollLeft = left;
      showMessages(saveFailed ? ['直した内容を端末に保存できませんでした。次に開いたときは元に戻ります。'] : []);
    });
  };

  /** 「順に直す」で最後に開いた写真 */
  let reviewed: Photo | null = null;
  reviewBtn.addEventListener('click', () => {
    if (busy) return;
    // 前に開いた写真より後ろを先に探し、なければ先頭に戻る
    const from = reviewed ? state.photos.indexOf(reviewed) + 1 : 0;
    const p = [...state.photos.slice(from), ...state.photos.slice(0, from)].find(needsReview);
    if (!p) return;
    reviewed = p;
    // 最初の写真はいつも左に出ているので、右の写真は変えない
    if (p !== state.photos[0]) {
      selectedId = p.id;
      markSelected();
      scrollToSelected();
      renderPair();
    }
    adjust(p);
  });

  strip.addEventListener('click', (e) => {
    const p = byId((e.target as Element).closest<HTMLElement>('button')?.dataset.id);
    if (!p || p === selected()) return;
    selectedId = p.id;
    markSelected();
    renderPair();
  });
  // 長押しは大きな写真でも一覧でも使える。処理中は結果が変わるので受け付けない
  for (const area of [pair, strip]) {
    onLongPress(area, (target) => {
      const p = byId(target.closest<HTMLElement>('button')?.dataset.id);
      if (p && !busy) adjust(p);
    });
  }
  // 大きな写真は、押すだけでも開く（一覧で押すのは写真の選択）
  pair.addEventListener('click', (e) => {
    const p = byId((e.target as Element).closest<HTMLElement>('button')?.dataset.id);
    // 長押しで開いたあとに指を離したときのクリックで、二重に開かない
    if (p && !busy && !document.querySelector('dialog[open]')) adjust(p);
  });

  $('[data-settings]').addEventListener('click', () => {
    openSettings({
      isBusy: () => busy,
      setBusy: (b) => {
        busy = b;
        renderDock();
      },
      onCleared: () => {
        selectedId = null;
        showMessages([]);
        render();
      },
      onRestored: (messages) => {
        selectedId = null;
        // 解析が済んでいない写真があれば続けて解析する（なければすぐ終わる）
        void analyze(messages);
      },
      onWeights: () => {
        const left = strip.scrollLeft;
        render();
        strip.scrollLeft = left;
      },
    });
  });

  cameraBtn.addEventListener('click', () => {
    // お手本は最初の写真。選択中の写真にも切り替えられる
    const refs = [...new Set([state.photos[0], selected()])].filter((p) => p !== undefined);
    openCamera(refs, (file, weight) => void add([file], weight));
  });

  videoBtn.addEventListener('click', () => {
    // 書き出し（mediabunny を含む）は最初の表示に要らないので、開いたときに読み込む
    import('./export').then(
      ({ openExport }) => openExport(),
      (e) => {
        console.error(e);
        showMessages(['画面を読み込めませんでした。通信状態を確認して、ページを開き直してください。']);
      },
    );
  });

  $<HTMLElement>('[data-standalone-note]').hidden = !isStandalone();
  $<HTMLElement>('[data-install-note]').hidden = isStandalone();
  if (state.photos.length === 0) {
    needsPoseDownload()
      .then((needed) => ($<HTMLElement>('[data-download-note]').hidden = !needed))
      .catch(() => {});
  }
  // 前回途中で閉じた写真と、頭の位置を記録していなかった版の写真を解析する（なければすぐ終わる）
  void analyze();
}
