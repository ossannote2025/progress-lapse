/**
 * file input を新しい要素に取り替える。
 * input.value = '' で空にして使い回すと、iPhone Safari で写真が入らないことがあったため、
 * 選ぶたびに新しい input にする（同じファイルを選び直しても change が起きる）。
 */
export function freshInput(old: HTMLInputElement): void {
  const input = old.cloneNode() as HTMLInputElement;
  input.value = '';
  old.replaceWith(input);
}
