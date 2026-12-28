import { translateErrorMessage } from '../runner/errorTranslator'
import { findErrorReason } from '../runner/errorReasons'
import type { Diagnostic } from './diagnoseResult'
import { describeRule } from '../rules/describeRule'
import { describeRuntime } from '../rules/describeRuntime'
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
}

// マーカーは Markdown を描画しないので、記号は「」で囲む。1 行目が何が、2 行目がどう直すか。
// 原因（reason）は長くなるのでホバーには含めず、問題カードにだけ出す
export function buildDiagnosticMessage(d: Diagnostic): string {
  const { description, hint } = describe(d)
  const message = hint ? `${description}\n${hint}` : description
  return d.kind === 'rule' ? `${RULE_NOTE}\n${message}` : message
}

// 文法エラーと区別できるようにする
const RULE_NOTE = 'Narapy 規則（Python では動きます）'

function describe(d: Diagnostic): Described {
  switch (d.kind) {
    case 'rule':
      return describeRule(d)
    case 'runtime_error':
      return describeRuntime(d)
    case 'syntax':
      return translateErrorMessage(d.errorType ?? 'SyntaxError', d.msg ?? '') ?? FALLBACK_SYNTAX
    case 'undefined_name': {
      const name = d.name ?? ''
      return {
        description: `「${name}」という名前が、まだ定義されていません。`,
        reason: findErrorReason('NameError', `name '${name}' is not defined`) ?? undefined,
        hint: d.suggestion
          ? `「${d.suggestion}」の書き間違いかもしれません。確かめてみてください。`
          : `綴りを見直すか、使う前に「${name} = ...」と書いて定義してみてください。`,
      }
    }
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

const BADGES: Record<Diagnostic['kind'], string> = {
  syntax: '文法',
  undefined_name: '名前',
  unused_comparison: '比較',
  call_arguments: '引数',
  rule: 'Narapy規則違反',
  runtime_error: '実行',
}

function describeForCard(d: Diagnostic): { title: string; reason?: string; hint?: string } {
  const { description, reason, hint } = describe(d)
  if (d.kind !== 'rule') return { title: description, reason, hint }
  return { title: description, reason: `Python では動きますが、Narapy 規則に反しています。${reason ?? ''}`, hint }
}

// 実行ログ上の問題カード用。マーカーと同じ文言・位置を使う
export function toProblemItems(diagnostics: readonly Diagnostic[]): ProblemItem[] {
  return diagnostics.map(d => ({
    severity: d.severity,
    code: d.kind === 'rule' && d.severity === 'warning' ? 'Narapy規則提案' : BADGES[d.kind],
    ...(d.kind === 'rule' ? { isRule: true } : {}),
    ...describeForCard(d),
    line: d.line,
    col: d.col,
    endLine: d.endLine,
    endCol: d.endCol,
  }))
}

function markerSeverity(d: Diagnostic, severities: MarkerSeverities): number {
  if (d.severity === 'error') return severities.error
  return d.kind === 'rule' ? severities.info : severities.warning
}

// monaco を import しない純粋関数にするため、severity は呼び出し側から受け取る
export function toDiagnoseMarkers(diagnostics: readonly Diagnostic[], severities: MarkerSeverities): LintMarker[] {
  return diagnostics.map(d => ({
    severity: markerSeverity(d, severities),
    message: buildDiagnosticMessage(d),
    startLineNumber: d.line,
    startColumn: d.col,
    endLineNumber: d.endLine,
    endColumn: d.endCol,
  }))
}
