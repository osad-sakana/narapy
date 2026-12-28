// Narapy 規則を有効にするかの保存。既定はオン（オフにした人の選択は残す）。
const STORAGE_KEY = 'narapy-rules-v1'

export function loadRulesOn(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) !== 'off'
  } catch {
    return true
  }
}

export function saveRulesOn(on: boolean): void {
  try {
    localStorage.setItem(STORAGE_KEY, on ? 'on' : 'off')
  } catch { /* 保存できなくても、このセッション中の切り替えは有効 */ }
}
