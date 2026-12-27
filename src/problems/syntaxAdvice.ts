// エラーの行のソースを見て、Python のメッセージより具体的な説明を作る（DOM に触れない純粋関数）。
// 入力中の診断と実行時のエラー表示の両方が使う
import { stripStringsAndComments } from '../runner/reservedWord'
import type { ProblemItem } from './problemView'
import { indentAdvice } from './indentAdvice'

export interface Advice {
  readonly description: string
  readonly reason?: string
  readonly hint?: string
  readonly reference?: ProblemItem['reference']
  readonly showIndent?: boolean
  readonly fix?: ProblemItem['fix']
}

export interface SyntaxErrorInfo {
  readonly errorType: string
  readonly msg: string
  // 1 始まり
  readonly line: number
  readonly lines: readonly string[]
  // エラーの位置（行頭からの文字位置）。分からなければ省く
  readonly column?: number
}

const CASE_REASON = 'Python は大文字と小文字を別の文字として区別します。'

// 大文字・小文字だけが違うときの説明。それ以外は null
export function caseOnlyAdvice(written: string, correct: string | null | undefined): Advice | null {
  if (!correct || written === correct || written.toLowerCase() !== correct.toLowerCase()) return null
  const letters = [...written]
    .map((ch, i) => (ch === correct[i] ? null : `${ch} → ${correct[i]}`))
    .filter((pair): pair is string => pair !== null)
  return {
    description: `「${written}」は、大文字と小文字が違います。`,
    reason: CASE_REASON,
    hint: `「${correct}」と書きます（${[...new Set(letters)].join('、')}）。`,
  }
}

// 行の始めに書く予約語
const STATEMENT_KEYWORDS = new Set([
  'if', 'elif', 'else', 'for', 'while', 'def', 'class', 'try', 'except', 'finally', 'with', 'import', 'from', 'return',
])

function capitalizedKeyword(info: SyntaxErrorInfo, code: string): Advice | null {
  // 後ろに空白か : が続くときだけ（For(x) のような呼び出しは対象外）
  const written = code.match(/^\s*([A-Za-z]+)(?=\s|:)/)?.[1]
  if (!written || info.errorType !== 'SyntaxError') return null
  const keyword = written.toLowerCase()
  return STATEMENT_KEYWORDS.has(keyword) ? caseOnlyAdvice(written, keyword) : null
}

// 文の始めの語を名指しできる予約語
const BLOCK_KEYWORDS = new Set(['if', 'elif', 'else', 'for', 'while', 'def', 'class', 'try', 'except', 'finally', 'with', 'async'])

function missingColon(info: SyntaxErrorInfo, source: string, code: string): Advice {
  if (/^\s*else\s+if\b/.test(code)) {
    return {
      description: '「else if」という書き方はできません。',
      reason: 'Python では「そうでなくて、もし」を「elif」の 1 語で書きます。',
      hint: '「else if」を「elif」に書き換えます。',
    }
  }
  const first = code.trim().match(/^[a-z]+/)?.[0]
  const subject = first && BLOCK_KEYWORDS.has(first) ? `「${first}」の行` : '行'
  const end = code.trimEnd().length
  // エラーの位置が行の途中なら、最後に : を足しても直らない
  const fixable = info.column === undefined ? !code.trimEnd().endsWith(':') : info.column >= end
  return {
    description: `${subject}の最後に「:」がありません。`,
    hint: `${subject}の最後に「:」を足します。`,
    fix: fixable ? { text: `${source.slice(0, end)}:${source.slice(end)}`, start: end, end: end + 1 } : undefined,
  }
}

export function syntaxAdvice(info: SyntaxErrorInfo): Advice | null {
  const source = info.lines[info.line - 1]
  if (source === undefined) return null
  const code = stripStringsAndComments(source)
  const msg = info.msg.trim()
  if (msg === 'invalid syntax') return capitalizedKeyword(info, code)
  if (msg === "expected ':'") return missingColon(info, source, code)
  return indentAdvice(info)
}
