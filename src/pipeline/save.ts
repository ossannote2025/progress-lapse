/**
 * 作った動画や撮った写真を保存する。iPhone では共有シート（「ビデオを保存」「画像を保存」）、
 * 使えない環境ではダウンロード。ボタンを押した直後に呼ぶこと（共有シートはユーザー操作が必要）。
 * 実機確認済み（iPhone、2026-12-23）：共有シートに「ビデオを保存」が出る。
 * 実機確認済み（iPhone、2026-12-24）：撮った写真で「画像を保存」が出る。
 */
export async function saveFile(file: File): Promise<'shared' | 'downloaded' | 'canceled'> {
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return 'shared';
    } catch (e) {
      if ((e as DOMException).name === 'AbortError') return 'canceled';
      // 共有に失敗したらダウンロードにする
    }
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return 'downloaded';
}
