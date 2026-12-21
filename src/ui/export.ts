import { formatDate } from '../pipeline/date';
import {
  detectExportMethod,
  type ExportItem,
  type ExportMethod,
  type ExportResult,
  ExportCanceled,
  exportVideo,
  makeTimeline,
  saveVideo,
} from '../pipeline/encode';
import { type Photo, photoAspect, photoStatus } from '../pipeline/photos';
import { formatDuration } from '../pipeline/timeline';
import { state } from '../state';

/** 動画に入れる写真。読めなかった写真は入れない。人が見つからない写真は設定しだい。 */
function exportablePhotos(includeNoPerson: boolean): Photo[] {
  return state.photos.filter((p) => {
    const s = photoStatus(p);
    if (s === 'error' || s === 'pending' || !p.align || !photoAspect(p)) return false;
    if (s === 'none' && !includeNoPerson) return false;
    return true;
  });
}

function toItem(p: Photo): ExportItem {
  return {
    file: p.file,
    transform: p.align!.transform,
    aspect: photoAspect(p)!,
    dateLabel: formatDate(p.date),
  };
}

const METHOD_LABEL: Record<ExportMethod, string> = {
  webcodecs: 'H.264（WebCodecs）',
  mediarecorder: 'MediaRecorder（実時間で録画）',
};

function todayStamp(): string {
  const d = new Date();
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
}

