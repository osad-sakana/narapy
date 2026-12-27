// 実行時エラーのカードに、syntaxAdvice の説明を当てはめる
import { extractErrorSourceLine } from './reservedWord'
import { caseOnlyAdvice, syntaxAdvice } from '../problems/syntaxAdvice'
import type { Advice } from '../problems/syntaxAdvice'

export interface RuntimeError {
  readonly errorType: string
  readonly rawMessage?: string
  readonly line: number | null
  // トレースバック全体
  readonly raw: string
}

const DID_YOU_MEAN = /(?:name|attribute) '(\w+)'.*Did you mean: '(\w+)'/

// トレースバックのキャレットから、エラーの位置（行頭からの文字位置）を求める
function errorColumn(raw: string, source: string, sourceLine: string): number | undefined {
  const rows = raw.split(/\r?\n/)
  const at = rows.map(row => row.trim()).lastIndexOf(sourceLine)
  const caret = rows[at + 1]?.indexOf('^') ?? -1
  if (at < 0 || caret < 0) return undefined
  const indent = source.length - source.trimStart().length
  return caret - rows[at].indexOf(sourceLine) + indent
}

export function runtimeAdvice(error: RuntimeError, lines: readonly string[]): Advice | null {
  const message = error.rawMessage ?? ''
  const meant = message.match(DID_YOU_MEAN)
  if (meant) return caseOnlyAdvice(meant[1], meant[2])

  const source = lines[(error.line ?? 0) - 1]
  const sourceLine = extractErrorSourceLine(error.raw)
  // 別のファイルのエラーは、行番号が実行したコードと合わないので使わない
  if (source === undefined || sourceLine === null || source.trim() !== sourceLine) return null
  return syntaxAdvice({
    errorType: error.errorType,
    msg: message,
    line: error.line ?? 0,
    lines,
    column: errorColumn(error.raw, source, sourceLine),
  })
}
