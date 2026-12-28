import type { ProblemItem } from '../problems/problemView'

// 実行ボタンを無効にする理由。止める問題がなければ null
export function runBlockedReason(items: readonly ProblemItem[]): string | null {
  const errors = items.filter(item => item.severity === 'error')
  if (errors.length === 0) return null
  return errors.every(item => item.isRule)
    ? 'Narapy 規則の違反があるため実行できません。実行ログの上のカードを見て直してください'
    : 'エラーが残っているため実行できません。実行ログの上のカードを見て直してください'
}
