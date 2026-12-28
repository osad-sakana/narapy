import { KeyMod, KeyCode } from 'monaco-editor'
import { initLayout } from './layout/index'
import { initRunner } from './runner/index'
import { clearLog, appendLog, setJumpToLineHook } from './runner/log'
import { createEditor, createEditorModelHost, getValue } from './editor/index'
import { createFileOpener, createModelRegistry } from './editor/modelRegistry'
import { initFontSizeControls } from './editor/fontSize'
import { loadWordWrapOn, saveWordWrapOn, wordWrapOption } from './editor/wordWrap'
import { downloadNarapyProject, openNarapyFilePicker } from './fileio/index'
import { createExplorer } from './explorer/ui'
import { initEditorSettingsDialog } from './editor/settingsDialog'
import { initAbout } from './about/index'
import {
  initStore,
  flushStore,
  getActiveFile,
  getActiveContent,
  updateFileContent,
  setActiveFile,
  getAllFilesForRun,
  getFiles,
  getDirectories,
  getCurrentExercise,
  listSharedSources,
  listProjects,
  getCurrentProject,
  createProject,
  switchProject,
  renameProject,
  deleteProject,
} from './explorer/store'
import { applyUrlLoad } from './urlload/applyUrlLoad'
import { markProjectFromSharedLink, setCurrentProjectIdProvider } from './pygame/sharedLinkGuard'
import { createFileSwitcher } from './editor/fileSwitcher'
import { initTheme } from './theme/index'
import { initFormatController } from './format/controller'
import { loadAutoFormatOn, saveAutoFormatOn } from './format/autoFormatPreference'
import { initMissingCallLint } from './lint/controller'
import { initDiagnose } from './lint/diagnoseController'
import { loadRulesOn, saveRulesOn } from './rules/preference'
import { runBlockedReason } from './rules/blockedReason'
import { initProblemPanel } from './problems/index'
import type { ProblemItem } from './problems/problemView'
import { loadMissingCallOn, saveMissingCallOn } from './lint/missingCallPreference'
import { setSourceFilesProvider } from './editor/completion'
import { selectSourceFiles } from './lib/projectFiles'
import { initSyntaxHighlight } from './syntaxChips/controller'
import { initHamburgerMenu } from './menu/ui'
import { applyProjectSwitch, type ApplyProjectSwitchDeps } from './project/applyProjectSwitch'
import { initProjectBar } from './project/ui'
import { openShareModal } from './share/shareModal'
import { DEFAULT_PROJECT_TITLE, SHARED_PROJECT_TITLE, buildDownloadFileName, titleFromFileName } from './project/title'
import { initIndentVizPanel } from './indentViz/panel'
import { createInstructorController } from './instructor/controller'
import { createInstructorMenuAction, syncInstructorMenuItem, initInstructorBaselineButton } from './instructor/ui'
import { createStepperController } from './stepper/controller'
import { createExerciseController } from './exercise/controller'
import { createProblemPanel } from './exercise/problemPanel'
import { renderGradeResult } from './exercise/resultLog'

// createEditor が解決済みテーマを読むため、他の初期化より先に実行する
initTheme()

// initLayout() は createEditor() より先に呼ぶこと。
// Monaco は生成時にコンテナを実測するため、順序を入れ替えると初期サイズが崩れる
const layout = initLayout()

await initStore()

// 共有リンク由来の確認は、現在のプロジェクトごとに管理する
setCurrentProjectIdProvider(() => getCurrentProject().id)

// Monaco Editor を初期化
const editorContainer = document.getElementById('codeEditor') as HTMLElement
const editor = createEditor(editorContainer)

const editorFileName   = document.getElementById('editorFileName')   as HTMLElement

// プログラム的なエディタ書き込み中フラグ（ファイル切替などで立てる）
let isSyncingEditor = false

// --- ファイル切替 ---
// エディタが「今実際に表示している」ファイルパス(editorPath)の追跡は fileSwitcher に集約する。
// getActiveFile()（ストア側のアクティブファイル）は loadProject や deleteFile 等で
// エディタ更新より先に書き換わることがあるため、ストアへの書き込み先には使わない(issue #45)。
// 切替時の退避は fileSwitcher では行わない（打鍵時に保存済みのため、issue #48）。
// ファイルごとにエディタモデルを持たせ、切替がundoスタックに積まれないようにする(issue #47)
const modelRegistry = createModelRegistry(createEditorModelHost(editor))
const listFilePaths = (): string[] => getFiles().map(f => f.path)

