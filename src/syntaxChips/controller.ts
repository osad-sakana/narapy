import * as monaco from 'monaco-editor'
import type { EditorInstance } from '../editor/index'
import { initInputHint } from '../inputHint/widget'
import { initNameUnderlines } from '../names/controller'
import { initTypeLabels } from '../typeLabels/controller'
import { layoutChipLabels } from './labelOverlap'
import { highlightLayout, tallLines } from './layout'
import { loadHighlightOn, saveHighlightOn } from './preferences'
import { CHIP_LABELS, syntaxChips } from './scan'

// 入力のたびに読み直さないよう、入力が止まってから付ける（読むのは Python のソース全体）
const DEBOUNCE_MS = 120
// 巨大なファイルでは付けない（補完・lint と同じ上限）
const MAX_CHARS = 200_000
// ラベルごとの CSS の上限（型つきのラベルが際限なく増えないように）
const MAX_LABELS = 300

export interface SyntaxHighlightDeps {
  readonly editor: EditorInstance
  readonly checkbox: HTMLInputElement
  /** 表示中のファイルのパス。.py のときだけハイライトする */
  readonly getEditorPath: () => string
  /** 講師モードなど、ハイライトを出さない状態か（差分の装飾と重ならないように） */
  readonly isSuppressed: () => boolean
}

/** ラベルごとに、チップの上へ日本語を出す CSS（疑似要素）を作る */
function injectLabelStyles(): (label: string) => number | undefined {
  const style = document.createElement('style')
  const indexes = new Map(CHIP_LABELS.map((label, i) => [label, i] as const))
  const rule = (label: string, i: number): string => `.narapy-lb-${i}::before { content: "${label}"; }`
  style.textContent = CHIP_LABELS.map((label, i) => rule(label, i)).join('\n')
  document.head.append(style)
  // 戻り値の型つきのラベルなど、使われて初めて分かるものは、そのとき CSS を足す
  return (label) => {
    const known = indexes.get(label)
    if (known !== undefined || indexes.size >= MAX_LABELS || /["\\\n]/.test(label)) return known
    const i = indexes.size
    indexes.set(label, i)
    style.append(rule(label, i) + '\n')
    return i
  }
}

/**
 * 構文のハイライト。予約語・記号にチップ（色の下地）と日本語のラベルを付け、
 * 名前には下線を引く。チェックボックスで切り替え、状態は覚える（既定はオン）。
 */
export function initSyntaxHighlight({ editor, checkbox, getEditorPath, isSuppressed }: SyntaxHighlightDeps): { refresh: () => void } {
  const labelIndexOf = injectLabelStyles()
  const chipDecorations = editor.createDecorationsCollection()
  let on = loadHighlightOn()
  let timer: ReturnType<typeof setTimeout> | null = null

  const isActive = (): boolean => on && !isSuppressed() && getEditorPath().endsWith('.py')
  const underlines = initNameUnderlines({ editor, isActive })
  const inputHint = initInputHint({ editor, isActive })
  const typeLabels = initTypeLabels({ editor, isActive })

  /** ラベルを置く余白のため、ハイライト中だけ行を高くする（フォントサイズにも追従） */
  const applyLayout = (): void => {
    const fontSize = editor.getOption(monaco.editor.EditorOption.fontSize)
    editor.updateOptions(highlightLayout(isActive(), fontSize))
    // ハイライト中は、かっこの色分けを消す（style.css）。.monaco-editor の class は Monaco が書き換えるので、外側に付ける
    editor.getContainerDomNode().classList.toggle('narapy-syntax-on', isActive())
  }

  const renderChips = (): void => {
    const model = editor.getModel()
    if (!model || !isActive() || model.getValueLength() > MAX_CHARS) {
      chipDecorations.clear()
      return
    }
    const source = model.getValue()
    const fontSize = editor.getOption(monaco.editor.EditorOption.fontSize)
    const chips = layoutChipLabels(source, syntaxChips(source), fontSize)
    chipDecorations.set([
      ...chips.map(({ line, startColumn, endColumn, kind, label, note, tier }) => {
        const index = labelIndexOf(label)
        const labelClass = index === undefined ? '' : ` narapy-lb narapy-lb-${index}`
        const tierClass = tier === 0 ? '' : ` narapy-tier-${tier}`
        return {
          range: new monaco.Range(line, startColumn, line, endColumn),
          options: { inlineClassName: `${note ? 'narapy-note' : 'narapy-chip'} narapy-chip-${kind}${labelClass}${tierClass}` },
        }
      }),
      // 上の段を使う行だけ、行を高くする
      ...tallLines(chips, fontSize).map(({ line, lineHeight }) => ({
        range: new monaco.Range(line, 1, line, 1),
        options: { lineHeight },
      })),
    ])
  }

  const schedule = (delayMs: number): void => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(renderChips, delayMs)
  }

  const refresh = (): void => {
    applyLayout()
    renderChips()
    underlines.refresh()
    inputHint.refresh()
    typeLabels.refresh()
  }

  checkbox.checked = on
  checkbox.addEventListener('change', () => {
    on = checkbox.checked
    saveHighlightOn(on)
    refresh()
  })
  editor.onDidChangeModelContent(() => schedule(DEBOUNCE_MS))
  editor.onDidChangeModel(refresh)
  editor.onDidChangeConfiguration((event) => {
    if (!event.hasChanged(monaco.editor.EditorOption.fontSize)) return
    applyLayout()
    // ラベルが重なるかの見積もりはフォントサイズで変わるので、付け直す
    renderChips()
  })
  applyLayout()
  schedule(0)

  return { refresh }
}
