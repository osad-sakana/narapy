import * as monaco from 'monaco-editor'
import type { EditorInstance } from '../editor/index'
import { requestDiagnose } from '../editor/completion'
import { decideLintApply } from './decide'
import { toDiagnoseMarkers, toProblemItems } from './diagnoseMarkers'
import type { ProblemItem } from '../problems/problemView'
import type { SourceFile } from '../lib/projectFiles'

const MARKER_OWNER = 'narapy.diagnose'
// 入力の途中（書きかけの括弧など）で赤く点滅しないよう、入力が止まってから検査する
const DEBOUNCE_MS = 700
// 補完 Worker の起動（Pyodide の読み込み）を待つ間は timeout / unavailable になるので、
// 内容が変わっていなければ間隔をあけて検査し直す
const RETRY_MS = 2000
const MAX_RETRIES = 6
const IMPORT_STAR = /\bimport\s*\(?\s*\*/

export interface DiagnoseDeps {
  readonly editor: EditorInstance
  readonly getEditorPath: () => string
  // 講師モードなど、診断を出さない状態か
  readonly isSuppressed: () => boolean
  // Narapy 規則も調べるか
  readonly isRulesOn?: () => boolean
  readonly getSourceFiles?: () => readonly SourceFile[]
  // 実行ログ上の問題カードを更新する。空配列なら問題なし（隠す）
  readonly onProblems?: (items: readonly ProblemItem[]) => void
}

export interface DiagnoseController {
  // 講師モードの切替時に呼ぶ。ON なら全ファイルの波線を消し、OFF なら検査し直す
  onSuppressedChanged: () => void
  // Narapy 規則のオン・オフを切り替えたときに検査し直す
  recheck: () => void
  // 実行前に最新のコードを検査し直し、見つかった問題を返す。severity が error のものがあれば実行を止める。
  // 検査できなかったとき（Worker 未起動・失敗・講師モード）は空配列で、実行は止めない
  getProblemsBeforeRun: () => Promise<readonly ProblemItem[]>
}

// 入力中の構文エラー・未定義の名前などを、実行せずに波線で知らせる
export function initDiagnose(deps: DiagnoseDeps): DiagnoseController {
  const { editor, getEditorPath, isSuppressed, isRulesOn, getSourceFiles, onProblems } = deps
  let timer: ReturnType<typeof setTimeout> | null = null
  let retries = 0

  const clearMarkers = (model: monaco.editor.ITextModel): void => {
    monaco.editor.setModelMarkers(model, MARKER_OWNER, [])
    onProblems?.([])
  }

  const check = async (): Promise<readonly ProblemItem[]> => {
    const model = editor.getModel()
    if (!model) return []
    if (isSuppressed() || !getEditorPath().endsWith('.py')) {
      clearMarkers(model)
      return []
    }

    const sentVersion = model.getVersionId()
    const code = model.getValue()
    const rulesOn = isRulesOn?.() ?? false
    // ファイルの受け渡しは、import * を調べるときだけ
    const files = rulesOn && IMPORT_STAR.test(code) ? getSourceFiles?.() : undefined
    const result = await requestDiagnose(code, { rulesOn, path: getEditorPath(), files })
    if (result.status === 'superseded') return []

    const decision = decideLintApply({
      sameModel: editor.getModel() === model,
      sentVersion,
      currentVersion: model.getVersionId(),
      suppressed: isSuppressed(),
      isPython: getEditorPath().endsWith('.py'),
    })
    if (decision === 'stale') return []
    if (decision === 'clear' || result.status !== 'ok') {
      clearMarkers(model)
      if (decision === 'apply' && (result.status === 'timeout' || result.status === 'unavailable') && retries < MAX_RETRIES) {
        retries += 1
        arm(RETRY_MS)
      }
      return []
    }
    const lines = model.getValue().split(/\r?\n/)
    const severities = {
      error: monaco.MarkerSeverity.Error,
      warning: monaco.MarkerSeverity.Warning,
      info: monaco.MarkerSeverity.Info,
    }
    monaco.editor.setModelMarkers(model, MARKER_OWNER, toDiagnoseMarkers(result.diagnostics, severities, lines))
    const items = toProblemItems(result.diagnostics, lines)
    onProblems?.(items)
    return items
  }

  const arm = (delayMs: number): void => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => {
      timer = null
      void check()
    }, delayMs)
  }

  const runNow = (): void => {
    if (timer) clearTimeout(timer)
    timer = null
    void check()
  }

  editor.onDidChangeModelContent(() => {
    retries = 0
    arm(DEBOUNCE_MS)
  })
  editor.onDidChangeModel(() => {
    retries = 0
    runNow()
  })
  runNow()

  return {
    recheck() {
      retries = 0
      runNow()
    },
    getProblemsBeforeRun() {
      if (timer) clearTimeout(timer)
      timer = null
      return check()
    },
    onSuppressedChanged() {
      if (isSuppressed()) {
        if (timer) clearTimeout(timer)
        timer = null
        monaco.editor.getModels().forEach(clearMarkers)
      } else {
        retries = 0
        runNow()
      }
    },
  }
}
