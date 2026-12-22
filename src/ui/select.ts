import { STORE_LONG_SIDE } from '../config';
import { formatDate } from '../pipeline/date';
import { formatMB } from '../pipeline/eta';
import { decodeScaled, prepareImage, releaseCanvas, resolveDate } from '../pipeline/load';
import { type Photo, photoKey, sortPhotos } from '../pipeline/photos';
import { needsPoseDownload, preloadPoseAssets } from '../pipeline/pose';
import * as db from '../storage/db';
import { clearPhotos, newPhotoId, removePhotos, state } from '../state';
import { nextPaint, ProgressView } from './progress';
import { frame, frameDate, frameNumber } from './sheet';

/** 拡大表示で写真をデコードする長辺 */
const DETAIL_LONG_SIDE = 1080;

/** 同時に処理する写真の数。大きな写真を一度にたくさんデコードするとiPhoneでタブが落ちるので少なめ。 */
const CONCURRENCY = 2;

/**
 * file input を新しい要素に取り替える。
 * input.value = '' で空にして使い回すと、iPhone Safari で「クリアしてからもう一度選ぶ」と
 * 写真が入らないことがあったため、選ぶたびに新しい input にする（同じ写真を選び直しても change が起きる）。
 * 要実機確認：iPhone Safari で 選ぶ → クリア → 選ぶ（同じ写真・違う写真の両方）で一覧に出ること。
 */
function freshInput(old: HTMLInputElement): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = old.accept;
  input.multiple = old.multiple;
  input.className = old.className;
  old.replaceWith(input);
}

