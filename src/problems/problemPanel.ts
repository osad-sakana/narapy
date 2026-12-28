import { problemView, reasonLabel } from './problemView'
import type { ProblemItem, ProblemView } from './problemView'

export interface ProblemPanelHooks {
  // カードのバッジを押したとき、その位置へ移る
  readonly jump: (item: ProblemItem) => void
  // 「この警告を表示しない」を押したとき（dismissable なカードだけにボタンが付く）
  readonly dismiss?: (item: ProblemItem) => void
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (className !== undefined) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

function codeLine(no: string, content: Node | string, className = 'ex-line'): HTMLElement {
  const row = el('div', className)
  const code = el('span', 'ex-code')
  code.append(content)
  row.append(el('span', 'ex-no', no), code)
  return row
}

// エラーの行と直前の行を抜き出し、間違った所に印を付ける。波線は見えない同じ文字で位置をそろえる
function excerpt(view: ProblemView): HTMLElement {
  const box = el('div', 'excerpt')
  const { previous, line } = view
  const range = line.range === '' ? ' ' : line.range
  const { reference } = view
  if (reference) {
    box.append(codeLine(String(reference.no), reference.text, 'ex-line ex-ref'))
    if (reference.gap) box.append(codeLine('⋮', '', 'ex-line ex-dim'))
  }
  if (previous) box.append(codeLine(String(previous.no), previous.text, 'ex-line ex-dim'))

  const target = document.createDocumentFragment()
  target.append(line.before, el('span', 'ex-hl', range), line.after)
  box.append(codeLine(String(line.no), target))

  const under = document.createDocumentFragment()
  const ghost = el('span', 'ex-ghost', line.before)
  ghost.setAttribute('aria-hidden', 'true')
  under.append(ghost, el('span', 'ex-under', range))
  box.append(codeLine('', under, 'ex-line ex-underline'))
  return box
}

// 直した後の行。足した部分に印を付ける
function fixedExcerpt(view: ProblemView, fix: NonNullable<ProblemView['fix']>): HTMLElement {
  const box = el('div', 'excerpt')
  const content = document.createDocumentFragment()
  content.append(fix.before, el('span', 'ex-added', fix.added), fix.after)
  box.append(codeLine(String(view.line.no), content))
  return box
}

// 「ZeroDivisionError: 内容」の形。エラー名は赤字
export function buildTitle(title: string, errorType: string | undefined): HTMLElement {
  const node = el('strong', 'problem-title')
  if (errorType !== undefined) node.append(el('span', 'problem-type', errorType), ': ')
  node.append(title)
  return node
}

export function buildProblemCard(item: ProblemItem, lines: readonly string[], hooks: ProblemPanelHooks): HTMLElement {
  const view = problemView(item, lines)
  const li = el('li', `problem ${view.tone}`)

  const head = el('div', 'problem-head')
  const badge = el('button', 'problem-code', view.badge)
  badge.type = 'button'
  badge.title = 'この位置へ移る'
  badge.addEventListener('click', () => hooks.jump(item))
  head.append(badge, buildTitle(view.title, view.errorType), el('span', 'problem-where', view.where))
  if (item.dismissable && hooks.dismiss) {
    const dismiss = hooks.dismiss
    const button = el('button', 'problem-dismiss', 'この警告を表示しない')
    button.type = 'button'
    button.title = '設定で、いつでも元に戻せます'
    button.addEventListener('click', () => dismiss(item))
    head.append(button)
  }
  li.append(head)
  if (view.hasSource) li.append(excerpt(view))

  if (view.reason) li.append(helpRow(reasonLabel(view.badge), view.reason))
  if (view.hint) li.append(helpRow('直し方', view.hint))
  if (view.fix) li.append(fixedExcerpt(view, view.fix))
  return li
}

function helpRow(tag: string, text: string): HTMLElement {
  const row = el('div', 'problem-help')
  row.append(el('span', 'problem-help-tag', tag), el('span', 'problem-help-text', text))
  return row
}

// 問題の一覧。問題がないときは隠す
export function renderProblems(
  list: HTMLElement,
  items: readonly ProblemItem[],
  lines: readonly string[],
  hooks: ProblemPanelHooks,
): void {
  list.hidden = items.length === 0
  list.replaceChildren(...items.map(item => buildProblemCard(item, lines, hooks)))
}
