// 構文のハイライト（チップ・日本語ラベル・名前の下線）を付けるかの保存。既定はオン。
const STORAGE_KEY = 'narapy-syntax-highlight-v1'

export function loadHighlightOn(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) !== 'off'
  } catch {
    return true
  }
}

export function saveHighlightOn(on: boolean): void {
  try {
    localStorage.setItem(STORAGE_KEY, on ? 'on' : 'off')
  } catch { /* 保存できなくても、その場の表示は変えられる */ }
}
