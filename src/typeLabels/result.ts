export interface TypeLabel {
  readonly line: number
  /** 1 始まり（Monaco の列。UTF-16） */
  readonly col: number
  readonly endCol: number
  readonly type: string
}

// ok 以外は表示を更新しない（前の表示を残す）
export type TypeLabelsResult =
  | { status: 'ok'; labels: readonly TypeLabel[]; partial: boolean }
  | { status: 'syntax_error' }
  | { status: 'unavailable' }
  | { status: 'too_large' }
  | { status: 'timeout' }
  | { status: 'superseded' }

const TYPE_MAX_CHARS = 120
// CSS の content に入れるので、識別子の形だけを通す
const IDENT = '[\\p{L}_][\\p{L}\\p{N}_]*'
// 型名か、「型名(型名,型名)」（タプルの中身）
const TYPE_NAME = new RegExp(`^${IDENT}(\\(${IDENT}(,${IDENT})*\\))?$`, 'u')

function isPositiveInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1
}

function parseLabel(value: unknown): TypeLabel | null {
  if (typeof value !== 'object' || value === null) return null
  const l = value as Record<string, unknown>
  if (!isPositiveInt(l.line) || !isPositiveInt(l.col) || !isPositiveInt(l.endCol) || l.endCol <= l.col) return null
  if (typeof l.type !== 'string' || l.type.length > TYPE_MAX_CHARS || !TYPE_NAME.test(l.type)) return null
  return { line: l.line, col: l.col, endCol: l.endCol, type: l.type }
}

// Worker 由来の値は信頼せず、メインスレッド側でも形を検証する。形の違う項目は捨てる
export function parseTypeLabelsResult(value: unknown): TypeLabelsResult | null {
  if (typeof value !== 'object' || value === null) return null
  const v = value as Record<string, unknown>
  if (v.status === 'syntax_error') return { status: 'syntax_error' }
  if (v.status !== 'ok' || !Array.isArray(v.labels)) return null
  const labels = v.labels.map(parseLabel).filter((l): l is TypeLabel => l !== null)
  return { status: 'ok', labels, partial: v.partial === true }
}
