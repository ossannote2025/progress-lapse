/** ホーム画面に追加して使うための処理。 */

/** ホーム画面のアイコンから開いているか。 */
export function isStandalone(): boolean {
  return (
    matchMedia('(display-mode: standalone)').matches ||
    // 古い iOS の Safari だけにある値
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

/**
 * アプリ本体を端末に保存し、オフラインでも開けるようにする（sw.js）。
 * 使えない環境では何もしない（これまでどおり、毎回通信して開く）。
 *
 * 実機確認済み（iPhone、2026-12-23）：機内モードでも、ホーム画面から開ける。
 * 実機確認済み（iPhone、2026-12-23）：新しい版を公開したあと、開き直すと新しい版になる。
 */
export function registerServiceWorker(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  navigator.serviceWorker
    .register(`${import.meta.env.BASE_URL}sw.js`)
    .catch((e) => console.warn('オフライン用の保存を使えません', e));
}
