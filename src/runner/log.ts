import { buildErrorIssueUrl } from './issueReport'
import { runtimeAdvice } from './runtimeAdvice'
import { buildProblemCard } from '../problems/problemPanel'
import type { ProblemItem } from '../problems/problemView'

export type LogKind = 'output' | 'result' | 'error' | 'info' | 'warn'

const LOG_CLASSES: Record<LogKind, string> = {
  output: 'text-code',
  result: 'text-accent',
  error:  'text-danger',
  info:   'text-muted',
  warn:   'text-warn',
}

const PLACEHOLDER_HTML =
  '<span data-placeholder="true" data-log-exclude="true" class="text-muted italic">実行結果がここに表示されます…</span>'

function getOutputLog(): HTMLDivElement {
  return document.getElementById('outputLog') as HTMLDivElement
}

function removePlaceholder(log: HTMLDivElement): void {
  log.querySelector('[data-placeholder]')?.remove()
}

export function appendLog(text: string, kind: LogKind): void {
  const log = getOutputLog()
  removePlaceholder(log)

  const line = document.createElement('div')
  line.textContent = text
  line.className = LOG_CLASSES[kind]
  log.appendChild(line)
  log.scrollTop = log.scrollHeight
}

// 入力欄など、テキスト以外の要素をログ末尾へ差し込む
export function appendLogElement(el: HTMLElement): void {
  const log = getOutputLog()
  removePlaceholder(log)
  log.appendChild(el)
  log.scrollTop = log.scrollHeight
}

export interface ErrorBlock {
  line: number | null
  errorType: string
  description: string
  hint?: string
  raw: string
  matched?: boolean
  rawMessage?: string
  reason?: string
  // 実行前の診断で原因が分かっているときは、その説明を使う
  known?: ProblemItem
}

// ルール未ヒットのエラーに「未対応」バッジ・英語原文・GitHub起票リンクを添える。
// リンクはクリックした時点でGitHubにエラー内容が送信されるため、その旨を文言で明示する
// （プライバシー配慮のため、こちらから自動送信することはない）
function buildUnmatchedFooter(block: ErrorBlock): HTMLElement {
  const footer = document.createElement('div')
  footer.className = 'space-y-0.5 mt-0.5'

  const badge = document.createElement('span')
  badge.textContent = '未対応'
  badge.title = '翻訳ルールが未対応のエラーです'
  badge.className = 'inline-block text-[10px] text-muted border border-line rounded px-1'
  badge.dataset.logExclude = 'true'
  footer.appendChild(badge)

  // generic ルールでは description に既に rawMessage の内容が含まれるため、二重表示を避ける。
  // rawMessage 自体はコピー時に有用な情報なので data-log-exclude は付けない
  if (block.rawMessage && !block.description.includes(block.rawMessage)) {
    const rawMsg = document.createElement('div')
    rawMsg.textContent = block.rawMessage
    rawMsg.className = 'text-muted text-xs'
    footer.appendChild(rawMsg)
  }

  const link = document.createElement('a')
  link.href = buildErrorIssueUrl({ errorType: block.errorType, raw: block.raw })
  link.target = '_blank'
  link.rel = 'noopener noreferrer'
  link.textContent = 'このエラーの日本語化をGitHubでリクエスト（クリックすると内容が送信されます・新しいタブで開きます）'
  link.className = 'text-accent text-xs underline hover:no-underline'
  link.dataset.logExclude = 'true'
  footer.appendChild(link)

  return footer
}

// 実行時エラーの行は列が分からないので、字下げを除いた行全体を印の範囲にする
function wholeLineRange(text: string): { col: number; endCol: number } {
  const col = text.length - text.trimStart().length + 1
  return { col, endCol: Math.max(col + 1, text.trimEnd().length + 1) }
}

function toProblemItem(block: ErrorBlock, lines: readonly string[]): ProblemItem {
  if (block.known) return { ...block.known, severity: 'error', errorType: block.errorType }
  const line = block.line ?? 0
  const range = wholeLineRange(lines[line - 1] ?? '')
  const { description, ...advice } = runtimeAdvice(block, lines) ?? { description: undefined }
  return {
    severity: 'error',
    errorType: block.errorType,
    title: description ?? block.description,
    reason: block.reason,
    hint: block.hint?.split('\n').join(' '),
    ...advice,
    line,
    endLine: line,
    columnKnown: false,
    ...range,
  }
}

// lines は実行したコードの行。渡すと、エラーの行を抜粋して印を付ける
export function appendErrorBlock(block: ErrorBlock, lines: readonly string[] = []): void {
  const log = getOutputLog()
  removePlaceholder(log)

  const wrapper = document.createElement('div')
  wrapper.className = 'mt-1 mb-1 space-y-0.5'
  const card = buildProblemCard(toProblemItem(block, lines), lines, { jump: jumpToLine })
  // 抜粋の下の波線は位置合わせ用の見えない文字を含むので、コピーするログからは外す
  card.querySelector<HTMLElement>('.ex-underline')?.setAttribute('data-log-exclude', 'true')
  wrapper.appendChild(card)

  // stderr は行単位で渡ってくるため、例外のトレースバックでない単なる文字列出力にまで
  // 「未対応」バッジと起票リンクが付くのを避ける
  if (!block.known && block.matched === false && block.raw.includes('Traceback')) {
    wrapper.appendChild(buildUnmatchedFooter(block))
  }

  // 元のエラー（折りたたみ）
  const details = document.createElement('details')
  details.className = 'mt-0.5'
  const summary = document.createElement('summary')
  summary.textContent = '元のエラーを表示'
  summary.className = 'text-muted text-xs cursor-pointer hover:text-ink'
  summary.dataset.logExclude = 'true'
  const raw = document.createElement('pre')
  raw.textContent = block.raw
  raw.className = 'text-muted text-xs mt-1 whitespace-pre-wrap break-all'
  details.appendChild(summary)
  details.appendChild(raw)
  wrapper.appendChild(details)

  log.appendChild(wrapper)
  log.scrollTop = log.scrollHeight
}

// バッジを押したときにエディタの該当行へ移るフック（log.ts は editor を知らないので main から渡す）
let jumpHook: ((line: number) => void) | null = null

export function setJumpToLineHook(hook: ((line: number) => void) | null): void {
  jumpHook = hook
}

function jumpToLine(item: ProblemItem): void {
  if (item.line > 0) jumpHook?.(item.line)
}

// ログを消す直前に呼ぶフック。開いたままの input() 入力欄を閉じるために使う
// （入力欄だけが DOM から消えると Worker が入力待ちのまま止まってしまう）。
// 入力待ちだった実行は KeyboardInterrupt で中断される。
let beforeClearHook: (() => void) | null = null

export function setBeforeClearHook(hook: (() => void) | null): void {
  beforeClearHook = hook
}

export function clearLog(): void {
  beforeClearHook?.()
  getOutputLog().innerHTML = PLACEHOLDER_HTML
}

export function getLogText(): string {
  const outputLog = getOutputLog()
  const clone = outputLog.cloneNode(true) as HTMLDivElement
  clone.removeAttribute('id')
  clone.querySelectorAll('[data-log-exclude]').forEach((el) => el.remove())

  // innerText はレイアウト計算に依存するため、画面外に配置した状態で計測する
  clone.style.position = 'absolute'
  clone.style.left = '-9999px'
  clone.style.top = '0'
  document.body.appendChild(clone)
  try {
    return clone.innerText.trim()
  } finally {
    clone.remove()
  }
}