/** 「書き出す」画面。 */
export function mountExport(root: HTMLElement, opts: { onBack: () => void }): () => void {
  const s = state.exportSettings;
  let method: ExportMethod | null = null;
  let abort: AbortController | null = null;
  let result: ExportResult | null = null;
  let videoUrl: string | null = null;

  root.innerHTML = `
    <div class="toolbar">
      <span class="mono summary" data-summary></span>
      <div class="actions">
        <button class="btn btn-sm" type="button" data-back>戻る</button>
      </div>
    </div>
    <form class="settings" data-settings>
      <label class="row">
        <span>表示時間</span>
        <input type="range" name="frameDuration" min="0.1" max="2" step="0.1" />
        <output class="mono" data-out="frameDuration"></output>
      </label>
      <label class="row">
        <span>クロスフェード</span>
        <input type="range" name="fade" min="0" max="1" step="0.1" />
        <output class="mono" data-out="fade"></output>
      </label>
      <label class="row">
        <span>最初と最後</span>
        <input type="range" name="endHold" min="0.4" max="3" step="0.2" />
        <output class="mono" data-out="endHold"></output>
      </label>
      <label class="row check">
        <span>日付を入れる</span>
        <input type="checkbox" name="showDate" />
      </label>
      <label class="row check">
        <span>人が見つからない写真も入れる</span>
        <input type="checkbox" name="includeNoPerson" />
      </label>
    </form>
    <p class="mono note" data-method></p>
    <div class="progress" data-progress hidden>
      <progress max="1" value="0"></progress>
      <span class="mono" data-progress-text></span>
    </div>
    <div class="result" data-result hidden>
      <video playsinline controls muted loop data-video></video>
      <p class="mono note" data-result-info></p>
    </div>
    <p class="mono note error" data-error hidden></p>
    <div class="next">
      <button class="btn" type="button" data-cancel hidden>中止</button>
      <button class="btn" type="button" data-save hidden>保存</button>
      <button class="btn" type="button" data-export>書き出す</button>
    </div>
  `;

  const $ = <T extends Element>(sel: string) => root.querySelector<T>(sel)!;
  const form = $<HTMLFormElement>('[data-settings]');
  const summary = $<HTMLElement>('[data-summary]');
  const methodEl = $<HTMLElement>('[data-method]');
  const progressBox = $<HTMLElement>('[data-progress]');
  const progressBar = progressBox.querySelector('progress')!;
  const progressText = $<HTMLElement>('[data-progress-text]');
  const resultBox = $<HTMLElement>('[data-result]');
  const video = $<HTMLVideoElement>('[data-video]');
  const resultInfo = $<HTMLElement>('[data-result-info]');
  const errorEl = $<HTMLElement>('[data-error]');
  const exportBtn = $<HTMLButtonElement>('[data-export]');
  const cancelBtn = $<HTMLButtonElement>('[data-cancel]');
  const saveBtn = $<HTMLButtonElement>('[data-save]');

  const input = (name: string) => form.elements.namedItem(name) as HTMLInputElement;
  input('frameDuration').value = String(s.frameDuration);
  input('fade').value = String(s.fade);
  input('endHold').value = String(s.endHold);
  input('showDate').checked = s.showDate;
  input('includeNoPerson').checked = s.includeNoPerson;

  const clearResult = () => {
    if (videoUrl) URL.revokeObjectURL(videoUrl);
    videoUrl = null;
    result = null;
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
    s.includeNoPerson = input('includeNoPerson').checked;
    for (const k of ['frameDuration', 'fade', 'endHold'] as const) {
      $<HTMLOutputElement>(`[data-out="${k}"]`).textContent = `${s[k].toFixed(1)}秒`;
    }
    const photos = exportablePhotos(s.includeNoPerson);
    const pending = state.photos.some((p) => photoStatus(p) === 'pending');
    const tl = makeTimeline(photos.length, s);
    summary.textContent = photos.length
      ? `${photos.length}枚  ${formatDuration(tl.duration)}`
      : '書き出せる写真がありません';
    exportBtn.disabled = photos.length === 0 || pending || method === null || abort !== null;
    if (pending) {
      errorEl.hidden = false;
      errorEl.textContent = '「合わせる」がまだ終わっていない写真があります';
    }
  };

  form.addEventListener('input', () => {
    clearResult();
    refresh();
  });

  $<HTMLButtonElement>('[data-back]').addEventListener('click', () => {
    abort?.abort();
    opts.onBack();
  });

  exportBtn.addEventListener('click', async () => {
    if (!method) return;
    const photos = exportablePhotos(s.includeNoPerson);
    clearResult();
    errorEl.hidden = true;
    abort = new AbortController();
    form.inert = true;
    exportBtn.hidden = true;
    cancelBtn.hidden = false;
    progressBox.hidden = false;
    progressBar.value = 0;
    progressText.textContent = '準備中';
    try {
      result = await exportVideo(photos.map(toItem), s, method, {
        signal: abort.signal,
        onProgress: (done, total) => {
          progressBar.value = done / total;
          progressText.textContent = `${Math.floor((done / total) * 100)}%  ${done}/${total}`;
        },
      });
      videoUrl = URL.createObjectURL(result.blob);
      video.src = videoUrl;
      resultBox.hidden = false;
      saveBtn.hidden = false;
      const mb = (result.blob.size / 1024 / 1024).toFixed(1);
      resultInfo.textContent = `${formatDuration(result.duration)}  ${mb}MB  ${result.extension.toUpperCase()}`;
    } catch (e) {
      if (!(e instanceof ExportCanceled)) {
        console.error(e);
        errorEl.hidden = false;
        errorEl.textContent = `書き出しに失敗しました（${(e as Error).message}）`;
      }
    } finally {
      abort = null;
      form.inert = false;
      exportBtn.hidden = false;
      cancelBtn.hidden = true;
      progressBox.hidden = true;
      refresh();
    }
  });

  cancelBtn.addEventListener('click', () => abort?.abort());

  saveBtn.addEventListener('click', async () => {
    if (!result) return;
    await saveVideo(result, `progress-lapse-${todayStamp()}`);
  });

  refresh();
  methodEl.textContent = '書き出し方法を確認中';
  void detectExportMethod().then((m) => {
    method = m;
    methodEl.textContent = m
      ? `書き出し方法：${METHOD_LABEL[m]}  1080×1920  30fps`
      : 'この端末のブラウザでは動画を書き出せません';
    refresh();
  });

  return () => {
    abort?.abort();
    if (videoUrl) URL.revokeObjectURL(videoUrl);
  };
}
