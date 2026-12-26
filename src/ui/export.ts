import { EXPORT_RANGES } from '../config';
import type { BackgroundMode } from '../pipeline/background';
import { formatDate } from '../pipeline/date';
import {
  detectExportMethod,
  type ExportItem,
  type ExportMethod,
  type ExportResult,
  ExportCanceled,
  exportVideo,
  makeTimeline,
} from '../pipeline/encode';
import { saveFile } from '../pipeline/save';
import { type Photo, photoAspect, pickForExport } from '../pipeline/photos';
import { formatWeight } from '../pipeline/weight';
import { formatDuration } from '../pipeline/timeline';
import { state } from '../state';
import { saveExportSettings } from '../storage/settings';
import { ProgressView } from './progress';
import { confirmScreen, openScreen } from './screen';

function toItem(p: Photo): ExportItem {
  return {
    file: p.file,
    transform: p.align!.transform,
    aspect: photoAspect(p)!,
    dateLabel: formatDate(p.date),
    weightLabel: p.weight === undefined ? null : formatWeight(p.weight),
  };
}

function todayStamp(): string {
  const d = new Date();
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
}

function rangeAttrs(k: keyof typeof EXPORT_RANGES): string {
  const { min, max, step } = EXPORT_RANGES[k];
  return `min="${min}" max="${max}" step="${step}"`;
}

