import { formatDate } from '../pipeline/date';
import { makeThumbnail, resolveDate } from '../pipeline/load';
import { type Photo, sortPhotos } from '../pipeline/photos';

/** 同時に処理する写真の数。大きな写真を一度にたくさんデコードするとiPhoneでタブが落ちるので少なめ。 */
const CONCURRENCY = 2;

/**
 * 「選ぶ」画面。写真を選んで撮影日時順に並べ、コマ一覧を表示する。
 * ファイル名は画面に出さない（CLAUDE.md「プライバシー」5）。
 */
export function mountSelect(root: HTMLElement): void {
  let photos: Photo[] = [];
  let nextId = 0;
  let loading: { done: number; total: number } | null = null;

  root.innerHTML = `
    <div class="toolbar">
      <span class="mono summary" data-summary></span>
      <div class="actions">
        <button class="btn btn-sm" type="button" data-clear hidden>クリア</button>
        <label class="btn btn-sm" data-add hidden>追加<input type="file" accept="image/*" multiple class="visually-hidden" /></label>
      </div>
    </div>
    <div class="empty" data-empty>
      <p>写真はまだありません</p>
      <label class="btn">選ぶ<input type="file" accept="image/*" multiple class="visually-hidden" /></label>
    </div>
    <p class="mono note" data-note hidden>＊ 撮影日時が読めず、ファイルの日付で代用</p>
    <ol class="sheet" data-sheet></ol>
    <div class="next">
      <button class="btn" type="button" disabled data-next>合わせる</button>
    </div>
  `;

  const $ = <T extends Element>(sel: string) => root.querySelector<T>(sel)!;
  const summary = $<HTMLElement>('[data-summary]');
  const empty = $<HTMLElement>('[data-empty]');
  const sheet = $<HTMLOListElement>('[data-sheet]');
  const note = $<HTMLElement>('[data-note]');
  const clearBtn = $<HTMLButtonElement>('[data-clear]');
  const addLabel = $<HTMLLabelElement>('[data-add]');
  const next = $<HTMLElement>('.next');

  const render = () => {
    const has = photos.length > 0;
    empty.hidden = has || loading !== null;
    clearBtn.hidden = !has || loading !== null;
    addLabel.hidden = !has || loading !== null;
    next.hidden = !has || loading !== null;
    note.hidden = !photos.some((p) => p.dateSource === 'file');

    if (loading) {
      summary.textContent = `読み込み中 ${loading.done}/${loading.total}`;
    } else if (has) {
      const first = formatDate(photos[0]!.date);
      const last = formatDate(photos[photos.length - 1]!.date);
      summary.textContent = `${photos.length}枚  ${first} – ${last}`;
    } else {
      summary.textContent = '';
    }

    const frag = document.createDocumentFragment();
    photos.forEach((p, i) => frag.append(frame(p, i)));
    sheet.replaceChildren(frag);
  };

  const addFiles = async (files: File[]) => {
    const images = files.filter((f) => f.type.startsWith('image/') || f.type === '');
    if (images.length === 0) return;
    loading = { done: 0, total: images.length };
    render();

    const queue = [...images];
    const added: Photo[] = [];
    const worker = async () => {
      for (let file = queue.shift(); file; file = queue.shift()) {
        const { date, source } = await resolveDate(file);
        const thumbUrl = await makeThumbnail(file);
        added.push({ id: nextId++, file, date, dateSource: source, thumbUrl });
        loading!.done++;
        summary.textContent = `読み込み中 ${loading!.done}/${loading!.total}`;
      }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));

    photos = sortPhotos([...photos, ...added]);
    loading = null;
    render();
  };

  root.addEventListener('change', (e) => {
    const input = e.target;
    if (!(input instanceof HTMLInputElement) || input.type !== 'file') return;
    const files = Array.from(input.files ?? []);
    input.value = ''; // 同じ写真をもう一度選んでも change が起きるように
    void addFiles(files);
  });

  clearBtn.addEventListener('click', () => {
    for (const p of photos) if (p.thumbUrl) URL.revokeObjectURL(p.thumbUrl);
    photos = [];
    render();
  });

  render();
}

function frame(p: Photo, index: number): HTMLLIElement {
  const li = document.createElement('li');
  li.className = 'frame';
  const no = String(index + 1).padStart(3, '0');
  const date = formatDate(p.date) + (p.dateSource === 'file' ? '＊' : '');

  if (p.thumbUrl) {
    const img = document.createElement('img');
    img.src = p.thumbUrl;
    img.alt = `コマ ${no} ${date}`;
    img.decoding = 'async';
    li.append(img);
  } else {
    const ph = document.createElement('div');
    ph.className = 'frame-missing';
    ph.textContent = '表示できません';
    li.append(ph);
  }

  const cap = document.createElement('div');
  cap.className = 'frame-cap mono';
  const a = document.createElement('span');
  a.textContent = no;
  const b = document.createElement('span');
  b.textContent = date;
  cap.append(a, b);
  li.append(cap);
  return li;
}
