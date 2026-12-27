export type DiagnosticKind = 'syntax' | 'undefined_name' | 'unused_comparison' | 'call_arguments'

export interface Diagnostic {
  readonly kind: DiagnosticKind
  readonly severity: 'error' | 'warning'
  readonly line: number
  readonly col: number
  readonly endLine: number
  readonly endCol: number
  // syntax のとき
  readonly errorType?: string
  readonly msg?: string
  readonly sourceLine?: string
  // undefined_name のとき
  readonly name?: string
  readonly suggestion?: string | null
  // call_arguments のとき（name も使う）。missing は足りない引数の名前、too_many は受け取れる数と渡した数
  readonly problem?: 'missing' | 'too_many'
  readonly missing?: readonly string[]
  readonly expected?: number
  readonly given?: number
}

// ok 以外は診断を出せない（または出さない）ケース。superseded は後続の要求に置き換わった古い要求で、
// 結果として何も反映しない
export type DiagnoseResult =
  | { status: 'ok'; diagnostics: readonly Diagnostic[] }
  | { status: 'failed' }
  | { status: 'unavailable' }
  | { status: 'too_large' }
  | { status: 'timeout' }
  | { status: 'superseded' }

const KINDS: readonly string[] = ['syntax', 'undefined_name', 'unused_comparison', 'call_arguments']

function isPositiveInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0
}

function parseCallArguments(d: Record<string, unknown>, base: Diagnostic): Diagnostic | null {
  if (typeof d.name !== 'string') return null
  if (d.problem === 'missing') {
    const { missing } = d
    if (!Array.isArray(missing) || missing.length === 0 || !missing.every(m => typeof m === 'string')) return null
    return { ...base, name: d.name, problem: 'missing', missing: missing as string[] }
  }
  if (d.problem === 'too_many' && isCount(d.expected) && isCount(d.given)) {
    return { ...base, name: d.name, problem: 'too_many', expected: d.expected, given: d.given }
  }
  return null
}

function parseDiagnostic(value: unknown): Diagnostic | null {
  if (typeof value !== 'object' || value === null) return null
  const d = value as Record<string, unknown>
  if (typeof d.kind !== 'string' || !KINDS.includes(d.kind)) return null
  if (d.severity !== 'error' && d.severity !== 'warning') return null
  if (!isPositiveInt(d.line) || !isPositiveInt(d.col) || !isPositiveInt(d.endLine) || !isPositiveInt(d.endCol)) return null
  const severity: 'error' | 'warning' = d.severity
  const base = { kind: d.kind as DiagnosticKind, severity,line: d.line, col: d.col, endLine: d.endLine, endCol: d.endCol }
  if (d.kind === 'syntax') {
    if (typeof d.errorType !== 'string' || typeof d.msg !== 'string') return null
    const sourceLine = typeof d.sourceLine === 'string' ? d.sourceLine : undefined
    return { ...base, errorType: d.errorType, msg: d.msg, sourceLine }
  }
  if (d.kind === 'undefined_name') {
    if (typeof d.name !== 'string') return null
    const suggestion = typeof d.suggestion === 'string' ? d.suggestion : null
    return { ...base, name: d.name, suggestion }
  }
  if (d.kind === 'call_arguments') return parseCallArguments(d, base)
  return base
}

// Worker 由来の値は信頼せず、メインスレッド側でも形を検証する
export function parseDiagnoseResult(value: unknown): DiagnoseResult | null {
  if (typeof value !== 'object' || value === null) return null
  const v = value as Record<string, unknown>
  if (v.status === 'failed') return { status: 'failed' }
  if (v.status !== 'ok' || !Array.isArray(v.diagnostics)) return null
  const diagnostics = v.diagnostics.map(parseDiagnostic)
  return diagnostics.every((d): d is Diagnostic => d !== null) ? { status: 'ok', diagnostics } : null
}
