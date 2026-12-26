import { fromStored, toStored } from '../pipeline/align';
import { alignAll } from '../pipeline/autoalign';
import {
  BackupCanceled,
  BackupError,
  createBackup,
  describeRestore,
  type Fillable,
  openBackup,
  restorePhotos,
  type RestoreResult,
} from '../pipeline/backup';
import { todayStamp } from '../pipeline/date';
import { formatMB } from '../pipeline/eta';
import { type Photo, releasePhoto, setManualDate, sortPhotos } from '../pipeline/photos';
import { saveFile } from '../pipeline/save';
import { fromSaved, state } from '../state';
import * as db from '../storage/db';
import { parseExportSettings, saveExportSettings } from '../storage/settings';
import { freshInput } from './fileinput';
import { nextPaint, ProgressView } from './progress';

const byKey = (key: string): Photo | undefined => state.photos.find((p) => p.storeKey === key);

/** 今ある写真の項目（保存用の座標）。画面に出ているのに保存できていない値も「入っている」とみなす。 */
async function currentFields(key: string): Promise<Fillable | undefined> {
  const saved = await db.load(key);
  if (!saved) return undefined;
  const p = byKey(key);
  return {
    manual: saved.manual ?? (p?.manual && toStored(p.manual)),
    manualDate: saved.manualDate ?? (p?.dateSource === 'manual' ? p.date : undefined),
    weight: saved.weight ?? p?.weight,
  };
}

/** 戻した内容を、開いている画面の写真に反映する。 */
async function applyRestored(r: RestoreResult): Promise<void> {
  const fresh: Photo[] = [];
  const show = async (key: string) => {
    // 復元に使ったデータではなく保存したものを読み直す（メモリに写真をためない）
    const saved = await db.load(key).catch(() => undefined);
    if (saved) fresh.push(fromSaved(saved));
  };
  for (const key of r.added) await show(key);
  for (const { key, fields } of r.filled) {
    const p = byKey(key);
    if (!p) {
      await show(key);
      continue;
    }
    if (fields.manual) p.manual = fromStored(fields.manual);
    if (fields.manualDate) setManualDate(p, fields.manualDate);
    if (fields.weight !== undefined) p.weight = fields.weight;
  }
  // 開いている間に保存データだけが消えていた写真は、戻したものと入れ替える
  const replaced = new Set(fresh.map((p) => p.storeKey));
  const keep = state.photos.filter((p) => !p.storeKey || !replaced.has(p.storeKey));
  for (const p of state.photos) if (!keep.includes(p)) releasePhoto(p);
  state.photos = sortPhotos([...keep, ...fresh]);
  alignAll(state.photos);
}