const fileSwitcher = createFileSwitcher({
  // ストアから消えたファイルのモデルを破棄してから開く。残しておくと、同名ファイルが
  // 再作成されたときに削除済みファイルの undo 履歴が復活してしまう(issue #47)
  openEditorFile: createFileOpener(modelRegistry, listFilePaths),
  setSyncingEditor: (syncing) => { isSyncingEditor = syncing },
  setActiveFile,
  getActiveContent,
  setFileName: (path) => { editorFileName.textContent = path },
})

// --- 講師モード ---
// 基準スナップショットは表示中のファイルパスと組にして持つため、パス追跡を持つ
// fileSwitcher の完成後に生成する
const instructorController = createInstructorController({
  editor,
  getEditorPath: () => fileSwitcher.getEditorPath(),
})

// --- ステップ実行 ---
// トレース結果はファイル固有の行番号・変数スナップショットを持つため、講師モードの基準と
// 同じ規律で、表示中のファイルが変わる／内容が編集されるたびに無効化する。
const stepperController = createStepperController(editor)

function switchToFile(path: string): void {
  // 装飾のクリアはモデル差し替え（fileSwitcher.switchToFile内のsetModel）の前に行う必要がある。
  // 差し替え後にクリアすると、古いモデル上の装飾IDが新モデルには存在せず無視されてしまう。
  instructorController.beforeActiveFileChange()
  stepperController.invalidate()
  fileSwitcher.switchToFile(path)
  instructorController.onActiveFileChanged()
}

// プロジェクト全体が入れ替わる場合（起動時・.narapyインポート・新規プロジェクト作成）は
// パスが偶然一致していても内容は別物なので、基準を無条件で破棄する
function openProjectFileWithReset(path: string, content: string): void {
  // switchToFile と同じ規律で、モデル差し替えの前に基準を破棄する。
  // 現状 openFile(mode:'reset') は常に旧モデルを破棄するため後でも実害はないが、
  // reset の実装詳細（同一パスなら再利用等）に暗黙依存しないようにする
  instructorController.discardBaseline()
  stepperController.invalidate()
  fileSwitcher.openProjectFile(path, content)
}

// --- エディタ変更 ---
// issue #48 で切替時の退避を削除したため、ここでのストア(メモリ上のstate)への書き込みは
// 同期・非デバウンスに保つこと。（IndexedDBへの永続化タイミングは store 側の関心事）
editor.onDidChangeModelContent(() => {
  if (isSyncingEditor) return
  const path = fileSwitcher.getEditorPath()
  // 起動シーケンス完了前（editorPath未確定、"" のまま）の変更は保存先が
  // 定まらないため無視する（issue #45 M2）
  if (!path) return
  const source = getValue(editor)
  // 変更をストアに保存（エディタが実際に表示しているパスへ、issue #45 L1）
  updateFileContent(path, source)
  instructorController.onContentChanged()
  // トレース結果は編集前のコードに基づくため、編集された時点で無効化する
  // （行ハイライトや変数一覧が古いコードのまま残らないようにする）
  stepperController.invalidate()
})

// --- キーボードショートカット ---
editor.addCommand(
  KeyMod.CtrlCmd | KeyCode.Enter,
  () => runner.triggerRun(),
)

const formatController = initFormatController({
  editor,
  button: document.getElementById('formatBtn') as HTMLButtonElement,
  getEditorPath: () => fileSwitcher.getEditorPath(),
})

// --- ファイルエクスプローラー初期化 ---
// import * の判定はほかのファイルの中身で変わる。diagnose は後で作るので、作成後に差し替える
let recheckDiagnose: () => void = () => {}
const explorerContainer = document.getElementById('fileExplorer') as HTMLElement
const { refresh: refreshExplorer } = createExplorer(explorerContainer, {
  onFileSelect: (path) => {
    switchToFile(path)
    refreshExplorer()
  },
  onError: (message) => window.alert(message),
  onFileDeleted: (path) => {
    // 非アクティブなファイルの削除では切替が起きないため、ここでモデルを破棄する(issue #47)
    modelRegistry.prune(listFilePaths())
    // 削除されたファイルに対して基準を記録していた場合、無意味な差分表示にならないよう破棄する
    instructorController.discardBaselineIfPath(path)
    recheckDiagnose()
  },
  onFileUpserted: (path) => {
    // アップロードによる上書きも、非アクティブファイルへは無言で内容だけが変わるため
    // 削除と同様に扱い、対象ファイルの基準があれば破棄する（新規追加時は基準が無いため無害）
    instructorController.discardBaselineIfPath(path)
    recheckDiagnose()
  },
})

