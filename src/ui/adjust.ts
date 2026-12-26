import { OUTPUT_WIDTH, TARGET_HEAD, TARGET_HIP_MID } from '../config';
import {
  adjustSimilarity,
  type Similarity,
  similarityRotationDeg,
  similarityScale,
  toStored,
} from '../pipeline/align';
import { alignAll, autoAlign, personalHeadRatio } from '../pipeline/autoalign';
import { formatDate, fromInputValue, toInputValue } from '../pipeline/date';
import { releaseCanvas } from '../pipeline/load';
import { needsReview, type Photo, photoAspect, setManualDate, sortPhotos } from '../pipeline/photos';
import { parseWeight } from '../pipeline/weight';
import { removePhoto, state } from '../state';
import * as db from '../storage/db';
import { createPlane, decodeForPlane, photoTransform, place, thumbPlane } from './frame';
import { confirmScreen, openScreen } from './screen';

/** スライダーで拡大・回転するときの中心（体の真ん中） */
const BODY_CENTER = { x: TARGET_HIP_MID.x, y: (TARGET_HEAD.y + TARGET_HIP_MID.y) / 2 };

/** 角度を −180〜180 度にそろえる */
const wrap = (deg: number) => ((((deg + 180) % 360) + 360) % 360) - 180;

/**
 * 手動で位置・日付・体重を直す画面。見比べる写真 ref の上に、直す写真 p を半透明で重ねる。
 * onChange は、保存または削除で内容が変わったときに呼ぶ。
 */
