// () の付け忘れ警告（波線・カード・実行ログ）を出すかの保存。既定はオン。
const STORAGE_KEY = 'narapy-missing-call-warning-v1'

export function loadMissingCallOn(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) !== 'off'
  } catch {
    return true
  }
}

export function saveMissingCallOn(on: boolean): void {
  try {
    localStorage.setItem(STORAGE_KEY, on ? 'on' : 'off')
  } catch { /* 保存できなくても、このセッション中の切り替えは有効 */ }
}
