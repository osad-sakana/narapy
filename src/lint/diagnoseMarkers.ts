import { translateErrorMessage } from '../runner/errorTranslator'
import { findErrorReason } from '../runner/errorReasons'
import type { Diagnostic } from './diagnoseResult'
import type { LintMarker } from './markers'
import type { ProblemItem } from '../problems/problemView'

export interface MarkerSeverities {
  readonly error: number
  readonly warning: number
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
  return hint ? `${description}\n${hint}` : description
}

function describe(d: Diagnostic): Described {
  switch (d.kind) {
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
    case 'unused_comparison':
      return {
        description: 'この比較の結果が、どこにも使われていません。',
        reason: '「==」は2つの値が等しいか調べるだけで、結果を使わないと何も起きません。',
        hint: '値を入れたいときは「=」と書きます（例: a = 2）。',
      }
  }
}

const BADGES: Record<Diagnostic['kind'], string> = {
  syntax: '文法',
  undefined_name: '名前',
  unused_comparison: '比較',
}

function describeForCard(d: Diagnostic): { title: string; reason?: string; hint?: string } {
  const { description, reason, hint } = describe(d)
  return { title: description, reason, hint }
}

// 実行ログ上の問題カード用。マーカーと同じ文言・位置を使う
export function toProblemItems(diagnostics: readonly Diagnostic[]): ProblemItem[] {
  return diagnostics.map(d => ({
    severity: d.severity,
    code: BADGES[d.kind],
    ...describeForCard(d),
    line: d.line,
    col: d.col,
    endLine: d.endLine,
    endCol: d.endCol,
  }))
}

// monaco を import しない純粋関数にするため、severity は呼び出し側から受け取る
export function toDiagnoseMarkers(diagnostics: readonly Diagnostic[], severities: MarkerSeverities): LintMarker[] {
  return diagnostics.map(d => ({
    severity: d.severity === 'error' ? severities.error : severities.warning,
    message: buildDiagnosticMessage(d),
    startLineNumber: d.line,
    startColumn: d.col,
    endLineNumber: d.endLine,
    endColumn: d.endCol,
  }))
}