export function openAdjust(p: Photo, ref: Photo | null, onChange: (saveFailed: boolean) => void): void {
  const aspect = photoAspect(p);
  if (!aspect) return;
  const auto = autoAlign(p, personalHeadRatio(state.photos))!.transform;
  let current: Similarity = photoTransform(p);
  /** 自動の結果のまま（保存すると手動の補正を消す） */
  let isAuto = !p.manual;
  let closed = false;
  const canvases: HTMLCanvasElement[] = [];

  const dialog = openScreen(
    '位置・日付・体重を直す',
    `
    <div class="adjust-stage" data-stage tabindex="0" role="application"
      aria-label="写真の位置。矢印キーでも動かせます"></div>
    <div class="screen-body adjust-body">
      <p class="sub" data-help></p>
      <button class="link" type="button" data-accept hidden>この位置でよい</button>
      <label class="slider"><span>大きさ</span>
        <input type="range" min="0.5" max="2" step="0.005" data-scale /></label>
      <label class="slider"><span>傾き</span>
        <input type="range" min="-30" max="30" step="0.1" data-rot /></label>
      <div class="slider"><span aria-hidden="true">日付</span>
        <input class="text-input" type="datetime-local" required aria-label="日付" data-date />
        <button class="link" type="button" data-date-reset aria-label="元の日付に戻す" hidden>元に戻す</button></div>
      <p role="alert" data-date-error hidden>日付と時刻を入れてください</p>
      <label class="slider"><span>体重</span>
        <input class="text-input" type="text" inputmode="decimal" autocomplete="off" maxlength="8"
          placeholder="未入力" data-weight /><span>kg</span></label>
      <p role="alert" data-weight-error hidden>体重は 20〜300 の数字で入れてください（例：62.5）</p>
      <div class="links">
        <button class="link" type="button" data-auto>自動の位置に戻す</button>
        <button class="link" type="button" data-remove>この写真を削除</button>
      </div>
      <p role="alert" data-remove-error hidden>削除できませんでした。もう一度お試しください</p>
    </div>
    <div class="dock"><div class="buttons">
      <button class="btn btn-sub" type="button" data-cancel-screen>キャンセル</button>
      <button class="btn btn-main" type="button" data-save>保存</button>
    </div></div>
  `,
    () => {
      closed = true;
      canvases.forEach(releaseCanvas);
    },
    () =>
      !isDirty() ||
      confirmScreen({
        title: '保存せずに閉じますか？',
        text: '直した内容は残りません。',
        ok: '閉じる',
        cancel: '編集に戻る',
      }),
  );
  const $ = <T extends Element>(sel: string) => dialog.querySelector<T>(sel)!;
  const stage = $<HTMLElement>('[data-stage]');
  const scaleInput = $<HTMLInputElement>('[data-scale]');
  const rotInput = $<HTMLInputElement>('[data-rot]');

  $('[data-help]').textContent = ref
    ? `${formatDate(p.date)} の写真を ${formatDate(ref.date)} に重ねています。1本指で移動、2本指で大きさと傾きを変えます。`
    : '1本指で移動、2本指で大きさと傾きを変えます。';

  // ---- 日付 ----

  const dateInput = $<HTMLInputElement>('[data-date]');
  const dateReset = $<HTMLButtonElement>('[data-date-reset]');
  const dateError = $<HTMLElement>('[data-date-error]');
  const originalDate = toInputValue(p.original.date);
  dateInput.value = toInputValue(p.date);
  const onDate = () => {
    dateReset.hidden = dateInput.value === originalDate;
    dateError.hidden = true;
  };
  onDate();
  dateInput.addEventListener('input', onDate);
  dateReset.addEventListener('click', () => {
    dateInput.value = originalDate;
    onDate();
  });
  /** 保存する日時。元のままなら undefined（写真から読んだ日時を使う）、空や読めない日時なら null */
  const manualDate = () => {
    if (dateInput.value === originalDate) return undefined;
    // 触っていなければ、前に直した日時をそのまま使う
    if (dateInput.value === toInputValue(p.date)) return p.date;
    return fromInputValue(dateInput.value);
  };

  // ---- 体重 ----

  const weightInput = $<HTMLInputElement>('[data-weight]');
  const weightError = $<HTMLElement>('[data-weight-error]');
  weightInput.value = p.weight?.toFixed(1) ?? '';
  const initial = { date: dateInput.value, weight: weightInput.value };
  /** 開いてから何か変えたか */
  const isDirty = () =>
    (isAuto ? p.manual !== undefined : current !== p.manual) ||
    dateInput.value !== initial.date ||
    weightInput.value.trim() !== initial.weight;
  weightInput.addEventListener('input', () => (weightError.hidden = true));

  if (ref) stage.append(thumbPlane(ref));
  const top = thumbPlane(p);
  top.classList.toggle('is-over', ref !== null);
  const guide = createPlane();
  guide.classList.add('guide');
  stage.append(top, guide);

  /** サムネイルで先に出し、細かい画像が用意できたら差し替える */
  const sharpen = async (q: Photo, plane: HTMLElement, transform: () => Similarity) => {
    const canvas = await decodeForPlane(q, stage.clientWidth);
    if (!canvas) return;
    if (closed) {
      releaseCanvas(canvas);
      return;
    }
    canvases.push(canvas);
    place(canvas, transform(), canvas.width / canvas.height);
    plane.replaceChildren(canvas);
  };

  const draw = () => {
    const media = top.firstElementChild;
    if (media instanceof HTMLCanvasElement) place(media, current, media.width / media.height);
    else if (media instanceof HTMLElement) place(media, current, aspect);
    scaleInput.value = String(similarityScale(current) / similarityScale(auto));
    rotInput.value = String(wrap(similarityRotationDeg(current) - similarityRotationDeg(auto)));
  };

  const adjust = (pivot: { x: number; y: number }, d: Parameters<typeof adjustSimilarity>[2]) => {
    // 見失うほど小さく・大きくしない
    const ratio = similarityScale(current) / similarityScale(auto);
    const scale = Math.min(4, Math.max(0.25, ratio * (d.scale ?? 1))) / ratio;
    current = adjustSimilarity(current, pivot, { ...d, scale });
    isAuto = false;
    draw();
  };

  scaleInput.addEventListener('input', () => {
    const ratio = similarityScale(current) / similarityScale(auto);
    adjust(BODY_CENTER, { scale: Number(scaleInput.value) / ratio });
  });
  rotInput.addEventListener('input', () => {
    const now = wrap(similarityRotationDeg(current) - similarityRotationDeg(auto));
    adjust(BODY_CENTER, { deg: Number(rotInput.value) - now });
  });

  // ---- 1本指で移動、2本指で拡大・回転 ----
  // 実機確認済み（iPhone、2026-12-23）：2本指の操作中にページ自体は拡大されない（touch-action: none）

  const pointers = new Map<number, { x: number; y: number }>();
  const toOutput = (e: PointerEvent) => {
    const r = stage.getBoundingClientRect();
    const k = OUTPUT_WIDTH / r.width;
    return { x: (e.clientX - r.left) * k, y: (e.clientY - r.top) * k };
  };
  stage.addEventListener('pointerdown', (e) => {
    if (pointers.size >= 2) return;
    stage.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, toOutput(e));
  });
  stage.addEventListener('pointermove', (e) => {
    const from = pointers.get(e.pointerId);
    if (!from) return;
    const to = toOutput(e);
    pointers.set(e.pointerId, to);
    const other = [...pointers].find(([id]) => id !== e.pointerId)?.[1];
    if (!other) {
      adjust(from, { dx: to.x - from.x, dy: to.y - from.y });
      return;
    }
    // 動いていない方の指を中心に、動いた指についてくるように拡大・回転する
    const a = { x: from.x - other.x, y: from.y - other.y };
    const b = { x: to.x - other.x, y: to.y - other.y };
    const la = Math.hypot(a.x, a.y);
    if (la < 1) return;
    adjust(other, {
      scale: Math.hypot(b.x, b.y) / la,
      deg: wrap(((Math.atan2(b.y, b.x) - Math.atan2(a.y, a.x)) * 180) / Math.PI),
    });
  });
  const release = (e: PointerEvent) => pointers.delete(e.pointerId);
  stage.addEventListener('pointerup', release);
  stage.addEventListener('pointercancel', release);

  stage.addEventListener('keydown', (e) => {
    const step = e.shiftKey ? 20 : 4;
    const move = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!move) return;
    e.preventDefault();
    adjust(BODY_CENTER, { dx: move[0]! * step, dy: move[1]! * step });
  });

  // ---- ボタン ----

  $('[data-auto]').addEventListener('click', () => {
    current = auto;
    isAuto = true;
    draw();
  });
  const saveBtn = $<HTMLButtonElement>('[data-save]');
  // 自動の位置が合っていれば、そのまま確定して「要確認」の印を外せる
  const acceptBtn = $<HTMLButtonElement>('[data-accept]');
  acceptBtn.hidden = !needsReview(p);
  acceptBtn.addEventListener('click', () => {
    isAuto = false;
    saveBtn.click();
  });
  saveBtn.addEventListener('click', async () => {
    const date = manualDate();
    if (date === null) {
      dateError.hidden = false;
      dateInput.focus();
      return;
    }
    const weight = parseWeight(weightInput.value);
    if (weight === null) {
      weightError.hidden = false;
      weightInput.focus();
      return;
    }
    saveBtn.disabled = acceptBtn.disabled = true;
    p.weight = weight;
    p.manual = isAuto ? undefined : current;
    setManualDate(p, date);
    state.photos = sortPhotos(state.photos);
    alignAll(state.photos);
    const saved = p.storeKey
      ? await db.patch(p.storeKey, {
          manual: p.manual && toStored(p.manual),
          manualDate: date,
          weight,
        })
      : true;
    dialog.close();
    onChange(!saved);
  });
  const removeBtn = $<HTMLButtonElement>('[data-remove]');
  const removeError = $<HTMLElement>('[data-remove-error]');
  removeBtn.addEventListener('click', async () => {
    removeError.hidden = true;
    const ok = await confirmScreen({
      title: `${formatDate(p.date)} の写真を削除しますか？`,
      text: 'このアプリに保存した分だけを消します。端末の写真アプリの写真は消えません。',
      ok: '削除する',
    });
    if (!ok) return;
    removeBtn.disabled = saveBtn.disabled = acceptBtn.disabled = true;
    if (!(await removePhoto(p))) {
      removeBtn.disabled = saveBtn.disabled = acceptBtn.disabled = false;
      removeError.hidden = false;
      removeError.scrollIntoView({ block: 'nearest' });
      return;
    }
    alignAll(state.photos);
    dialog.close();
    onChange(false);
  });

  draw();
  void sharpen(p, top, () => current);
  if (ref) void sharpen(ref, stage.firstElementChild as HTMLElement, () => photoTransform(ref));
}
