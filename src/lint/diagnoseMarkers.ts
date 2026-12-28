import { translateErrorMessage } from '../runner/errorTranslator'
import { findErrorReason } from '../runner/errorReasons'
import { findMissingDefSpace } from '../runner/missingDefSpace'
import type { Diagnostic } from './diagnoseResult'
import { describeRule } from '../rules/describeRule'
import { describeRuntime } from '../rules/describeRuntime'
import { caseOnlyAdvice, syntaxAdvice } from '../problems/syntaxAdvice'
import { describeMisplacedDef } from './describeMisplacedDef'
import type { LintMarker } from './markers'
import type { ProblemItem } from '../problems/problemView'

export interface MarkerSeverities {
  readonly error: number
  readonly warning: number
  // Narapy 規則の提案
  readonly info: number
}

const FALLBACK_SYNTAX: Described = {
  description: '書き方に、Python が読み取れない所があります。',
  hint: '直前の行も含めて、書き方を見直してみてください。',
}

interface Described {
  description: string
  reason?: string
  hint?: string
  reference?: number
  showIndent?: boolean
  runtimeMatch?: string
  fix?: ProblemItem['fix']
}

// マーカーは Markdown を描画しないので、記号は「」で囲む。1 行目が何が、2 行目がどう直すか。
// 原因（reason）は長くなるのでホバーには含めず、問題カードにだけ出す
export function buildDiagnosticMessage(d: Diagnostic, lines: readonly string[] = []): string {
  const { description, hint } = describe(d, lines)
  // ホバーにもカードと同じく、エラー名を先頭に付ける（確実なエラーは本文に名前が無い）
  const title = d.kind === 'runtime_error' ? `${d.errorType}: ${description}` : description
  const message = hint ? `${title}\n${hint}` : title
  return d.kind === 'rule' ? `${RULE_NOTE}\n${message}` : message
}

// 文法エラーと区別できるようにする
const RULE_NOTE = 'Narapy 規則（Python では動きます）'

function describeSyntax(d: Diagnostic, lines: readonly string[]): Described {
  const errorType = d.errorType ?? 'SyntaxError'
  const msg = d.msg ?? ''
  const translated = translateErrorMessage(errorType, msg, d.sourceLine) ?? FALLBACK_SYNTAX
  const advice = syntaxAdvice({ errorType, msg, line: d.line, lines, column: d.col - 1 })
  return advice ? { ...translated, ...advice } : translated
}

function describe(d: Diagnostic, lines: readonly string[]): Described {
  switch (d.kind) {
    case 'rule':
      return describeRule(d)
    case 'runtime_error':
      return describeRuntime(d)
    case 'syntax':
      return describeSyntax(d, lines)
    case 'undefined_name': {
      const name = d.name ?? ''
      const caseOnly = caseOnlyAdvice(name, d.suggestion)
      if (caseOnly) return caseOnly
      return {
        description: `「${name}」という名前が、まだ定義されていません。`,
        reason: findErrorReason('NameError', `name '${name}' is not defined`) ?? undefined,
        hint: d.suggestion
          ? `「${d.suggestion}」の書き間違いかもしれません。確かめてみてください。`
          : `綴りを見直すか、使う前に「${name} = ...」と書いて定義してみてください。`,
      }
    }
    case 'misplaced_def':
      return describeMisplacedDef(d)
    case 'call_arguments':
      return describeCallArguments(d)
    case 'unused_comparison':
      return {
        description: 'この比較の結果が、どこにも使われていません。',
        reason: '「==」は2つの値が等しいか調べるだけで、結果を使わないと何も起きません。',
        hint: '値を入れたいときは「=」と書きます（例: a = 2）。',
      }
  }
}