// --- 演習(.exercise)モード (issue #65) ---
const exerciseControls = document.getElementById('exerciseControls') as HTMLElement
const problemBtn = document.getElementById('problemBtn') as HTMLButtonElement
const gradeBtn = document.getElementById('gradeBtn') as HTMLButtonElement
const problemPanelEl = document.getElementById('problemPanel') as HTMLElement
const problemPanelBody = document.getElementById('problemPanelBody') as HTMLElement
const problemPanelCloseBtn = document.getElementById('problemPanelCloseBtn') as HTMLButtonElement

const problemPanel = createProblemPanel(problemPanelEl, problemPanelBody)

const exerciseController = createExerciseController({
  setGradeControlsVisible: (visible) => {
    exerciseControls.classList.toggle('hidden', !visible)
    exerciseControls.classList.toggle('flex', visible)
    // 通常プロジェクトへ切り替わった後にパネルが残らないようにする
    if (!visible) problemPanel.hide()
  },
  showProblem: (problemText) => problemPanel.show(problemText),
  renderResult: (json) => renderGradeResult(json),
  onBrokenExercise: () => appendLog('この演習(.exercise)は壊れているため、問題として読み込めませんでした', 'warn'),
})

// エディタ上部の常設パネルの開閉トグル。表示内容自体はcontroller経由で読み込み時に
// 一度セット済みのため、ここではパネルの開閉だけを行えばよい
problemBtn.addEventListener('click', () => problemPanel.toggle())
problemPanelCloseBtn.addEventListener('click', () => problemPanel.hide())

// --- URLパラメータからの初期プロジェクト読み込み (issue #32 / #86) ---
// #project= > #code= > ?project=<URL> の優先順位で解決し、新しいプロジェクトとして追加する
// （既存のプロジェクトは上書きしない）。URL は読込後に消し、リロードで重複して増えないようにする。
try {
  await applyUrlLoad({
    createProject: ({ project, source, name }) => {
      createProject(name ?? SHARED_PROJECT_TITLE, {
        files: project.files,
        directories: project.directories,
        activeFile: project.activeFile,
        exercise: project.exercise,
        sharedSource: source,
      })
    },
    refreshExplorer,
    flush: flushStore,
    clearUrl: () => window.history.replaceState(null, '', window.location.pathname),
  })
} catch (err) {
  window.alert(err instanceof Error ? err.message : String(err))
}

// 共有リンク由来のプロジェクト（今回読み込んだもの・過去に保存されたもの）は、
// pygame 実行前の確認対象にする
for (const { id, source } of listSharedSources()) markProjectFromSharedLink(id, source)
// 現在のプロジェクトが演習なら、問題文と採点UIを復元する
exerciseController.restoreExercise(getCurrentExercise())

// エディタを永続化済みの内容で初期化。
// ?project=<URL> の読込待ちの間にユーザーがファイルを選択するとモデルが作られうるため、
// ここでは既存モデルを全破棄して開き、旧プロジェクトの undo 履歴を持ち越さない(issue #47)
openProjectFileWithReset(getActiveFile(), getActiveContent())
editorFileName.textContent = getActiveFile()

// --- インデント構造パネル (issue #84) ---
// 初期ファイルを開いた後に初期化する（以降の内容変更・ファイル切替は panel 側が購読する）
initIndentVizPanel(editor, () => fileSwitcher.getEditorPath())


// 構文のハイライト（チップ・日本語ラベル・名前の下線）。チェックボックスで切り替える
setSourceFilesProvider(() => selectSourceFiles(getFiles()))
const syntaxHighlight = initSyntaxHighlight({
  editor,
  checkbox: document.getElementById('syntaxHighlightToggle') as HTMLInputElement,
  getEditorPath: () => fileSwitcher.getEditorPath(),
  isSuppressed: () => instructorController.isOn(),
})

// 実行時に自動で整形するか（既定はオフ。設定はブラウザに保存する）
const autoFormatToggle = document.getElementById('autoFormatToggle') as HTMLInputElement
autoFormatToggle.checked = loadAutoFormatOn()
autoFormatToggle.addEventListener('change', () => saveAutoFormatOn(autoFormatToggle.checked))

// 長い行を折り返すか（既定はオフ。設定はブラウザに保存する）
const wordWrapToggle = document.getElementById('wordWrapToggle') as HTMLInputElement
wordWrapToggle.checked = loadWordWrapOn()
wordWrapToggle.addEventListener('change', () => {
  saveWordWrapOn(wordWrapToggle.checked)
  editor.updateOptions({ wordWrap: wordWrapOption(wordWrapToggle.checked) })
})

