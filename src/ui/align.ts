import { ANALYSIS_LONG_SIDE } from '../config';
import { decodeScaled, releaseCanvas } from '../pipeline/load';
import type { Photo } from '../pipeline/photos';
import { detectTorso, loadPoseLandmarker } from '../pipeline/pose';
import type { TorsoPoint } from '../pipeline/torso';
import { state } from '../state';
import { frame, frameDate, frameNumber, poseLabel, torsoOverlay } from './sheet';

/** 拡大表示で使う画像の長辺 */
const DETAIL_LONG_SIDE = 1080;

/**
 * 「合わせる」画面（v0.1 ステップ3：デバッグ表示）。
 * 写真ごとに姿勢推定を実行し、肩・腰の4点を写真の上に描く。位置合わせ自体はステップ4。
 */
export function mountAlign(root: HTMLElement, opts: { onBack: () => void }): () => void {
  let disposed = false;

  root.innerHTML = `
    <div class="toolbar">
      <span class="mono summary" data-summary></span>
      <div class="actions">
        <button class="btn btn-sm" type="button" data-back>戻る</button>
      </div>
    </div>
    <p class="mono note" data-error hidden></p>
    <ol class="sheet" data-sheet></ol>
    <div class="next">
      <button class="btn" type="button" disabled>書き出す</button>
    </div>
    <dialog class="detail" data-detail>
      <div class="detail-pic" data-detail-pic></div>
      <div class="detail-body">
        <div class="mono detail-head" data-detail-head></div>
        <table class="mono detail-table" data-detail-table></table>
        <form method="dialog"><button class="btn btn-sm">閉じる</button></form>
      </div>
    </dialog>
  `;

  const $ = <T extends Element>(sel: string) => root.querySelector<T>(sel)!;
  const summary = $<HTMLElement>('[data-summary]');
  const sheet = $<HTMLOListElement>('[data-sheet]');
  const errorEl = $<HTMLElement>('[data-error]');
  const dialog = $<HTMLDialogElement>('[data-detail]');

  $<HTMLButtonElement>('[data-back]').addEventListener('click', opts.onBack);

  const renderSheet = () => {
    const frag = document.createDocumentFragment();
    state.photos.forEach((p, i) => frag.append(frame(p, i, true)));
    sheet.replaceChildren(frag);
  };

  const renderSummary = (prefix = '') => {
    const ps = state.photos;
    const ok = ps.filter((p) => p.pose?.status === 'ok').length;
    const done = ps.filter((p) => p.pose !== undefined).length;
    const review = done - ok;
    summary.textContent =
      done < ps.length ? `${prefix}解析中 ${done}/${ps.length}` : `OK ${ok}  要確認 ${review}`;
  };

  const updateFrame = (p: Photo) => {
    const index = state.photos.indexOf(p);
    const old = sheet.querySelector(`[data-id="${p.id}"]`);
    if (old && index >= 0) old.replaceWith(frame(p, index, true));
  };

  const run = async () => {
    const todo = state.photos.filter((p) => p.pose === undefined);
    if (todo.length === 0) {
      renderSummary();
      return;
    }
    summary.textContent = 'モデルを読み込み中';
    let delegate: string;
    try {
      delegate = (await loadPoseLandmarker()).delegate;
    } catch (e) {
      console.error(e);
      summary.textContent = '';
      errorEl.hidden = false;
      errorEl.textContent = '姿勢推定のモデルを読み込めませんでした。ページを再読み込みしてください。';
      return;
    }
    // 1枚ずつ順に処理する（大きな写真を同時にデコードしない）
    for (const p of todo) {
      if (disposed) return;
      renderSummary(`${delegate}  `);
      const canvas = await decodeScaled(p.file, ANALYSIS_LONG_SIDE);
      if (!canvas) {
        p.pose = null;
      } else {
        try {
          p.pose = await detectTorso(canvas);
        } catch (e) {
          console.error(e);
          p.pose = null;
        } finally {
          releaseCanvas(canvas);
        }
      }
      if (disposed) return;
      updateFrame(p);
    }
    renderSummary();
  };

  sheet.addEventListener('click', (e) => {
    const li = (e.target as Element).closest<HTMLLIElement>('.frame');
    if (!li) return;
    const p = state.photos.find((q) => String(q.id) === li.dataset.id);
    if (p) void openDetail(p);
  });

  const openDetail = async (p: Photo) => {
    const index = state.photos.indexOf(p);
    const pic = $<HTMLElement>('[data-detail-pic]');
    const head = $<HTMLElement>('[data-detail-head]');
    const table = $<HTMLTableElement>('[data-detail-table]');
    pic.replaceChildren();
    head.textContent = `${frameNumber(index)}  ${frameDate(p)}  ${poseLabel(p).text}`;
    table.replaceChildren();
    const t = p.pose?.torso;
    if (t) {
      const rows: [string, TorsoPoint][] = [
        ['肩・左', t.shoulderLeft],
        ['肩・右', t.shoulderRight],
        ['腰・左', t.hipLeft],
        ['腰・右', t.hipRight],
      ];
      const tr = document.createElement('tr');
      tr.innerHTML = '<th></th><th>x</th><th>y</th><th>vis</th>';
      table.append(tr);
      for (const [label, q] of rows) {
        const r = document.createElement('tr');
        if (q.visibility < 0.5) r.className = 'low';
        for (const v of [label, q.x.toFixed(3), q.y.toFixed(3), q.visibility.toFixed(2)]) {
          const td = document.createElement('td');
          td.textContent = v;
          r.append(td);
        }
        table.append(r);
      }
    }
    if (p.pose && p.pose.poseCount > 1) {
      const r = document.createElement('caption');
      r.textContent = `${p.pose.poseCount}人を検出（一番大きい人を使用）`;
      table.prepend(r);
    }
    dialog.showModal();

    // 拡大表示用に、サムネイルより大きい画像を作る
    const canvas = await decodeScaled(p.file, DETAIL_LONG_SIDE);
    if (!canvas || !dialog.open) {
      if (canvas) releaseCanvas(canvas);
      return;
    }
    canvas.className = 'detail-canvas';
    pic.append(canvas);
    if (t) pic.append(torsoOverlay(t, canvas, 'meet'));
  };

  dialog.addEventListener('close', () => {
    const c = dialog.querySelector('canvas');
    if (c) releaseCanvas(c);
    $<HTMLElement>('[data-detail-pic]').replaceChildren();
  });

  renderSheet();
  void run();

  return () => {
    disposed = true;
  };
}
