import * as monaco from 'monaco-editor'
import type { EditorInstance } from '../editor/index'
import { inputHint } from './hint'

export interface InputHintDeps {
  readonly editor: EditorInstance
  /** false のあいだは出さない（ハイライトがオフ・講師モード・.py 以外） */
  readonly isActive: () => boolean
}

/** 入力中の行に、いま書くべきものを吹き出しで出す */
export function initInputHint({ editor, isActive }: InputHintDeps): { refresh: () => void } {
  const node = document.createElement('div')
  node.className = 'input-hint'
  let position: monaco.IPosition | null = null
  const widget: monaco.editor.IContentWidget = {
    getId: () => 'narapy.input-hint',
    // 1行目でも、エディタの外へはみ出して必ず上に出す（下に出ると補完の一覧と重なる）
    allowEditorOverflow: true,
    getDomNode: () => node,
    getPosition: () =>
      position === null
        ? null
        : {
            position,
            preference: [monaco.editor.ContentWidgetPositionPreference.ABOVE],
          },
  }
  editor.addContentWidget(widget)

  const hide = (): void => {
    position = null
    node.textContent = ''
    editor.layoutContentWidget(widget)
  }

  const refresh = (): void => {
    const model = editor.getModel()
    const cursor = editor.getPosition()
    if (!model || !cursor || !isActive() || editor.getSelection()?.isEmpty() !== true || !editor.hasTextFocus()) {
      hide()
      return
    }
    const before = model.getValueInRange({
      startLineNumber: cursor.lineNumber,
      startColumn: 1,
      endLineNumber: cursor.lineNumber,
      endColumn: cursor.column,
    })
    const hint = inputHint(before)
    if (hint === null) {
      hide()
      return
    }
    position = cursor
    node.textContent = hint
    editor.layoutContentWidget(widget)
  }

  editor.onDidChangeCursorPosition(refresh)
  editor.onDidChangeModelContent(refresh)
  editor.onDidChangeModel(refresh)
  editor.onDidFocusEditorText(refresh)
  editor.onDidBlurEditorText(hide)
  return { refresh }
}