/** 設定画面の「バックアップ」の欄。 */
export function mountBackup(
  root: HTMLElement,
  opts: {
    isBusy: () => boolean;
    setBusy: (busy: boolean) => void;
    /** 設定画面を閉じたら中止する */
    closed: AbortSignal;
    onRestored: (messages: string[]) => void;
  },
): { refresh: () => void; discard: () => void } {
  root.innerHTML = `
    <h2>バックアップ</h2>
    <p>写真と、直した位置・日付、入れた体重、動画の設定を、1つのZIPファイルにまとめます。Safariが保存した写真を消したときや、ホーム画面のアプリに引っ越すときに、元に戻せます。</p>
    <p class="sub">バックアップには体の写真と体重がそのまま入り、暗号化されません。保存先に注意してください。</p>
    <p class="sub" data-unsupported hidden>この環境では写真を保存できないため、バックアップも復元もできません。プライベートブラウズを使っているときは、ふつうのタブで開いてください。</p>
    <button class="btn btn-sub btn-wide" type="button" data-make>バックアップを作る</button>
    <div data-ready hidden>
      <p class="sub" data-info role="status"></p>
      <button class="btn btn-main btn-wide" type="button" data-save>保存</button>
      <p class="sub" data-save-msg role="status"></p>
    </div>
    <label class="btn btn-sub btn-wide" data-restore>バックアップから戻す<input type="file" accept=".zip,application/zip,application/x-zip-compressed" class="visually-hidden" /></label>
    <p class="sub">今ある写真は消えません。すでに入っている位置・日付・体重も変えません。</p>
    <p class="sub" data-msg role="status"></p>
  `;
  const $ = <T extends Element>(sel: string) => root.querySelector<T>(sel)!;
  const makeBtn = $<HTMLButtonElement>('[data-make]');
  const ready = $<HTMLElement>('[data-ready]');
  const info = $<HTMLElement>('[data-info]');
  const saveMsg = $<HTMLElement>('[data-save-msg]');
  const restoreLabel = $<HTMLElement>('[data-restore]');
  const msg = $<HTMLElement>('[data-msg]');
  const progress = new ProgressView();
  msg.before(progress.el);

  let file: File | null = null;
  let working = false;

  const refresh = () => {
    $<HTMLElement>('[data-unsupported]').hidden = state.canSave;
    makeBtn.disabled = working || !state.photos.some((p) => p.storeKey);
    makeBtn.textContent = file ? 'バックアップを作り直す' : 'バックアップを作る';
    ready.hidden = file === null;
    const canRestore = state.canSave && !working;
    restoreLabel.classList.toggle('is-disabled', !canRestore);
    restoreLabel.querySelector('input')!.disabled = !canRestore;
  };

  /** 写真や体重が変わったら、できたバックアップは古いので捨てる */
  const discard = () => {
    file = null;
    saveMsg.textContent = '';
    refresh();
  };

  /** 写真の処理中なら断る。始めたら、終わるまでほかの処理を始めさせない。 */
  const exclusive = async <T>(work: () => Promise<T>): Promise<T | undefined> => {
    if (opts.isBusy()) {
      msg.textContent = '写真の処理が終わってから、もう一度押してください';
      return undefined;
    }
    opts.setBusy(true);
    working = true;
    msg.textContent = '';
    discard();
    try {
      return await work();
    } catch (e) {
      if (e instanceof BackupCanceled) return undefined;
      if (!(e instanceof BackupError)) console.error(e);
      msg.textContent = e instanceof BackupError ? e.message : `処理できませんでした（${(e as Error).message}）`;
      return undefined;
    } finally {
      working = false;
      progress.hide();
      opts.setBusy(false);
      refresh();
    }
  };

  const report = (label: string) => {
    progress.restart();
    return async (done: number, total: number) => {
      progress.set(done, total, `${label} ${done}/${total}`);
      await nextPaint();
    };
  };

  // ---- 作る・保存する ----

  makeBtn.addEventListener('click', () =>
    exclusive(async () => {
      progress.busy('準備中');
      const keys = await db.loadKeys();
      if (!keys) throw new BackupError('保存した写真を読み出せませんでした。アプリを開き直して試してください');
      const r = await createBackup(
        keys, db.load, state.exportSettings, report('バックアップを作成中（閉じると中止）'), opts.closed,
      );
      file = new File([r.blob], `progress-lapse-backup-${todayStamp()}.zip`, { type: 'application/zip' });
      const unsaved = state.photos.filter((p) => !p.storeKey).length;
      info.textContent =
        `バックアップができました。${r.count}枚、${formatMB(file.size)}。下の「保存」を押して、保存先を選んでください` +
        (r.unreadable > 0 ? `。${r.unreadable}枚は読み出せなかったので入っていません` : '') +
        (unsaved > 0 ? `。端末に保存できていない${unsaved}枚は入っていません` : '');
    }),
  );

  // 実機確認済み（iPhone、2026-12-26、写真10枚）：共有シートから「ファイル」に ZIP のまま保存できる。
  // 要実機確認：写真が何百枚もある（数百MBの）ときも保存できること
  $('[data-save]').addEventListener('click', async () => {
    if (!file) return;
    saveMsg.textContent = '';
    const r = await saveFile(file);
    saveMsg.textContent =
      r === 'canceled' ? '保存していません' : '保存先にファイルがあることを確かめてください';
  });

  // ---- 戻す ----

  const restore = async (picked: File) => {
    const text = await exclusive(async () => {
      if (!state.canSave) throw new BackupError('この環境では写真を保存できないため、復元できません');
      progress.busy('ファイルを確認中');
      const backup = await openBackup(picked);
      const wasEmpty = state.photos.length === 0 && (await db.loadKeys())?.length === 0;
      const result = await restorePhotos(
        backup,
        { current: currentFields, add: db.add, fill: db.patch },
        report('復元中（閉じると中止）'),
        opts.closed,
      );
      await applyRestored(result);
      if (wasEmpty && result.added.length > 0) {
        state.exportSettings = parseExportSettings(JSON.stringify(backup.exportSettings ?? null));
        saveExportSettings(state.exportSettings);
      }
      if (result.added.length + result.filled.length > 0) void db.requestPersist();
      return (msg.textContent = describeRestore(result));
    });
    // 閉じて中止したときは、この画面に結果を出せないのでメイン画面に出す
    if (text !== undefined) opts.onRestored(opts.closed.aborted ? [text] : []);
  };

  // 実機確認済み（iPhone、2026-12-26、写真10枚）：保存した ZIP を選んで、ホーム画面のアプリで戻せる。
  // 要実機確認：iCloud Drive にあって未ダウンロードのファイルも読めること
  restoreLabel.addEventListener('click', (e) => {
    if (!opts.isBusy()) return;
    e.preventDefault();
    msg.textContent = '写真の処理が終わってから、もう一度押してください';
  });
  restoreLabel.addEventListener('change', (e) => {
    const input = e.target as HTMLInputElement;
    const picked = input.files?.[0];
    freshInput(input);
    if (picked) void restore(picked);
  });

  refresh();
  return { refresh, discard };
}