// 実行ログ上の問題カード。入力中の診断（赤）と () の付け忘れ（黄）をまとめて出す
let diagnoseItems: readonly ProblemItem[] = []
let missingCallItems: readonly ProblemItem[] = []
const renderProblemCards = initProblemPanel(editor, () => {
  // 「この警告を表示しない」。チェックボックスを外すのと同じ（いつでも元に戻せる）
  missingCallToggle.checked = false
  missingCallToggle.dispatchEvent(new Event('change'))
})
const renderAllProblems = (): void => renderProblemCards([...diagnoseItems, ...missingCallItems])

// () の付け忘れ警告。講師モード中・チェックを外している間は出さない
const missingCallToggle = document.getElementById('missingCallToggle') as HTMLInputElement
missingCallToggle.checked = loadMissingCallOn()
missingCallToggle.addEventListener('change', () => {
  saveMissingCallOn(missingCallToggle.checked)
  missingCallLint.onSuppressedChanged()
})
const missingCallLint = initMissingCallLint({
  editor,
  getEditorPath: () => fileSwitcher.getEditorPath(),
  isSuppressed: () => instructorController.isOn() || !missingCallToggle.checked,
  onProblems: items => {
    missingCallItems = items
    renderAllProblems()
  },
})

// 入力中の構文エラー・未定義の名前の波線。講師モード中は出さない
// Narapy 規則（既定はオフ）。違反がある間は実行できない
const narapyRulesToggle = document.getElementById('narapyRulesToggle') as HTMLInputElement
narapyRulesToggle.checked = loadRulesOn()
// runner は diagnose より後に作るので、作成後に差し替える
let setRunBlocked: (reason: string | null) => void = () => {}
const diagnose = initDiagnose({
  editor,
  getEditorPath: () => fileSwitcher.getEditorPath(),
  isSuppressed: () => instructorController.isOn(),
  isRulesOn: () => narapyRulesToggle.checked,
  getSourceFiles: () => selectSourceFiles(getFiles()),
  onProblems: items => {
    diagnoseItems = items
    renderAllProblems()
    // エラーや規則の違反が残っている間は実行ボタンを無効にする
    setRunBlocked(runBlockedReason(items))
  },
})
recheckDiagnose = () => diagnose.recheck()
narapyRulesToggle.addEventListener('change', () => {
  saveRulesOn(narapyRulesToggle.checked)
  diagnose.recheck()
})

const runner = initRunner(
  editor,
  () => {
    // 実行前に現在の内容をストアへ同期（エディタが実際に表示しているパスへ、issue #45 L1）
    updateFileContent(fileSwitcher.getEditorPath(), getValue(editor))
    return getAllFilesForRun()
  },
  (json) => stepperController.onTraceResult(json),
  () => stepperController.invalidate(),
  (json) => exerciseController.onGradeResult(json),
  layout.ensureLogPanelVisible,
  () => missingCallLint.getRunWarnings(),
  () => diagnose.getProblemsBeforeRun(),
  async () => {
    if (autoFormatToggle.checked) await formatController.formatQuietly()
  },
)
setRunBlocked = runner.setRunBlocked

gradeBtn.addEventListener('click', () => {
  const testCode = exerciseController.getTestCode()
  const entryPath = exerciseController.getEntryPath()
  if (testCode === null || entryPath === null) return
  // エディタで問題文やtest.pyを開いていても常に採点対象ファイルを採点するため、
  // エディタの表示中パスとは無関係にentryPathの「今の」内容をストアから読む
  // （issue #65 レビュー指摘対応）。まずエディタの今の内容をストアへ同期する。
  updateFileContent(fileSwitcher.getEditorPath(), getValue(editor))
  const entryFile = getFiles().find(f => f.path === entryPath)
  const code = entryFile?.content.kind === 'text' ? entryFile.content.data : ''
  runner.runGradeMode(code, testCode, entryPath)
})

const outputLog = document.getElementById('outputLog') as HTMLElement
const fontControls = initFontSizeControls(
  (size) => {
    editor.updateOptions({ fontSize: size })
    outputLog.style.fontSize = `${size}px`
  },
  () => instructorController.fontProfile(),
)

const instructorBaselineButton = initInstructorBaselineButton(instructorController)

instructorController.setStateChangeListener(() => {
  fontControls.refresh()
  syncInstructorMenuItem(instructorController.isOn())
  instructorBaselineButton.sync()
  missingCallLint.onSuppressedChanged()
  diagnose.onSuppressedChanged()
  syntaxHighlight.refresh()
})

