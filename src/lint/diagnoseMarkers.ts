import { translateErrorMessage } from '../runner/errorTranslator'
import type { Diagnostic } from './diagnoseResult'
import type { LintMarker } from './markers'

export interface MarkerSeverities {
  readonly error: number
  readonly warning: number
}

const FALLBACK_SYNTAX = {
  description: '文法エラーがあります。',
  hint: '直前の行も含めて、書き方を見直してください。',
}

// マーカーは Markdown を描画しないので、記号は「」で囲む。1 行目が何が、2 行目がどう直すか
export function buildDiagnosticMessage(d: Diagnostic): string {
  const { description, hint } = describe(d)
  return hint ? `${description}\n${hint}` : description
}

function describe(d: Diagnostic): { description: string; hint?: string } {
  switch (d.kind) {
    case 'syntax':
      return translateErrorMessage(d.errorType ?? 'SyntaxError', d.msg ?? '') ?? FALLBACK_SYNTAX
    case 'undefined_name': {
      const name = d.name ?? ''
      return {
        description: `「${name}」という名前は定義されていません。`,
        hint: d.suggestion
          ? `もしかして「${d.suggestion}」の書き間違いではありませんか？`
          : `綴りを見直すか、使う前に「${name} = ...」と書いて定義してください。`,
      }
    }
    case 'unused_comparison':
      return {
        description: 'この比較の結果が使われていません。',
        hint: '値を入れたいときは「=」と書きます（例: a = 2）。「==」は比べるだけで、変数は変わりません。',
      }
  }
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
