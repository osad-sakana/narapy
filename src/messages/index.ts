import { buildTitle } from '../problems/problemPanel'
import { reasonLabel } from '../problems/problemView'
import { initTheme } from '../theme/index'
import { buildCatalog, CATEGORIES, searchCatalog, type CatalogEntry, type Category } from './catalog'

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

function helpRow(tag: string, text: string): HTMLElement {
  const row = el('div', 'problem-help')
  // ヒントの改行（例のコードなど）を残す
  row.append(el('span', 'problem-help-tag', tag), el('span', 'problem-help-text whitespace-pre-line', text))
  return row
}

function card(entry: CatalogEntry): HTMLElement {
  const li = el('li', `problem ${entry.tone}`)
  const head = el('div', 'problem-head')
  head.append(el('span', 'problem-code', entry.badge), buildTitle(entry.title, entry.errorType))
  li.append(head)
  if (entry.reason) li.append(helpRow(reasonLabel(entry.badge), entry.reason))
  if (entry.hint) li.append(helpRow('直し方', entry.hint))
  return li
}

// 分類ごとに見出しを付ける。該当のない分類は出さない
function section(category: Category, entries: readonly CatalogEntry[]): HTMLElement[] {
  const own = entries.filter(entry => entry.category === category)
  if (own.length === 0) return []
  const list = el('ul', 'grid gap-3')
  list.append(...own.map(card))
  const block = el('section', 'space-y-3')
  block.append(el('h2', 'text-sm font-bold pt-2', `${category}（${own.length} 件）`), list)
  return [block]
}

function init(): void {
  initTheme()
  const entries = buildCatalog()
  const input = document.getElementById('messageSearch') as HTMLInputElement
  const select = document.getElementById('messageCategory') as HTMLSelectElement
  const count = document.getElementById('messageCount') as HTMLElement
  const list = document.getElementById('messageList') as HTMLElement

  select.append(...CATEGORIES.map(category => new Option(category, category)))
  const render = (): void => {
    const category = CATEGORIES.includes(select.value as Category) ? (select.value as Category) : null
    const found = searchCatalog(entries, input.value, category)
    count.textContent = found.length === 0 ? '当てはまるメッセージはありません' : `${found.length} 件`
    list.replaceChildren(...CATEGORIES.flatMap(name => section(name, found)))
  }
  input.addEventListener('input', render)
  select.addEventListener('change', render)
  render()
}

init()
