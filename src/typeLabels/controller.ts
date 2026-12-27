import * as monaco from 'monaco-editor'
import { requestTypeLabels } from '../editor/completion'
import type { EditorInstance } from '../editor/index'
import { avoidLabelOverlap, fitCenteredLabels } from '../syntaxChips/labelOverlap'
import { syntaxChips } from '../syntaxChips/scan'
import { typeName } from './typeName'

// 推論は重く、補完と同じ Worker を使うので、入力がしっかり止まってから行う
const DEBOUNCE_MS = 700
const RETRY_MS = 2000
const MAX_RETRIES = 6
const MAX_PARTIAL_RETRIES = 2
const MAX_NAMES = 300

export interface TypeLabelsDeps {
  readonly editor: EditorInstance
  // 構文ハイライトがオンで、表示中が .py のときだけ true
  readonly isActive: () => boolean
}

/** 型名を出す CSS（疑似要素）を、使われた型だけ足す */
function createLabelClasses(): (name: string) => string | undefined {
  const style = document.createElement('style')
  document.head.append(style)
  const classes = new Map<string, string>()
  return (name) => {
    const known = classes.get(name)
    if (known !== undefined || classes.size >= MAX_NAMES) return known
    const className = `narapy-tl-${classes.size}`
    classes.set(name, className)
    style.append(`.${className}::before { content: "${name}"; }\n`)
    return className
  }
}

/** 変数の上に、推論した型を小さく出す。構文エラーの間は、前の表示を残す */
export function initTypeLabels({ editor, isActive }: TypeLabelsDeps): { refresh: () => void } {
  const classOf = createLabelClasses()
  const decorations = editor.createDecorationsCollection()
  let timer: ReturnType<typeof setTimeout> | null = null
  let retries = 0

  const arm = (delayMs: number): void => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => void resolve(), delayMs)
  }

  const resolve = async (): Promise<void> => {
    const model = editor.getModel()
    if (!model) return
    if (!isActive()) {
      decorations.clear()
      return
    }
    const sentVersion = model.getVersionId()
    const source = model.getValue()
    const result = await requestTypeLabels(source)
    // 待つ間に編集・ファイル切替・オフにされた結果は、古いので捨てる
    if (result.status === 'superseded' || editor.getModel() !== model || model.getVersionId() !== sentVersion) return
    if (!isActive()) {
      decorations.clear()
      return
    }
    if (result.status === 'ok') {
      const fontSize = editor.getOption(monaco.editor.EditorOption.fontSize)
      const chips = avoidLabelOverlap(source, syntaxChips(source), fontSize)
      const items = result.labels.map((l) => ({ ...l, label: typeName(l.type) }))
      decorations.set(
        fitCenteredLabels(source, chips, items, fontSize).map(({ line, col, endCol, label, atStart }) => ({
          range: new monaco.Range(line, col, line, endCol),
          options: {
            inlineClassName: `narapy-type ${atStart ? 'narapy-type-start ' : ''}${classOf(label) ?? ''}`,
            stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
          },
        })),
      )
    }
    // 途中で時間切れになった場合も、2 回目は jedi の解析が済んでいて先まで進むので、頼み直す
    const failed = result.status === 'timeout' || result.status === 'unavailable'
    const unfinished = result.status === 'ok' && result.partial && retries < MAX_PARTIAL_RETRIES
    if ((failed && retries < MAX_RETRIES) || unfinished) {
      retries += 1
      arm(RETRY_MS)
    }
  }

  const restart = (delayMs: number): void => {
    retries = 0
    arm(delayMs)
  }

  editor.onDidChangeModelContent(() => restart(DEBOUNCE_MS))
  editor.onDidChangeModel(() => {
    decorations.clear()
    restart(0)
  })
  editor.onDidChangeConfiguration((event) => {
    if (event.hasChanged(monaco.editor.EditorOption.fontSize)) restart(DEBOUNCE_MS)
  })
  restart(0)

  return {
    refresh() {
      if (!isActive()) decorations.clear()
      restart(0)
    },
  }
}
