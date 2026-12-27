import { type WorkerMessage, type RunFile, type RunPayload, type TurtleCommands } from '../types'
import type { EditorInstance } from '../editor/index'
import { appendLog, appendErrorBlock, clearLog, getLogText } from './log'
import { findRunHint, keepRunHints } from './runHints'
import type { RunHints } from './runHints'
import type { ProblemItem } from '../problems/problemView'
import { getValue } from '../editor/index'
import { translatePythonError } from './errorTranslator'
import { showFigureModal } from './figureModal'
import { showTurtleModal } from './turtleModal'
import type { InputPromptHandle } from './inputPrompt'
import { handleInputRequest, type InputRequestDeps } from './inputRequest'
import { RUN_MODE_BTN_STYLE, RUN_STYLE, STOP_MODE_BTN_STYLE, STOP_STYLE } from './buttonStyles'
import { RUN_MODES, loadRunMode, saveRunMode } from './runMode'
import type { RunMode } from './runMode'
import { initRunModeMenu } from './runModeMenu'
import { setRunStatus, type RunStatus } from './runStatus'
import { routeRun } from '../pygame/detect'
import { showPygameModal } from '../pygame/pygameModal'
import { confirmPygameRun } from '../pygame/sharedLinkGuard'
import { setIconLabel } from '../ui/icon'

// 60 秒間応答がなければ Worker を強制終了する
const EXECUTION_TIMEOUT_MS = 60_000
// KeyboardInterrupt 後、800ms 以内に完了しなければ強制終了にフォールバック
const INTERRUPT_FALLBACK_MS = 800

function createWorker(): Worker {
  return new Worker(
    new URL('../pyodide.worker.ts', import.meta.url),
    { type: 'module' },
  )
}

export interface RunnerHandle {
  // ステップ実行トレースを開始する（src/stepper/controller.ts から呼ばれる）。
  // 実行中は何もしない（通常実行中にステップ実行を割り込ませない）。
  runTraceMode: () => void
  // 実行ボタンを押したのと同じ動作（実行中なら停止）。キーボードショートカット用
  triggerRun: () => void
  // 演習の採点を開始する（src/exercise/controller.ts から呼ばれる、issue #65）。
  // 通常実行と同じタイムアウト・停止ボタンの仕組みをそのまま利用する。
  // code はエディタの表示中ファイルではなく、演習が採点対象と定めたファイルの内容を
  // 呼び出し側が明示的に渡す（問題文やtest.pyを開いたまま採点ボタンを押す事故を防ぐため）。
  // entryPath はそのファイルのプロジェクト内相対パス（trace/normalには影響しない）
  runGradeMode: (code: string, testCode: string, entryPath: string) => void
  // 実行中か。実行中のプロジェクト切替を止める判定に使う(issue #86)
  isRunning: () => boolean
  // 直すまで実行できないエラーがあるとき、理由（ボタンの説明に出す）を渡して実行・ステップ実行を無効にする。
  // null で解除。実行中は停止ボタンを使えるよう無効にしない
  setRunBlocked: (reason: string | null) => void
}

