const MAX_NAME_LENGTH = 50

// 制御文字(改行・タブ含む)、ゼロ幅・双方向制御文字(表示を入れ替える/隠す用途に使える)
// eslint-disable-next-line no-control-regex
const UNSAFE_CHARS = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g

// URL の name= を、プロジェクト名として使える形に整える。使えなければ undefined
// （呼び出し側は既定の「共有されたプロジェクト」にする）。
// HTML としては解釈しない。画面へは必ず textContent で出すこと。
export function sanitizeSharedName(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined
  const cleaned = raw.replace(UNSAFE_CHARS, '').trim()
  if (cleaned === '') return undefined
  return Array.from(cleaned).slice(0, MAX_NAME_LENGTH).join('').trim()
}
