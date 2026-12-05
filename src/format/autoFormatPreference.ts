// 実行時に自動で整形するかの保存。コードを書き換える機能なので、既定はオフ。
const STORAGE_KEY = 'narapy-auto-format-v1'

export function loadAutoFormatOn(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'on'
  } catch {
    return false
  }
}

export function saveAutoFormatOn(on: boolean): void {
  try {
    localStorage.setItem(STORAGE_KEY, on ? 'on' : 'off')
  } catch { /* 保存できなくても、このセッション中の切り替えは有効 */ }
}
