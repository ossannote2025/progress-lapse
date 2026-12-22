import { ANALYSIS_LONG_SIDE, MAX_SOURCE_LONG_SIDE } from '../config';
import { alignTorso, containTransform, similarityRotationDeg, sourceLongSideFor } from '../pipeline/align';
import { decodeScaled, releaseCanvas } from '../pipeline/load';
import { type AlignState, type Photo, photoAspect, photoStatus } from '../pipeline/photos';
import { detectTorso, loadPoseLandmarker } from '../pipeline/pose';
import { drawAligned, outputCanvas, renderAlignedPreview } from '../pipeline/render';
import type { PoseResult, TorsoPoint } from '../pipeline/torso';
import { formatMB } from '../pipeline/eta';
import { removePhoto, state } from '../state';
import { updatePose } from '../storage/db';
import { nextPaint, ProgressView } from './progress';
import {
  alignedOverlay,
  frame,
  frameDate,
  type FrameMode,
  frameNumber,
  poseLabel,
  torsoOverlay,
} from './sheet';

/** 一覧用プレビューの縮小率（1080×1440 → 270×360） */
const PREVIEW_SCALE = 0.25;
/** 元の写真の拡大表示で使う長辺 */
const DETAIL_LONG_SIDE = 1080;
/** 再生プレビューの1枚あたりの時間（ms）。書き出しの初期値 0.4 秒に合わせる */
const PLAY_INTERVAL = 400;

/** 姿勢推定の結果から位置合わせを決める（胴が取れなければ写真全体を収める）。 */
function computeAlign(pose: PoseResult | null, aspect: number): AlignState {
  if (pose?.torso) {
    const r = alignTorso(pose.torso, aspect);
    if (r) {
      return { transform: r.transform, source: 'auto', suspicious: r.suspicious, tiltDeg: r.tiltDeg };
    }
  }
  return { transform: containTransform(aspect), source: 'fallback', suspicious: false };
}

/**
 * 「合わせる」画面（v0.1 ステップ4）。
 * 写真ごとに姿勢推定 → 相似変換で位置合わせし、合わせた結果を一覧で見せる。
 * 「元の写真」に切り替えると、検出した4点を元の写真の上に描く（デバッグ表示）。
 */
