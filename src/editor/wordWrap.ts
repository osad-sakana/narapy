// 長い行を折り返すかの保存。既定はオフ（横スクロール）。
const STORAGE_KEY = 'narapy-word-wrap-v1'

export function loadWordWrapOn(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'on'
  } catch {
    return false
  }
}

export function saveWordWrapOn(on: boolean): void {
  try {
    localStorage.setItem(STORAGE_KEY, on ? 'on' : 'off')
  } catch { /* 保存できなくても、その場の表示は変えられる */ }
}

export function wordWrapOption(on: boolean): 'on' | 'off' {
  return on ? 'on' : 'off'
}