/** 「選ぶ」画面。写真を選んで撮影日時順に並べ、コマ一覧を表示する。戻り値は後片付けの関数。 */
export function mountSelect(root: HTMLElement, opts: { onNext: () => void }): () => void {
  let loading: { done: number; total: number } | null = null;
  /** 選択モード（iPhoneの写真アプリのように、チェックを付けてまとめて外す）。null なら通常の表示 */
  let selected: Set<number> | null = null;

  root.innerHTML = `
    <div class="toolbar">
      <span class="mono summary" data-summary></span>
      <div class="actions">
        <button class="btn btn-sm" type="button" data-clear hidden>クリア</button>
        <label class="btn btn-sm" data-add hidden>追加<input type="file" accept="image/*" multiple class="visually-hidden" /></label>
        <button class="btn btn-sm" type="button" data-select hidden>選択</button>
        <button class="btn btn-sm" type="button" data-select-all hidden>すべて</button>
        <button class="btn btn-sm" type="button" data-cancel hidden>キャンセル</button>
      </div>
    </div>
    <div class="empty" data-empty>
      <p>写真はまだありません</p>
      <label class="btn">選ぶ<input type="file" accept="image/*" multiple class="visually-hidden" /></label>
    </div>
    <p class="data-note" data-download-note hidden>
      写真を選ぶと、解析用データ（最大約20MB）をダウンロードします。Wi-Fiでの利用をおすすめします。端末に保存するので、通常は初回だけです。写真は送信しません。
    </p>
    <p class="mono note" data-note hidden>＊ 撮影日時が読めず、ファイルの日付で代用</p>
    <p class="mono note" data-store-note hidden></p>
    <p class="mono note note-lines" data-add-note hidden></p>
    <ol class="sheet" data-sheet></ol>
    <div class="next" data-next-row>
      <button class="btn" type="button" data-next>合わせる</button>
    </div>
    <div class="selbar" data-selbar hidden>
      <span class="mono" data-selcount></span>
      <button class="btn btn-remove" type="button" data-remove disabled>外す</button>
    </div>
    <dialog class="detail" data-detail>
      <div class="detail-pic" data-detail-pic></div>
      <div class="detail-body">
        <div class="mono detail-head" data-detail-head></div>
        <form method="dialog"><button class="btn btn-sm">閉じる</button></form>
      </div>
    </dialog>
  `;

  const $ = <T extends Element>(sel: string) => root.querySelector<T>(sel)!;
  const summary = $<HTMLElement>('[data-summary]');
  const empty = $<HTMLElement>('[data-empty]');
  const sheet = $<HTMLOListElement>('[data-sheet]');
  const note = $<HTMLElement>('[data-note]');
  const storeNote = $<HTMLElement>('[data-store-note]');
  const addNote = $<HTMLElement>('[data-add-note]');
  const clearBtn = $<HTMLButtonElement>('[data-clear]');
  const addLabel = $<HTMLLabelElement>('[data-add]');
  const nextRow = $<HTMLElement>('[data-next-row]');
  const selectBtn = $<HTMLButtonElement>('[data-select]');
  const selectAllBtn = $<HTMLButtonElement>('[data-select-all]');
  const cancelBtn = $<HTMLButtonElement>('[data-cancel]');
  const selbar = $<HTMLElement>('[data-selbar]');
  const selcount = $<HTMLElement>('[data-selcount]');
  const removeBtn = $<HTMLButtonElement>('[data-remove]');
  const toolbar = $<HTMLElement>('.toolbar');
  const progress = new ProgressView('progress-sticky');
  toolbar.after(progress.el);

  const render = () => {
    const photos = state.photos;
    const has = photos.length > 0;
    const busy = loading !== null;
    toolbar.hidden = !has;
    empty.hidden = has || busy;
    const selecting = selected !== null;
    clearBtn.hidden = !has || busy || selecting;
    addLabel.hidden = !has || busy || selecting;
    selectBtn.hidden = !has || busy || selecting;
    selectAllBtn.hidden = !selecting;
    cancelBtn.hidden = !selecting;
    nextRow.hidden = !has || busy || selecting;
    selbar.hidden = !selecting;
    sheet.classList.toggle('is-selecting', selecting);
    note.hidden = !photos.some((p) => p.dateSource === 'file');
    renderStoreNote();

    if (loading) {
      summary.textContent = '';
    } else if (selecting) {
      summary.textContent = '外す写真を選択';
    } else if (has) {
      const first = formatDate(photos[0]!.date);
      const last = formatDate(photos[photos.length - 1]!.date);
      summary.textContent = `${photos.length}枚  ${first} – ${last}`;
    } else {
      summary.textContent = '';
    }

    const frag = document.createDocumentFragment();
    photos.forEach((p, i) => {
      const li = frame(p, i);
      const check = document.createElement('span');
      check.className = 'frame-check';
      check.setAttribute('aria-hidden', 'true');
      li.querySelector('.frame-pic')!.append(check);
      frag.append(li);
    });
    sheet.replaceChildren(frag);
    renderSelection();
  };

  /** 端末に保存している枚数と量 */
  const renderStoreNote = () => {
    const has = state.photos.length > 0;
    storeNote.hidden = !has || loading !== null;
    if (!state.canSave) {
      storeNote.textContent = 'この環境では写真を保存できません。次に開いたときは選び直しです';
      return;
    }
    const saved = state.photos.filter((p) => p.storeKey);
    const bytes = saved.reduce((n, p) => n + (p.storedBytes ?? 0), 0);
    storeNote.textContent = `端末に保存 ${saved.length}枚 ${formatMB(bytes)}  次は「追加」で続きから`;
  };

  /** チェックの表示と枚数だけを更新する（一覧は作り直さない） */
  const renderSelection = () => {
    for (const li of sheet.querySelectorAll<HTMLLIElement>('.frame')) {
      const on = !!selected?.has(Number(li.dataset.id));
      li.classList.toggle('is-selected', on);
      if (selected) li.setAttribute('aria-checked', String(on));
      else li.removeAttribute('aria-checked');
      if (selected) li.setAttribute('role', 'checkbox');
      else li.removeAttribute('role');
    }
    const n = selected?.size ?? 0;
    selcount.textContent = n > 0 ? `${n}枚を選択中` : '写真をタップして選択';
    removeBtn.disabled = n === 0;
    const all = n > 0 && n === state.photos.length;
    selectAllBtn.textContent = all ? 'すべて解除' : 'すべて';
  };

  const setSelecting = (on: boolean) => {
    selected = on ? new Set() : null;
    render();
  };

  const addFiles = async (files: File[]) => {
    const images = files.filter((f) => f.type.startsWith('image/') || f.type === '');
    if (images.length === 0) return;
    // 写真を読み込んでいる間に、「合わせる」で使うデータを裏で読んでおく
    preloadPoseAssets();
    loading = { done: 0, total: images.length };
    render();
    progress.restart();
    progress.set(0, images.length, `読み込み中 0/${images.length}`);
    await nextPaint();

    const queue = [...images];
    const added: Photo[] = [];
    // すでに入っている写真（保存から戻した写真を含む）は入れない
    const known = new Set(state.photos.map((p) => p.storeKey).filter(Boolean));
    let skipped = 0;
    let saveFailed = 0;
    const worker = async () => {
      for (let file = queue.shift(); file; file = queue.shift()) {
        const { date, source } = await resolveDate(file);
        const key = photoKey(date, source, file);
        if (known.has(key)) {
          skipped++;
        } else {
          known.add(key);
          const img = await prepareImage(file, STORE_LONG_SIDE);
          const photo: Photo = {
            id: newPhotoId(),
            // 今回は元のファイルを使う（ディスク上にあり、メモリを使わない）
            file,
            lastModified: file.lastModified,
            date,
            dateSource: source,
            thumb: img
              ? { url: URL.createObjectURL(img.thumb), width: img.thumbWidth, height: img.thumbHeight }
              : null,
          };
          if (img?.image && state.canSave) {
            const ok = await db.put({
              key,
              image: img.image,
              thumb: img.thumb,
              thumbWidth: img.thumbWidth,
              thumbHeight: img.thumbHeight,
              date,
              dateSource: source,
              lastModified: file.lastModified,
            });
            if (ok) {
              photo.storeKey = key;
              photo.storedBytes = img.image.size + img.thumb.size;
            } else saveFailed++;
          }
          added.push(photo);
        }
        loading!.done++;
        progress.set(loading!.done, loading!.total, `読み込み中 ${loading!.done}/${loading!.total}`);
        await nextPaint();
      }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    if (added.some((p) => p.storeKey)) void db.requestPersist();

    const msgs: string[] = [];
    if (skipped > 0) msgs.push(`${skipped}枚は入っている写真と同じなので入れませんでした`);
    if (saveFailed > 0) msgs.push(`${saveFailed}枚は端末に保存できませんでした（空き容量を確認してください）`);
    addNote.hidden = msgs.length === 0;
    addNote.textContent = msgs.join('\n');

    state.photos = sortPhotos([...state.photos, ...added]);
    loading = null;
    progress.hide();
    render();
  };

  const onChange = (e: Event) => {
    const input = e.target;
    if (!(input instanceof HTMLInputElement) || input.type !== 'file') return;
    const files = Array.from(input.files ?? []);
    freshInput(input);
    void addFiles(files);
  };
  // root は画面を切り替えても残るので、離れるときに必ず外す
  // （外さないと、戻ってきたあと1回の選択が二重に処理され、同じ写真が重複して入る）
  root.addEventListener('change', onChange);

  clearBtn.addEventListener('click', () => {
    const msg = state.photos.some((p) => p.storeKey)
      ? `${state.photos.length}枚をすべて外し、端末に保存した分も消します。端末の写真アプリの写真は消えません。`
      : `${state.photos.length}枚をすべて外します。`;
    if (!window.confirm(msg)) return;
    clearPhotos();
    selected = null;
    addNote.hidden = true;
    root.querySelectorAll<HTMLInputElement>('input[type=file]').forEach(freshInput);
    render();
  });

  $<HTMLButtonElement>('[data-next]').addEventListener('click', opts.onNext);

  // ---- 選択して外す ----

  selectBtn.addEventListener('click', () => setSelecting(true));
  cancelBtn.addEventListener('click', () => setSelecting(false));

  selectAllBtn.addEventListener('click', () => {
    if (!selected) return;
    if (selected.size === state.photos.length) selected.clear();
    else for (const p of state.photos) selected.add(p.id);
    renderSelection();
  });

  removeBtn.addEventListener('click', () => {
    if (!selected || selected.size === 0) return;
    // 外した写真は解析をやり直すことになるので、まとめて外す前に一度確かめる
    // （端末の写真アプリの写真は消えない）
    if (!window.confirm(`${selected.size}枚を一覧から外します（端末に保存した分も消します）。端末の写真アプリの写真は消えません。`)) return;
    removePhotos(selected);
    selected = null;
    render();
  });

  // ---- 拡大表示 ----

  const dialog = $<HTMLDialogElement>('[data-detail]');
  const detailPic = $<HTMLElement>('[data-detail-pic]');
  let detailId: number | null = null;

  const openDetail = async (p: Photo) => {
    detailId = p.id;
    $<HTMLElement>('[data-detail-head]').textContent =
      `${frameNumber(state.photos.indexOf(p))}  ${frameDate(p)}`;
    detailPic.replaceChildren();
    dialog.showModal();
    const canvas = await decodeScaled(p.file, DETAIL_LONG_SIDE);
    if (!canvas) return;
    if (!dialog.open || detailId !== p.id) {
      releaseCanvas(canvas);
      return;
    }
    canvas.className = 'detail-canvas';
    detailPic.append(canvas);
  };

  sheet.addEventListener('click', (e) => {
    if (loading) return;
    const li = (e.target as Element).closest<HTMLLIElement>('.frame');
    const p = li && state.photos.find((q) => String(q.id) === li.dataset.id);
    if (!p) return;
    if (selected) {
      if (selected.has(p.id)) selected.delete(p.id);
      else selected.add(p.id);
      renderSelection();
    } else {
      void openDetail(p);
    }
  });

  dialog.addEventListener('close', () => {
    detailId = null;
    const c = detailPic.querySelector('canvas');
    if (c) releaseCanvas(c);
    detailPic.replaceChildren();
  });

  render();
  if (state.photos.length === 0) {
    needsPoseDownload()
      .then((needed) => ($<HTMLElement>('[data-download-note]').hidden = !needed))
      .catch(() => {});
  }

  return () => root.removeEventListener('change', onChange);
}