/** 動画を作る画面。 */
export function openExport(): void {
  const s = state.exportSettings;
  let method: ExportMethod | null = null;
  let abort: AbortController | null = null;
  let result: ExportResult | null = null;
  let videoUrl: string | null = null;
  /** できた動画を保存（共有）したか */
  let saved = false;
  /** できた動画の設定。今の設定と違えば、作り直すと変わることを知らせる */
  let madeWith = '';

  const dialog = openScreen(
    '動画を作る',
    `
    <div class="screen-body">
      <div class="result" data-result hidden>
        <video playsinline controls muted loop data-video></video>
        <p class="sub" data-result-info></p>
        <p data-stale role="status"></p>
      </div>
      <p class="summary" data-summary></p>
      <p class="sub" data-excluded hidden></p>
      <form data-settings>
        <label class="slider"><span>1枚の表示時間</span>
          <input type="range" name="frameDuration" ${rangeAttrs('frameDuration')} />
          <output data-out="frameDuration"></output></label>
        <label class="slider"><span>切り替えの時間</span>
          <input type="range" name="fade" ${rangeAttrs('fade')} />
          <output data-out="fade"></output></label>
        <label class="slider"><span>最初と最後</span>
          <input type="range" name="endHold" ${rangeAttrs('endHold')} />
          <output data-out="endHold"></output></label>
        <fieldset class="radios">
          <legend>背景</legend>
          <label><input type="radio" name="background" value="keep" />そのまま</label>
          <label><input type="radio" name="background" value="blur" />ぼかす</label>
          <label><input type="radio" name="background" value="solid" />単色</label>
        </fieldset>
        <p class="sub" data-bg-note hidden>一番大きく写っている人だけを残します。隠しきれないこともあるので、人に見せる前に動画を確かめてください。</p>
        <label class="check"><span>日付を入れる</span><input type="checkbox" name="showDate" /></label>
        <label class="check" data-weight hidden><span>体重を入れる</span><input type="checkbox" name="showWeight" /></label>
        <label class="check"><span>体が見つからない写真も入れる</span><input type="checkbox" name="includeNoPerson" /></label>
      </form>
      <p class="sub" data-method></p>
      <p data-error role="alert" hidden></p>
    </div>
    <div class="dock"><div class="buttons">
      <button class="btn btn-sub" type="button" data-cancel hidden>中止</button>
      <button class="btn btn-main" type="button" data-export>動画を作る</button>
      <button class="btn btn-main" type="button" data-save hidden>保存</button>
    </div></div>
  `,
    () => {
      abort?.abort();
      if (videoUrl) URL.revokeObjectURL(videoUrl);
    },
    async () => {
      if (abort) {
        const stop = await confirmScreen({
          title: '動画の作成を中止しますか？',
          text: '閉じると、作りかけの動画は残りません。',
          ok: '中止して閉じる',
          cancel: '続ける',
        });
        if (!stop) return false;
        // 確かめている間にできあがっていたら、下でもう一度確かめる
      }
      if (!result || saved) return true;
      return confirmScreen({
        title: '動画を保存せずに閉じますか？',
        text: 'できた動画は残りません。もう一度見るには作り直しになります。',
        ok: '閉じる',
        cancel: '戻る',
      });
    },
  );

  const $ = <T extends Element>(sel: string) => dialog.querySelector<T>(sel)!;
  const form = $<HTMLFormElement>('[data-settings]');
  const summary = $<HTMLElement>('[data-summary]');
  const excluded = $<HTMLElement>('[data-excluded]');
  const methodEl = $<HTMLElement>('[data-method]');
  const progress = new ProgressView();
  $('.dock').prepend(progress.el);
  const resultBox = $<HTMLElement>('[data-result]');
  const video = $<HTMLVideoElement>('[data-video]');
  const resultInfo = $<HTMLElement>('[data-result-info]');
  const errorEl = $<HTMLElement>('[data-error]');
  const exportBtn = $<HTMLButtonElement>('[data-export]');
  const cancelBtn = $<HTMLButtonElement>('[data-cancel]');
  const saveBtn = $<HTMLButtonElement>('[data-save]');

  const input = (name: string) => form.elements.namedItem(name) as HTMLInputElement;
  const background = form.elements.namedItem('background') as RadioNodeList;
  background.value = s.background;
  input('frameDuration').value = String(s.frameDuration);
  input('fade').value = String(s.fade);
  input('endHold').value = String(s.endHold);
  input('showDate').checked = s.showDate;
  input('showWeight').checked = s.showWeight;
  // 体重を1枚も入れていなければ、選ぶ意味がないので出さない
  $<HTMLElement>('[data-weight]').hidden = !state.photos.some((p) => p.weight !== undefined);
  input('includeNoPerson').checked = s.includeNoPerson;

  const clearResult = () => {
    if (videoUrl) URL.revokeObjectURL(videoUrl);
    videoUrl = null;
    result = null;
    saved = false;
    video.removeAttribute('src');
    video.load();
    resultBox.hidden = true;
    saveBtn.hidden = true;
  };

  const refresh = () => {
    s.frameDuration = Number(input('frameDuration').value);
    s.fade = Number(input('fade').value);
    s.endHold = Number(input('endHold').value);
    s.showDate = input('showDate').checked;
    s.showWeight = input('showWeight').checked;
    s.background = background.value as BackgroundMode;
    $<HTMLElement>('[data-bg-note]').hidden = s.background === 'keep';
    s.includeNoPerson = input('includeNoPerson').checked;
    for (const k of ['frameDuration', 'fade', 'endHold'] as const) {
      $<HTMLOutputElement>(`[data-out="${k}"]`).textContent = `${s[k].toFixed(1)}秒`;
    }
    const { photos, noPerson, failed, pending } = pickForExport(state.photos, s.includeNoPerson);
    const tl = makeTimeline(photos.length, s);
    summary.textContent = photos.length
      ? `${photos.length < state.photos.length ? `${state.photos.length}枚中` : ''}${photos.length}枚  ${formatDuration(tl.duration)}`
      : '動画に入れられる写真がありません';
    const reasons = [
      noPerson > 0
        ? `${noPerson}枚は体が見つからないため入りません。「体が見つからない写真も入れる」を選ぶと入ります。`
        : '',
      failed > 0 ? `${failed}枚は写真を解析できなかったため入りません。` : '',
    ].filter(Boolean);
    excluded.hidden = reasons.length === 0;
    excluded.textContent = reasons.join('\n');
    exportBtn.disabled = photos.length === 0 || pending > 0 || method === null || abort !== null;
    const stale = result !== null && madeWith !== JSON.stringify(s);
    $<HTMLElement>('[data-stale]').textContent = stale
      ? '変えた設定は、作り直すと動画に入ります'
      : '';
    exportBtn.textContent = result ? '作り直す' : '動画を作る';
    exportBtn.className = `btn ${result && !stale ? 'btn-sub' : 'btn-main'}`;
    saveBtn.className = `btn ${stale ? 'btn-sub' : 'btn-main'}`;
    if (pending > 0) {
      errorEl.hidden = false;
      errorEl.textContent = '位置合わせがまだ終わっていない写真があります';
    }
  };

  form.addEventListener('input', () => {
    refresh();
    saveExportSettings(s);
  });

  exportBtn.addEventListener('click', async () => {
    if (!method) return;
    const { photos } = pickForExport(state.photos, s.includeNoPerson);
    clearResult();
    errorEl.hidden = true;
    abort = new AbortController();
    form.inert = true;
    exportBtn.hidden = true;
    cancelBtn.hidden = false;
    progress.busy('準備中');
    progress.restart();
    try {
      madeWith = JSON.stringify(s);
      result = await exportVideo(photos.map(toItem), s, method, {
        signal: abort.signal,
        onProgress: (done, total) => {
          // 毎フレーム書き換えると重いので、10フレームごとと最後だけ
          if (done % 10 === 0 || done === total) progress.set(done, total, '作成中');
        },
      });
      if (!dialog.open) return; // 作り終わる直前に閉じた
      videoUrl = URL.createObjectURL(result.blob);
      video.src = videoUrl;
      resultBox.hidden = false;
      saveBtn.hidden = false;
      $('.screen-body').scrollTo(0, 0);
      const mb = (result.blob.size / 1024 / 1024).toFixed(1);
      resultInfo.textContent =
        `${formatDuration(result.duration)}  ${mb}MB` +
        (result.fullyBlurred > 0
          ? `\n${result.fullyBlurred}枚は体を切り出せなかったので、写真全体をぼかしました`
          : '');
    } catch (e) {
      if (!(e instanceof ExportCanceled)) {
        console.error(e);
        errorEl.hidden = false;
        errorEl.textContent = `動画を作れませんでした（${(e as Error).message}）`;
      }
    } finally {
      abort = null;
      form.inert = false;
      exportBtn.hidden = false;
      cancelBtn.hidden = true;
      progress.hide();
      refresh();
    }
  });

  cancelBtn.addEventListener('click', () => abort?.abort());

  saveBtn.addEventListener('click', async () => {
    if (!result) return;
    const name = `progress-lapse-${todayStamp()}.${result.extension}`;
    const target = result;
    const how = await saveFile(new File([target.blob], name, { type: target.mimeType }));
    // 共有シートを閉じただけなら、まだ保存していない
    if (how !== 'canceled' && result === target) saved = true;
  });

  refresh();
  void detectExportMethod().then((m) => {
    method = m;
    methodEl.textContent =
      m === null
        ? 'この端末のブラウザでは動画を作れません'
        : m === 'mediarecorder'
          ? 'この端末では、動画の長さと同じだけ時間がかかります'
          : '';
    refresh();
  });
}