// --- プロジェクトバー (issue #86) ---
// 作成・切替・削除・取り込みのすべてが同じ手順（applyProjectSwitch）でエディタと各UIを揃える。
const switchDeps: ApplyProjectSwitchDeps = {
  refreshExplorer,
  getActiveFile,
  getActiveContent,
  openProjectFile: openProjectFileWithReset,
  setEditorFileName: (path: string) => { editorFileName.textContent = path },
  refreshProjectBar: () => projectBar.refresh(),
  clearLog,
  getExercise: getCurrentExercise,
  restoreExercise: (saved) => exerciseController.restoreExercise(saved),
}

// 実行中の結果（ステップ実行・採点・出力）が切替後のプロジェクトに混ざらないよう、
// 実行中は切り替えない
function canChangeProject(): boolean {
  if (!runner.isRunning()) return true
  appendLog('実行中はプロジェクトを切り替えられません。停止してから操作してください', 'warn')
  projectBar.refresh()
  return false
}

function createNewProject(): void {
  if (!canChangeProject()) return
  createProject(DEFAULT_PROJECT_TITLE)
  applyProjectSwitch(switchDeps)
  const titleInput = document.getElementById('projectTitleInput') as HTMLInputElement
  titleInput.focus()
  titleInput.select()
}

const projectBar = initProjectBar(document, {
  listProjects,
  getCurrent: getCurrentProject,
  onCreate: createNewProject,
  onSwitch: (id) => {
    if (!canChangeProject()) return
    if (switchProject(id)) applyProjectSwitch(switchDeps)
    else projectBar.refresh()
  },
  onRename: (title) => { renameProject(title) },
  onShare: () => {
    void openShareModal({
      getState: async () => {
        // エディタが実際に表示しているパスへ同期してから読む（保存ボタンと同じ手順）
        updateFileContent(fileSwitcher.getEditorPath(), getValue(editor))
        await flushStore()
        return { files: getFiles(), directories: getDirectories(), activeFile: getActiveFile() }
      },
      isExercise: () => getCurrentExercise() !== undefined,
    })
  },
  onDelete: (id) => {
    if (!canChangeProject()) return
    const target = listProjects().find(p => p.id === id)
    if (!target) return
    if (!window.confirm(`プロジェクト「${target.title}」を削除しますか？この操作は取り消せません。`)) return
    if (deleteProject(id)) applyProjectSwitch(switchDeps)
  },
})

// --- プロジェクトを開く (.narapy / .exercise) ---
// 現在のプロジェクトは上書きせず、新しいプロジェクトとして取り込む
const importProjectBtn = document.getElementById('importProjectBtn') as HTMLButtonElement
importProjectBtn.addEventListener('click', () => {
  openNarapyFilePicker(
    (project, fileName) => {
      if (!canChangeProject()) return
      createProject(titleFromFileName(fileName), {
        files: project.files,
        directories: project.directories,
        activeFile: project.activeFile,
        exercise: project.exercise,
      })
      applyProjectSwitch(switchDeps)
    },
    (message) => window.alert(message),
  )
})

// --- プロジェクトを保存 (.narapy) ---
const exportProjectBtn = document.getElementById('exportProjectBtn') as HTMLButtonElement
exportProjectBtn.addEventListener('click', async () => {
  // エディタが実際に表示しているパスへ同期する（issue #45 L1）
  updateFileContent(fileSwitcher.getEditorPath(), getValue(editor))
  await flushStore()
  downloadNarapyProject({
    version: 2,
    files: getFiles().map(f => ({
      path: f.path,
      content: f.content.kind === 'text'
        ? { kind: 'text', data: f.content.data }
        : { kind: 'binary', data: f.content.data, mime: f.content.mime },
    })),
    directories: getDirectories().map(d => ({ path: d.path })),
    activeFile: getActiveFile(),
  }, buildDownloadFileName(getCurrentProject().title, new Date()))
})

initAbout()
initEditorSettingsDialog()

// 新規プロジェクトの作成はプロジェクトバーの「新規」から行う (issue #86)
initHamburgerMenu([
  createInstructorMenuAction(instructorController),
])

// 実行ログのエラーカードのバッジを押すと、エディタのその行へ移る
setJumpToLineHook(line => {
  editor.setPosition({ lineNumber: line, column: 1 })
  editor.revealLineInCenterIfOutsideViewport(line)
  editor.focus()
})
