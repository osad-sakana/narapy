export type NameMarkKind = 'mutable' | 'function' | 'module' | 'param'

export interface NameMark {
  readonly line: number
  /** 1 始まり（Monaco の列。UTF-16） */
  readonly col: number
  readonly endCol: number
  readonly kind: NameMarkKind
}

// ok 以外は印を更新しない（前の印を残す）。superseded は後続の要求に置き換わった古い要求
export type NameMarksResult =
  | { status: 'ok'; marks: readonly NameMark[] }
  | { status: 'syntax_error' }
  | { status: 'unavailable' }
  | { status: 'too_large' }
  | { status: 'timeout' }
  | { status: 'superseded' }

function isPositiveInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1
}

function parseMark(value: unknown): NameMark | null {
  if (typeof value !== 'object' || value === null) return null
  const m = value as Record<string, unknown>
  if (m.kind !== 'mutable' && m.kind !== 'function' && m.kind !== 'module' && m.kind !== 'param') return null
  if (!isPositiveInt(m.line) || !isPositiveInt(m.col) || !isPositiveInt(m.endCol) || m.endCol <= m.col) return null
  return { line: m.line, col: m.col, endCol: m.endCol, kind: m.kind }
}

// Worker 由来の値は信頼せず、メインスレッド側でも形を検証する
export function parseNameMarksResult(value: unknown): NameMarksResult | null {
  if (typeof value !== 'object' || value === null) return null
  const v = value as Record<string, unknown>
  if (v.status === 'syntax_error') return { status: 'syntax_error' }
  if (v.status !== 'ok' || !Array.isArray(v.marks)) return null
  const marks = v.marks.map(parseMark)
  return marks.every((m): m is NameMark => m !== null) ? { status: 'ok', marks } : null
}
