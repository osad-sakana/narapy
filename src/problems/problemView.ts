// 問題カード 1 件ぶんの中身。画面の部品ではなく、ただのデータ（DOM に触れない純粋関数）
export interface ProblemItem {
  readonly severity: 'error' | 'warning'
  // カード左上のバッジ（「文法」「名前」など）
  readonly code: string
  // 1 行目が見出し、2 行目以降が直し方
  readonly message: string
  readonly line: number
  readonly col: number
  readonly endLine: number
  readonly endCol: number
}

export interface ProblemView {
  readonly severity: 'error' | 'warning'
  readonly code: string
  readonly title: string
  readonly where: string
  readonly hint: string | undefined
  // 直前の行（空行でなければ）
  readonly previous: { readonly no: number; readonly text: string } | undefined
  readonly line: { readonly no: number; readonly before: string; readonly range: string; readonly after: string }
}

export function splitMessage(message: string): { title: string; hint: string | undefined } {
  const [title = '', ...rest] = message.split('\n')
  const hint = rest.join('\n')
  return { title, hint: hint === '' ? undefined : hint }
}

export function problemView(item: ProblemItem, lines: readonly string[]): ProblemView {
  const index = item.line - 1
  const text = lines[index] ?? ''
  const before = text.slice(0, item.col - 1)
  const range = item.endLine === item.line ? text.slice(item.col - 1, item.endCol - 1) : text.slice(item.col - 1)
  const after = text.slice(before.length + range.length)
  const previous = lines[index - 1]
  const { title, hint } = splitMessage(item.message)
  return {
    severity: item.severity,
    code: item.code,
    title,
    where: `${item.line}行目 ${item.col}列`,
    hint,
    previous: previous !== undefined && previous.trim() !== '' ? { no: item.line - 1, text: previous } : undefined,
    line: { no: item.line, before, range, after },
  }
}
