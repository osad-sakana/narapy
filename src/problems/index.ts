import type { EditorInstance } from '../editor/index'
import { renderProblems } from './problemPanel'
import type { ProblemItem } from './problemView'

// 実行ログの上に、入力中の問題をカードで出す（#problems が無ければ何もしない）
export function initProblemPanel(
  editor: EditorInstance,
  dismiss?: (item: ProblemItem) => void,
): (items: readonly ProblemItem[]) => void {
  const list = document.getElementById('problems')
  const jump = (item: ProblemItem): void => {
    editor.setPosition({ lineNumber: item.line, column: item.col })
    editor.revealLineInCenterIfOutsideViewport(item.line)
    editor.focus()
  }
  return items => {
    if (!list) return
    const lines = (editor.getModel()?.getValue() ?? '').split('\n')
    renderProblems(list, items, lines, { jump, dismiss })
  }
}
