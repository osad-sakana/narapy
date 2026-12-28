// 問題カード 1 件ぶんの中身。画面の部品ではなく、ただのデータ（DOM に触れない純粋関数）
export interface ProblemItem {
  readonly severity: 'error' | 'warning'
  // カード左上のバッジ（「文法」「名前」など）
  readonly code: string
  // 何が起きたか
  readonly title: string
  // なぜそうなるか（無ければ省く）
  readonly reason?: string
  // どう直すか
  readonly hint?: string
  readonly line: number
  readonly col: number
  readonly endLine: number
  readonly endCol: number
  // false なら「N列」を出さない（実行時エラーは列が分からない）
  readonly columnKnown?: boolean
  // true なら、カードに「この警告を表示しない」ボタンを付ける
  readonly dismissable?: boolean
  // true なら Narapy 規則。severity が warning のものは提案として青で出す
  readonly isRule?: boolean
}

export interface ProblemView {
  readonly severity: 'error' | 'warning'
  readonly code: string
  // カードの色。error=赤（実行できない）/ warning=黄 / info=青（提案）
  readonly tone: 'error' | 'warning' | 'info'
  readonly title: string
  readonly where: string
  // エラーの行のソースが分かるか（分からなければ抜粋を出さない）
  readonly hasSource: boolean
  readonly reason: string | undefined
  readonly hint: string | undefined
  // 直前の行（空行でなければ）
  readonly previous: { readonly no: number; readonly text: string } | undefined
  readonly line: { readonly no: number; readonly before: string; readonly range: string; readonly after: string }
}

export function problemView(item: ProblemItem, lines: readonly string[]): ProblemView {
  const index = item.line - 1
  const text = lines[index] ?? ''
  const before = text.slice(0, item.col - 1)
  const range = item.endLine === item.line ? text.slice(item.col - 1, item.endCol - 1) : text.slice(item.col - 1)
  const after = text.slice(before.length + range.length)
  const previous = lines[index - 1]
  return {
    severity: item.severity,
    code: item.code,
    tone: item.isRule && item.severity === 'warning' ? 'info' : item.severity,
    title: item.title,
    where: item.line < 1 ? '' : item.columnKnown === false ? `${item.line}行目` : `${item.line}行目 ${item.col}列`,
    hasSource: lines[index] !== undefined,
    reason: item.reason,
    hint: item.hint,
    previous: previous !== undefined && previous.trim() !== '' ? { no: item.line - 1, text: previous } : undefined,
    line: { no: item.line, before, range, after },
  }
}
