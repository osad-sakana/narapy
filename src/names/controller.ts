import * as monaco from 'monaco-editor'
import type { EditorInstance } from '../editor/index'
import { requestNameMarks } from '../editor/completion'

// 入力のたびに解析しないよう、入力が止まってから解決する
const DEBOUNCE_MS = 400
// 補完 Worker の起動（Pyodide の読み込み）を待つ間は timeout / unavailable になるので、
// 内容が変わっていなければ間隔をあけて解決し直す
const RETRY_MS = 2000
const MAX_RETRIES = 6

export interface NameUnderlinesDeps {
  readonly editor: EditorInstance
  // 構文ハイライトがオンで、表示中が .py のときだけ true
  readonly isActive: () => boolean
}

export interface NameUnderlines {
  /** オン・オフやファイルの切替のあとに呼ぶ。オフなら消し、オンなら解決し直す */
  refresh: () => void
}

/**
 * 書き換えられる値には点線、関数・メソッドには実線の下線を引く。
 * 名前はスコープに沿って Python 側（ast）で解決する。構文エラーのときは、前の下線を残す
 * （Monaco の装飾は編集に追従するので、書きかけの間も位置がずれない）。
 */
export function initNameUnderlines({ editor, isActive }: NameUnderlinesDeps): NameUnderlines {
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
    const result = await requestNameMarks(model.getValue())
    // 待つ間に編集・ファイル切替・オフにされた結果は、古いので捨てる（次の要求が別に走る）
    if (result.status === 'superseded' || editor.getModel() !== model || model.getVersionId() !== sentVersion) return
    if (!isActive()) {
      decorations.clear()
      return
    }
    if (result.status === 'ok') {
      retries = 0
      decorations.set(
        result.marks.map((mark) => ({
          range: new monaco.Range(mark.line, mark.col, mark.line, mark.endCol),
          options: { inlineClassName: `narapy-name narapy-name-${mark.kind}` },
        })),
      )
    } else if ((result.status === 'timeout' || result.status === 'unavailable') && retries < MAX_RETRIES) {
      retries += 1
      arm(RETRY_MS)
    }
  }

  editor.onDidChangeModelContent(() => {
    retries = 0
    arm(DEBOUNCE_MS)
  })
  editor.onDidChangeModel(() => {
    decorations.clear()
    retries = 0
    arm(0)
  })
  arm(0)

  return {
    refresh() {
      retries = 0
      if (!isActive()) decorations.clear()
      arm(0)
    },
  }
}
