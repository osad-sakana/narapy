// 実行前の診断が見つけた原因を、実行時エラーの説明にも使う
import type { ProblemItem } from '../problems/problemView'

export interface RunHints {
  // 診断したコード。実行したコードと違えば、行番号がずれるので使わない
  readonly code: string
  readonly items: readonly ProblemItem[]
}

export function keepRunHints(code: string, problems: readonly ProblemItem[]): RunHints {
  return { code, items: problems.filter(p => p.runtimeMatch !== undefined) }
}

export function findRunHint(hints: RunHints, code: string, message: string): ProblemItem | undefined {
  if (hints.code !== code) return undefined
  return hints.items.find(item => message.includes(item.runtimeMatch ?? ''))
}