export function mountAlign(
  root: HTMLElement,
  opts: { onBack: () => void; onNext: () => void },
): () => void {
  let disposed = false;
  let mode: FrameMode = 'aligned';
  let playTimer: number | undefined;

  root.innerHTML = `
    <div class="toolbar">
      <span class="mono summary" data-summary></span>
      <div class="actions">
        <button class="btn btn-sm" type="button" data-back>戻る</button>
      </div>
    </div>
    <div class="toolbar toolbar-sub">
      <div class="seg" role="group" aria-label="表示">
        <button class="btn btn-sm" type="button" data-mode="aligned" aria-pressed="true">合わせた結果</button>
        <button class="btn btn-sm" type="button" data-mode="pose" aria-pressed="false">元の写真</button>
      </div>
      <button class="btn btn-sm" type="button" data-play disabled>再生</button>
    </div>
    <p class="mono note" data-error hidden></p>
    <ol class="sheet" data-sheet></ol>
    <div class="next">
      <button class="btn" type="button" disabled data-next>書き出す</button>
    </div>
    <dialog class="detail" data-detail>
      <div class="detail-pic" data-detail-pic></div>
      <div class="detail-body">
        <div class="mono detail-head" data-detail-head></div>
        <table class="mono detail-table" data-detail-table></table>
        <form method="dialog" class="detail-actions">
          <button class="btn btn-sm btn-remove" type="button" data-remove>この1枚を外す</button>
          <button class="btn btn-sm">閉じる</button>
        </form>
      </div>
    </dialog>
    <dialog class="detail player" data-player>
      <div class="detail-pic is-output"><img data-player-img alt="" /></div>
      <div class="detail-body">
        <div class="mono detail-head" data-player-head></div>
        <form method="dialog"><button class="btn btn-sm">閉じる</button></form>
      </div>
    </dialog>
  `;

  const $ = <T extends Element>(sel: string) => root.querySelector<T>(sel)!;
  const summary = $<HTMLElement>('[data-summary]');
  const sheet = $<HTMLOListElement>('[data-sheet]');
  const errorEl = $<HTMLElement>('[data-error]');
  const dialog = $<HTMLDialogElement>('[data-detail]');
  const player = $<HTMLDialogElement>('[data-player]');
  const playBtn = $<HTMLButtonElement>('[data-play]');
  const nextBtn = $<HTMLButtonElement>('[data-next]');
  const progress = new ProgressView('progress-sticky');
  root.querySelector('.toolbar-sub')!.after(progress.el);
  nextBtn.addEventListener('click', opts.onNext);

  $<HTMLButtonElement>('[data-back]').addEventListener('click', opts.onBack);

  const renderSheet = () => {
    sheet.classList.toggle('is-output', mode === 'aligned');
    const frag = document.createDocumentFragment();
    state.photos.forEach((p, i) => frag.append(frame(p, i, mode)));
    sheet.replaceChildren(frag);
  };

  for (const b of root.querySelectorAll<HTMLButtonElement>('[data-mode]')) {
    b.addEventListener('click', () => {
      mode = b.dataset.mode as FrameMode;
      for (const o of root.querySelectorAll<HTMLButtonElement>('[data-mode]')) {
        o.setAttribute('aria-pressed', String(o === b));
      }
      renderSheet();
    });
  }

  const renderSummary = () => {
    const ps = state.photos;
    const statuses = ps.map(photoStatus);
    const done = ps.filter((p) => p.preview !== undefined).length;
    const ok = statuses.filter((s) => s === 'ok').length;
    summary.textContent = done < ps.length ? '' : `OK ${ok}  要確認 ${ps.length - ok}`;
    playBtn.disabled = done < ps.length || ps.length === 0;
    nextBtn.disabled = playBtn.disabled;
  };

  const updateFrame = (p: Photo) => {
    const index = state.photos.indexOf(p);
    const old = sheet.querySelector(`[data-id="${p.id}"]`);
    if (old && index >= 0) old.replaceWith(frame(p, index, mode));
  };

  const run = async () => {
    const todo = state.photos.filter((p) => p.preview === undefined);
    if (todo.length === 0) {
      renderSummary();
      return;
    }
    renderSummary();
    // 姿勢推定が要るのは、まだ推定していない写真だけ（保存から戻した写真は結果も保存してある）
    let delegate = '';
    if (todo.some((p) => p.pose === undefined)) {
      progress.busy('解析の準備中');
      try {
        delegate = (
          await loadPoseLandmarker((p) => {
            if (p.phase === 'download') {
              // 初回だけ約20MBを読み込む（2回目からは端末に保存したものを使う）
              progress.set(p.loaded, p.total, '解析用データを受信中', `${formatMB(p.loaded)} / ${formatMB(p.total)}`);
            } else {
              progress.busy('解析の準備中');
            }
          })
        ).delegate;
      } catch (e) {
        console.error(e);
        progress.hide();
        errorEl.hidden = false;
        errorEl.textContent = '解析用データを読み込めませんでした。通信状態を確認して、ページを再読み込みしてください。';
        return;
      }
    }
    // 1枚ずつ順に処理する（大きな写真を同時にデコードしない）
    progress.restart();
    let n = 0;
    const label = () => `解析中 ${n}/${todo.length}${delegate ? `  ${delegate}` : ''}`;
    progress.set(0, todo.length, label());
    await nextPaint();
    for (const p of todo) {
      if (disposed) return;
      // 解析を待つ間に外された写真は飛ばす
      if (!state.photos.includes(p)) {
        n++;
        progress.set(n, todo.length, label());
        continue;
      }
      const canvas = await decodeScaled(p.file, ANALYSIS_LONG_SIDE);
      if (!canvas) {
        p.pose = null;
        p.preview = null;
      } else {
        try {
          if (p.pose === undefined) {
            p.pose = await detectTorso(canvas);
            if (p.storeKey) void updatePose(p.storeKey, p.pose);
          }
          p.align = computeAlign(p.pose, canvas.width / canvas.height);
          p.preview = await renderAlignedPreview(canvas, p.align.transform, PREVIEW_SCALE);
        } catch (e) {
          console.error(e);
          p.pose ??= null;
          p.preview = null;
        } finally {
          releaseCanvas(canvas);
        }
      }
      if (disposed || !state.photos.includes(p)) {
        if (p.preview) URL.revokeObjectURL(p.preview);
        p.preview = undefined;
        if (disposed) return;
      }
      updateFrame(p);
      n++;
      // 最初の1枚は GPU の準備などで遅いので、残り時間は2枚目から測る
      if (n === 1) progress.restart(1);
      progress.set(n, todo.length, label());
      await nextPaint();
    }
    progress.hide();
    renderSummary();
  };

  // ---- 拡大表示 ----

  sheet.addEventListener('click', (e) => {
    const li = (e.target as Element).closest<HTMLLIElement>('.frame');
    if (!li) return;
    const p = state.photos.find((q) => String(q.id) === li.dataset.id);
    if (p) void openDetail(p);
  });

  let detailId: number | null = null;

  const openDetail = async (p: Photo) => {
    detailId = p.id;
    const index = state.photos.indexOf(p);
    const pic = $<HTMLElement>('[data-detail-pic]');
    const head = $<HTMLElement>('[data-detail-head]');
    const table = $<HTMLTableElement>('[data-detail-table]');
    const aligned = mode === 'aligned' && !!p.align;
    pic.replaceChildren();
    pic.classList.toggle('is-output', aligned);
    head.textContent = `${frameNumber(index)}  ${frameDate(p)}  ${poseLabel(p).text}`;
    table.replaceChildren();
    const t = p.pose?.torso;
    if (p.pose && p.pose.poseCount > 1) {
      const c = document.createElement('caption');
      c.textContent = `${p.pose.poseCount}人を検出（一番大きい人を使用）`;
      table.append(c);
    }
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
    if (p.align) {
      const r = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 4;
      const a = p.align;
      td.textContent =
        a.source === 'fallback'
          ? '胴が取れないため、写真全体を収めて表示'
          : `胴の傾き ${a.tiltDeg?.toFixed(1)}°  回転 ${similarityRotationDeg(a.transform).toFixed(1)}°`;
      r.append(td);
      table.append(r);
    }
    dialog.showModal();

    const aspect = photoAspect(p);
    if (!aspect) return;
    if (aligned && p.align) {
      // 書き出しと同じ 1080×1440 で描く。拡大しすぎない大きさで写真をデコードする
      const longSide = sourceLongSideFor(p.align.transform, aspect, MAX_SOURCE_LONG_SIDE);
      const src = await decodeScaled(p.file, longSide);
      if (!src) return;
      const out = outputCanvas(1);
      const ctx = out.getContext('2d');
      if (ctx && dialog.open) {
        drawAligned(ctx, src, src.height, p.align.transform);
        out.className = 'detail-canvas';
        pic.append(out, alignedOverlay(p, p.align.transform));
      } else {
        releaseCanvas(out);
      }
      releaseCanvas(src);
    } else {
      const canvas = await decodeScaled(p.file, DETAIL_LONG_SIDE);
      if (!canvas || !dialog.open) {
        if (canvas) releaseCanvas(canvas);
        return;
      }
      canvas.className = 'detail-canvas';
      pic.append(canvas);
      if (t) pic.append(torsoOverlay(t, canvas, 'meet'));
    }
  };

  $<HTMLButtonElement>('[data-remove]').addEventListener('click', () => {
    if (detailId !== null) removePhoto(detailId);
    dialog.close();
    renderSheet();
    renderSummary();
  });

  dialog.addEventListener('close', () => {
    detailId = null;
    const c = dialog.querySelector('canvas');
    if (c) releaseCanvas(c);
    $<HTMLElement>('[data-detail-pic]').replaceChildren();
  });

  // ---- 再生プレビュー（位置合わせの具合をざっと確かめる） ----

  playBtn.addEventListener('click', () => {
    const frames = state.photos.filter((p) => p.preview);
    if (frames.length === 0) return;
    const img = $<HTMLImageElement>('[data-player-img]');
    const head = $<HTMLElement>('[data-player-head]');
    let i = 0;
    const show = () => {
      const p = frames[i]!;
      img.src = p.preview!;
      head.textContent = `${frameNumber(state.photos.indexOf(p))}  ${frameDate(p)}`;
      i = (i + 1) % frames.length;
    };
    show();
    playTimer = window.setInterval(show, PLAY_INTERVAL);
    player.showModal();
  });

  player.addEventListener('close', () => {
    window.clearInterval(playTimer);
    $<HTMLImageElement>('[data-player-img]').removeAttribute('src');
  });

  renderSheet();
  void run();

  return () => {
    disposed = true;
    window.clearInterval(playTimer);
  };
}