export function initRunner(
  editor: EditorInstance,
  getRunFiles: () => { files: RunFile[]; directories: string[] },
  onTrace?: (json: string) => void,
  // 通常実行・ステップ実行のどちらを開始する場合でも、古いステップ実行結果
  // （行ハイライト・変数一覧）を残さないよう呼び出す（stepper/controller.ts の invalidate）
  onRunStart?: () => void,
  onGradeResult?: (json: string) => void,
  // input() の入力欄を見せるため、折りたたまれた実行ログを開く
  ensureLogVisible: () => void = () => {},
  // 実行ログに出す警告（() の付け忘れなど）。採点は entryPath のファイルが対象で行番号が合わないため出さない
  getRunWarnings: () => readonly string[] = () => [],
  // 実行・ステップ実行の前に呼ぶ。文法エラーなど直すまで実行できない問題があれば、その件数ぶん返す
  findProblems: () => Promise<readonly ProblemItem[]> = () => Promise.resolve([]),
  // 実行・ステップ実行の最初に呼ぶ（自動整形など）。終わってからエラー検査と実行に進む
  beforeRun: () => Promise<void> = () => Promise.resolve(),
): RunnerHandle {
  const runBtn     = document.getElementById('runBtn')     as HTMLButtonElement
  const copyLogBtn = document.getElementById('copyLogBtn') as HTMLButtonElement
  const runModeBtn = document.getElementById('runModeBtn') as HTMLButtonElement
  const runModeMenuEl = document.getElementById('runModeMenu') as HTMLElement
  const gradeBtn   = document.getElementById('gradeBtn')   as HTMLButtonElement | null

  let worker  = createWorker()
  let running = false

  // Worker ごとに SAB が変わるのでクロージャで管理
  let inputStatus: Int32Array | null = null
  let inputData: Uint8Array | null = null
  let interruptBuffer: Uint8Array | null = null
  let executionTimeoutId: ReturnType<typeof setTimeout> | null = null
  let openInputPrompt: InputPromptHandle | null = null
  // ステップ実行の注記（入力値は再生で確認できる旨）を1回の実行につき1度だけ出す
  let traceNoteShown = false
  // 停止操作のたびに増やす世代カウンタ。gracefulStop の 800ms フォールバックが
  // 発火する前に「停止→即座に再実行」されると、古いタイマーが新しい実行を
  // 誤って hardStop してしまうため、世代が一致する場合のみ実行する。
  let runGeneration = 0

  function clearExecutionTimeout(): void {
    if (executionTimeoutId !== null) {
      clearTimeout(executionTimeoutId)
      executionTimeoutId = null
    }
  }

  function armExecutionTimeout(): void {
    clearExecutionTimeout()
    executionTimeoutId = setTimeout(() => {
      if (!running) return
      hardStop()
      appendLog(`--- タイムアウト（${EXECUTION_TIMEOUT_MS / 1000}秒）で強制停止しました ---`, 'warn')
    }, EXECUTION_TIMEOUT_MS)
  }

  // outcome は停止後にヘッダーへ残すステータス（停止操作なら idle、完了なら done、失敗なら error）
  function setRunning(state: boolean, outcome: RunStatus = 'idle'): void {
    running = state
    if (state) {
      runGeneration++
      runBtn.className = STOP_STYLE
      runModeBtn.className = STOP_MODE_BTN_STYLE
      setIconLabel(runBtn, 'stop', '停止')
      armExecutionTimeout()
    } else {
      runBtn.className = RUN_STYLE
      runModeBtn.className = RUN_MODE_BTN_STYLE
      renderRunLabel()
      clearExecutionTimeout()
    }
    // 実行中は採点の開始を割り込ませない（通常実行中に重ねて走らせると
    // Worker への postMessage が競合するため）
    if (gradeBtn) gradeBtn.disabled = state
    refreshRunButtons()
    setRunStatus(state ? 'running' : outcome)
  }

  // 実行ボタンは「実行」「ステップ実行」の 2 種類を ▾ で切り替える。選んだ種類は次回も使う
  let runMode: RunMode = loadRunMode()
  const runModeMenu = initRunModeMenu({ toggleBtn: runModeBtn, menu: runModeMenuEl }, mode => {
    runMode = mode
    saveRunMode(mode)
    runModeMenu.setMode(mode)
    if (!running) renderRunLabel()
    refreshRunButtons()
  })
  runModeMenu.setMode(runMode)

  function renderRunLabel(): void {
    setIconLabel(runBtn, RUN_MODES[runMode].icon, RUN_MODES[runMode].label)
  }

  // 実行ボタンの有効/無効は、実行中・Pygame 表示中・エラーで止めている状態から決める
  let blockedReason: string | null = null
  function refreshRunButtons(): void {
    const blocked = !running && blockedReason !== null
    runBtn.disabled = pygameOpen || blocked
    runBtn.title = running ? '' : blocked ? (blockedReason ?? '') : RUN_MODES[runMode].title
    // 実行中・Pygame 表示中に種類を変えても次の実行まで効かないので、切り替えられないようにする
    runModeBtn.disabled = running || pygameOpen
    if (running || pygameOpen) runModeMenu.close()
  }

  // Worker を終了して再生成する（メモリ枯渇・タイムアウト・フォールバック用）
  function hardStop(): void {
    clearExecutionTimeout()
    worker.terminate()
    worker = createWorker()
    inputStatus = null
    inputData = null
    interruptBuffer = null
    // 開いたままの input() 入力欄は古い worker 宛の入力待ちなので閉じる。
    // dismiss() が呼ぶ close() は同期実行され、handleInputRequest の続きは
    // その後のマイクロタスクで走るため、そちらが参照する
    // inputStatus/inputData/running は既にここで更新済みの値を見る。
    openInputPrompt?.dismiss()
    openInputPrompt = null
    attachWorkerHandlers()
    setRunning(false)
  }

  // interrupt buffer で KeyboardInterrupt を注入し、800ms 後も停止していなければ hardStop
  function gracefulStop(sendSignal = true): void {
    if (interruptBuffer && sendSignal) {
      interruptBuffer[0] = 2 // SIGINT → Python が KeyboardInterrupt を発生させる
    }
    const generation = runGeneration
    setTimeout(() => {
      // 800ms の間に停止→再実行されていたら世代が変わっているので誤爆させない
      if (running && runGeneration === generation) hardStop()
    }, INTERRUPT_FALLBACK_MS)
  }

  // 実行中の停止操作
  function stopExecution(): void {
    if (!running) return
    if (interruptBuffer) {
      // Pyodide が準備済みであれば graceful stop を試みる
      // input() の入力待ち中は Worker が Atomics.wait で止まっており SIGINT が届かないため、
      // 入力欄を閉じて待機を解除する（Python 側で KeyboardInterrupt になる）。
      // SIGINT も立てると KeyboardInterrupt が二重に出得るので、この場合は立てない
      const waitingForInput = openInputPrompt !== null
      gracefulStop(!waitingForInput)
      openInputPrompt?.dismiss()
      appendLog('--- 停止シグナルを送信しました ---', 'info')
    } else {
      // Pyodide 初期化中は interrupt buffer が未取得なので即座に強制停止
      hardStop()
      appendLog('--- 実行を強制停止しました ---', 'info')
    }
  }

  const inputRequestDeps: InputRequestDeps = {
    getBuffers: () => (inputStatus && inputData ? { status: inputStatus, data: inputData } : null),
    isRunning: () => running,
    pauseTimeout: clearExecutionTimeout,
    resumeTimeout: armExecutionTimeout,
    ensureLogVisible,
    consumeTraceNote: () => {
      if (traceNoteShown) return false
      traceNoteShown = true
      return true
    },
    onOpen: (handle) => { openInputPrompt = handle },
  }

  function attachWorkerHandlers(): void {
    worker.onmessage = (event: MessageEvent<WorkerMessage>) => {
      const msg = event.data

      if (msg.type === 'input_sab') {
        inputStatus = new Int32Array(msg.sab, 0, 1)
        inputData   = new Uint8Array(msg.sab, 4)
        return
      }

      if (msg.type === 'interrupt_sab') {
        interruptBuffer = new Uint8Array(msg.sab)
        return
      }

      if (msg.type === 'input_request') {
        void handleInputRequest(inputRequestDeps, msg.prompt, msg.preview)
        return
      }

      if (msg.type === 'loading') {
        appendLog(msg.payload, 'info')
        return
      }

      if (msg.type === 'image') {
        showFigureModal(msg.payload, msg.title)
        return
      }

      if (msg.type === 'turtle') {
        showTurtleModal(JSON.parse(msg.payload) as TurtleCommands)
        return
      }

      if (msg.type === 'trace') {
        onTrace?.(msg.payload)
        return
      }

      if (msg.type === 'grade') {
        onGradeResult?.(msg.payload)
        return
      }

      if (msg.type === 'stdout') {
        appendLog(msg.payload, 'output')
      } else if (msg.type === 'result') {
        // 最後の式の値は表示しない（issue #120）。実行終了の合図としてのみ使う
        setRunning(false, 'done')
      } else if (msg.type === 'error') {
        // KeyboardInterrupt は停止操作によるものなので通常のエラー表示をしない
        const interrupted = msg.payload.includes('KeyboardInterrupt')
        if (interrupted) {
          appendLog('--- 実行を停止しました ---', 'info')
        } else {
          const translated = translatePythonError(msg.payload)
          if (translated) {
            const known = findRunHint(runHints, lastRunLines.join('\n'), translated.rawMessage)
            appendErrorBlock({ ...translated, raw: msg.payload, known }, known ? runHints.lines : lastRunLines)
          } else {
            appendLog(`[エラー] ${msg.payload}`, 'error')
          }
        }
        setRunning(false, interrupted ? 'idle' : 'error')
      }
    }

    worker.onerror = (err: ErrorEvent) => {
      appendLog(`[Worker エラー] ${err.message}`, 'error')
      setRunning(false, 'error')
    }
  }

  attachWorkerHandlers()

  // pygame はメインスレッドの専用 Pyodide でモーダル内に実行する（issue #73）。
  // 開いている間はエディタを編集不可にし、二重起動も防ぐ。
  let pygameOpen = false
  let pygameConfirming = false
  async function openPygame(code: string, project: { files: RunFile[]; directories: string[] }): Promise<void> {
    if (pygameOpen || pygameConfirming) return
    // 共有リンク由来のコードは、ページ本体で動く pygame を初めて実行する前に確認する
    pygameConfirming = true
    let approved = false
    try {
      approved = await confirmPygameRun()
    } finally {
      pygameConfirming = false
    }
    if (!approved || pygameOpen) return
    onRunStart?.()
    clearLog()
    appendLog('--- 実行開始（Pygame） ---', 'info')
    getRunWarnings().forEach(line => appendLog(line, 'warn'))
    showPygameModal(code, project, {
      onOpen: () => {
        pygameOpen = true
        editor.updateOptions({ readOnly: true })
        refreshRunButtons()
      },
      onClose: () => {
        pygameOpen = false
        editor.updateOptions({ readOnly: false })
        refreshRunButtons()
        editor.focus()
      },
    })
  }

  // エラーカードに抜粋を出すため、直近に実行したコードの行を覚えておく
  let lastRunLines: readonly string[] = []
  // 実行前の診断で見つけた原因。実行時エラーの説明に使う
  let runHints: RunHints = { code: '', items: [], lines: [] }

  function startRun(mode: 'normal' | 'trace' | 'grade' = 'normal', gradeCode?: string, testCode?: string, entryPath?: string): void {
    if (running || pygameOpen || pygameConfirming) return

    // grade モードはエディタの表示中ファイルではなく、呼び出し側が明示的に渡した
    // 採点対象ファイルの内容を使う（issue #65 レビュー指摘対応）
    const code = mode === 'grade' ? (gradeCode ?? '').trim() : getValue(editor).trim()
    if (!code) {
      // grade は採点ボタンを押しても無言で何も起きないと故障に見えるため、
      // 通常実行と違いログへ理由を残す（採点対象ファイルの削除・リネーム等で空になるケース）。
      // 他の採点開始経路と同様にclearLog()してから出す（前回の実行結果の下に付かないように）
      if (mode === 'grade') {
        clearLog()
        appendLog('[採点エラー] 採点対象のファイルが空です', 'error')
      }
      return
    }

    lastRunLines = code.split('\n')
    const project = getRunFiles()
    const route = routeRun(mode, code, testCode, project.files)
    if (route.kind === 'pygame') {
      void openPygame(code, project)
      return
    }
    if (route.kind === 'unsupported') {
      // 押しても無言で何も起きないと故障に見えるため、理由をログへ残す
      clearLog()
      appendLog(route.message, 'warn')
      return
    }

    onRunStart?.()
    // stderr 出力で running が false になった状態で入力待ちが残っている場合は、
    // 古い実行を Worker ごと破棄する（clearLog 経由の KeyboardInterrupt の error メッセージが
    // 新しい実行を停止扱いにしてしまうのを防ぐ）
    if (openInputPrompt) hardStop()
    traceNoteShown = false
    setRunning(true)
    clearLog()
    appendLog(mode === 'grade' ? '--- 採点開始 ---' : '--- 実行開始 ---', 'info')
    if (mode !== 'grade') getRunWarnings().forEach(line => appendLog(line, 'warn'))
    const { files, directories } = project
    worker.postMessage({ type: 'run', code, files, directories, mode, testCode, entryPath } satisfies RunPayload)
  }

  // 直すまで実行できないエラーがあるときは実行せず、カードを見るよう案内する
  let checking = false
  function startChecked(mode: 'normal' | 'trace'): void {
    if (running || pygameOpen || pygameConfirming || checking) return
    checking = true
    beforeRun()
      .catch(() => undefined)
      .then(() => findProblems())
      .catch((): readonly ProblemItem[] => [])
      .then(problems => {
        const source = getValue(editor)
        runHints = keepRunHints(source.trim(), problems, source.split('\n'))
        if (!problems.some(p => p.severity === 'error')) {
          startRun(mode)
          return
        }
        // 入力直後で診断の反映が間に合わなかった場合。検査し直した結果でカードとボタンは更新済み
        ensureLogVisible()
      })
      .finally(() => { checking = false })
  }

  // ボタンとショートカット共通。ボタンが無効のまま（入力直後で診断の反映待ち）でも、ショートカットは
  // 検査し直した結果で実行できるようにするため、ボタンの click を経由せずここを呼ぶ
  function triggerRun(): void {
    if (running) {
      stopExecution()
      return
    }
    startChecked(runMode)
  }

  runBtn.addEventListener('click', triggerRun)

  copyLogBtn.addEventListener('click', async () => {
    const text = getLogText()
    if (!text) return
    await navigator.clipboard.writeText(text)
    const originalNodes = Array.from(copyLogBtn.childNodes, node => node.cloneNode(true))
    setIconLabel(copyLogBtn, 'check', 'コピーしました')
    copyLogBtn.classList.add('text-success')
    setTimeout(() => {
      copyLogBtn.replaceChildren(...originalNodes)
      copyLogBtn.classList.remove('text-success')
    }, 1500)
  })

  // 保存されていた種類をボタンの表示に反映する
  renderRunLabel()
  refreshRunButtons()

  return {
    runTraceMode: () => startChecked('trace'),
    triggerRun,
    runGradeMode: (code, testCode, entryPath) => startRun('grade', code, testCode, entryPath),
    setRunBlocked: (reason) => {
      blockedReason = reason
      refreshRunButtons()
    },
    isRunning: () => running,
  }
}
