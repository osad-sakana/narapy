// エディタ上部の歯車ボタンから、設定のダイアログを開く。閉じる操作（× と Esc）は <dialog> の標準の動き
export function initEditorSettingsDialog(root: Document = document): void {
  const button = root.getElementById('editorSettingsBtn')
  const dialog = root.getElementById('editorSettings') as HTMLDialogElement | null
  if (!button || !dialog) return
  button.addEventListener('click', () => dialog.showModal())
  // 背景（ダイアログの外側）を押したら閉じる。中身の上のクリックは target が子要素になる
  dialog.addEventListener('click', event => {
    if (event.target === dialog) dialog.close()
  })
}