function describeCallArguments(d: Diagnostic): Described {
  const name = d.name ?? ''
  const reason = 'def の () に書いた引数は、初期値（= で書く値）がなければ、呼び出すときに必ず渡す決まりです。'
  if (d.problem === 'too_many') {
    const expected = d.expected ?? 0
    const accepts = expected === 0 ? '引数を受け取りません' : `引数を ${expected} 個までしか受け取れません`
    return {
      description: `関数「${name}」は${accepts}が、${d.given ?? 0} 個渡しています。`,
      reason: '関数が受け取る引数は、def の () の中に書いた分だけです。',
      hint: '渡す引数を減らすか、def の () に引数を足してください。',
    }
  }
  const missing = (d.missing ?? []).map(m => `「${m}」`).join('')
  return {
    description: `関数「${name}」の呼び出しに、引数${missing}が足りません。`,
    reason,
    hint: `「${name}(...)」のかっこの中に、${missing}に渡す値を書いてください。`,
  }
}

// Python が指すのは行末のコロンなどなので、def のスペース忘れは書き間違えた部分を指し直す
// : 忘れは、コメントがあるとコメントを指されるので、コードの末尾を指し直す
function spanOf(d: Diagnostic, lines: readonly string[]): Pick<Diagnostic, 'line' | 'col' | 'endLine' | 'endCol'> {
  const { line, col, endLine, endCol } = d
  const { fix, showIndent } = d.kind === 'syntax' ? describe(d, lines) : { fix: undefined, showIndent: false }
  if (fix) return { line, col: fix.start, endLine: line, endCol: fix.start + 1 }
  // 字下げのエラーは行末などを指されるので、行頭の空白を指し直す
  if (showIndent) {
    const width = lines[line - 1]?.match(/^[ \t]*/)?.[0].length ?? 0
    return { line, col: 1, endLine: line, endCol: Math.max(width, 1) + 1 }
  }
  const found = d.sourceLine === undefined ? null : findMissingDefSpace(d.msg ?? '', d.sourceLine)
  return found ? { line, col: found.start + 1, endLine: line, endCol: found.end + 1 } : { line, col, endLine, endCol }
}

// Python で実行したときのエラー名。警告と Narapy 規則には付けない
function errorTypeOf(d: Diagnostic): string | undefined {
  if (d.severity !== 'error' || d.kind === 'rule') return undefined
  switch (d.kind) {
    case 'syntax':
      return d.errorType ?? 'SyntaxError'
    case 'runtime_error':
      return d.errorType
    case 'undefined_name':
      return 'NameError'
    case 'call_arguments':
      return 'TypeError'
    default:
      return undefined
  }
}

function describeForCard(d: Diagnostic, lines: readonly string[]): Omit<Described, 'description'> & { title: string } {
  const { description, ...rest } = describe(d, lines)
  if (d.kind !== 'rule') return { title: description, ...rest }
  return { title: description, ...rest, reason: `Python では動きますが、Narapy 規則に反しています。${rest.reason ?? ''}` }
}

// 実行ログ上の問題カード用。マーカーと同じ文言・位置を使う
export function toProblemItems(diagnostics: readonly Diagnostic[], lines: readonly string[] = []): ProblemItem[] {
  return diagnostics.map(d => ({
    severity: d.severity,
    errorType: errorTypeOf(d),
    ...(d.kind === 'rule' ? { isRule: true } : {}),
    ...(d.kind === 'runtime_error' ? { beforeRun: true } : {}),
    ...describeForCard(d, lines),
    ...spanOf(d, lines),
  }))
}

function markerSeverity(d: Diagnostic, severities: MarkerSeverities): number {
  if (d.severity === 'error') return severities.error
  return d.kind === 'rule' ? severities.info : severities.warning
}

// monaco を import しない純粋関数にするため、severity は呼び出し側から受け取る
export function toDiagnoseMarkers(
  diagnostics: readonly Diagnostic[],
  severities: MarkerSeverities,
  lines: readonly string[] = [],
): LintMarker[] {
  return diagnostics.map(d => {
    const span = spanOf(d, lines)
    return {
      severity: markerSeverity(d, severities),
      message: buildDiagnosticMessage(d, lines),
      startLineNumber: span.line,
      startColumn: span.col,
      endLineNumber: span.endLine,
      endColumn: span.endCol,
    }
  })
}
