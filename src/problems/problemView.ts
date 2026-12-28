// 問題カード 1 件ぶんの中身。画面の部品ではなく、ただのデータ（DOM に触れない純粋関数）
export interface ProblemItem {
  readonly severity: 'error' | 'warning'
  // 見出しの先頭に赤字で出す Python のエラー名（警告や Narapy 規則には無い）
  readonly errorType?: string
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
  // 抜粋に一緒に出す行（そろえる相手の行など）
  readonly reference?: number
  // true なら、抜粋の行頭の空白を記号で見せる
  readonly showIndent?: boolean
  // 直した後の行。start〜end（文字位置）が足した部分
  readonly fix?: { readonly text: string; readonly start: number; readonly end: number }
  // 実行時エラーのメッセージがこれを含めば、このカードと同じ原因
  readonly runtimeMatch?: string
  // true なら、カードに「この警告を表示しない」ボタンを付ける
  readonly dismissable?: boolean
  // true なら Narapy 規則。severity が warning のものは提案として青で出す
  readonly isRule?: boolean
}

export type BadgeLabel = 'エラー' | '警告' | 'Narapy規則違反' | 'Narapy規則提案'

export function badgeLabel(item: Pick<ProblemItem, 'severity' | 'isRule'>): BadgeLabel {
  if (item.isRule) return item.severity === 'error' ? 'Narapy規則違反' : 'Narapy規則提案'
  return item.severity === 'error' ? 'エラー' : '警告'
}

// 規則の説明は「なぜその約束があるか」で、エラーの原因ではない
export function reasonLabel(badge: BadgeLabel): '原因' | '理由' {
  return badge.startsWith('Narapy') ? '理由' : '原因'
}

export interface ProblemView {
  readonly severity: 'error' | 'warning'
  // カード左上のバッジ
  readonly badge: BadgeLabel
  readonly errorType: string | undefined
  // カードの色。error=赤（実行できない）/ warning=黄 / info=青（提案）
  readonly tone: 'error' | 'warning' | 'info'
  readonly title: string
  readonly where: string
  // エラーの行のソースが分かるか（分からなければ抜粋を出さない）
  readonly hasSource: boolean
  readonly reason: string | undefined
  readonly hint: string | undefined
  // 直前の行より前にある、そろえる相手の行。gap は間の行を省いたか
  readonly reference: { readonly no: number; readonly text: string; readonly gap: boolean } | undefined
  readonly fix: { readonly before: string; readonly added: string; readonly after: string } | undefined
  // 直前の行（空行でなければ）
  readonly previous: { readonly no: number; readonly text: string } | undefined
  readonly line: { readonly no: number; readonly before: string; readonly range: string; readonly after: string }
}

// 行頭の空白を、数えられる記号にする（文字数は変えない）
function visibleIndent(text: string): string {
  return text.replace(/^[ \t]+/, indent => indent.replace(/ /g, '·').replace(/\t/g, '→'))
}

function referenceLine(item: ProblemItem, lines: readonly string[], shown: (s: string) => string): ProblemView['reference'] {
  const no = item.reference
  if (no === undefined || no >= item.line || lines[no - 1] === undefined) return undefined
  // 直前の行は previous として出すので、重ねない
  if (no === item.line - 1) return undefined
  const skipped = lines.slice(no, item.line - 2)
  return { no, text: shown(lines[no - 1]), gap: skipped.length > 0 }
}

function fixLine(fix: ProblemItem['fix']): ProblemView['fix'] {
  if (!fix) return undefined
  const { text, start, end } = fix
  return { before: text.slice(0, start), added: text.slice(start, end), after: text.slice(end) }
}

export function problemView(item: ProblemItem, lines: readonly string[]): ProblemView {
  const index = item.line - 1
  const shown = item.showIndent ? visibleIndent : (s: string): string => s
  const text = shown(lines[index] ?? '')
  const before = text.slice(0, item.col - 1)
  const range = item.endLine === item.line ? text.slice(item.col - 1, item.endCol - 1) : text.slice(item.col - 1)
  const after = text.slice(before.length + range.length)
  const previous = lines[index - 1]
  return {
    severity: item.severity,
    badge: badgeLabel(item),
    errorType: item.errorType,
    tone: item.isRule && item.severity === 'warning' ? 'info' : item.severity,
    title: item.title,
    where: item.line < 1 ? '' : item.columnKnown === false ? `${item.line}行目` : `${item.line}行目 ${item.col}列`,
    hasSource: lines[index] !== undefined,
    reason: item.reason,
    hint: item.hint,
    reference: referenceLine(item, lines, shown),
    fix: fixLine(item.fix),
    previous: previous !== undefined && previous.trim() !== '' ? { no: item.line - 1, text: shown(previous) } : undefined,
    line: { no: item.line, before, range, after },
  }
}
