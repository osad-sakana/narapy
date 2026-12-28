import * as monaco from 'monaco-editor'
import { describeCompletion } from './completionLabel'
import { describeOrigin } from './completionOrigin'
import { lookupJaDoc } from './jaDocs'
import type { CompletionWorkerOut, RawCompletion } from './completionMeta'
import type { SourceFile } from '../lib/projectFiles'
import { createFormatRequester } from '../format/requester'
import type { FormatResult } from '../format/result'
import { createLintRequester } from '../lint/requester'
import type { LintResult } from '../lint/result'
import { createDiagnoseRequester, type DiagnoseOptions } from '../lint/diagnoseRequester'
import type { DiagnoseResult } from '../lint/diagnoseResult'
import { createNameMarksRequester } from '../names/requester'
import type { NameMarksResult } from '../names/result'
import { createTypeLabelsRequester } from '../typeLabels/requester'
import type { TypeLabelsResult } from '../typeLabels/result'

type WorkerOut =
  | CompletionWorkerOut
  | { type: 'formatted'; id: number; result: unknown }
  | { type: 'format_error'; id: number }
  | { type: 'linted'; id: number; result: unknown }
  | { type: 'lint_error'; id: number }
  | { type: 'names_done'; id: number; result: unknown }
  | { type: 'names_error'; id: number }
  | { type: 'types_done'; id: number; result: unknown }
  | { type: 'types_error'; id: number }
  | { type: 'modules_loaded' }
  | { type: 'diagnosed'; id: number; result: unknown }
  | { type: 'diagnose_error'; id: number }

type PendingEntry = {
  resolve: (items: monaco.languages.CompletionItem[]) => void
  range: monaco.IRange
  afterDot: boolean
  timer: ReturnType<typeof setTimeout>
}

const KIND_MAP: Record<string, monaco.languages.CompletionItemKind> = {
  keyword:   monaco.languages.CompletionItemKind.Keyword,
  function:  monaco.languages.CompletionItemKind.Function,
  class:     monaco.languages.CompletionItemKind.Class,
  module:    monaco.languages.CompletionItemKind.Module,
  instance:  monaco.languages.CompletionItemKind.Variable,
  statement: monaco.languages.CompletionItemKind.Variable,
  param:     monaco.languages.CompletionItemKind.Field,
}

function toKind(type: string): monaco.languages.CompletionItemKind {
  return KIND_MAP[type] ?? monaco.languages.CompletionItemKind.Text
}

const STATIC_KEYWORDS = [
  'False','None','True','and','as','assert','async','await','break','class',
  'continue','def','del','elif','else','except','finally','for','from',
  'global','if','import','in','is','lambda','nonlocal','not','or','pass',
  'raise','return','try','while','with','yield',
]
const STATIC_BUILTINS = [
  'abs','all','any','bin','bool','breakpoint','bytearray','bytes','callable',
  'chr','compile','complex','delattr','dict','dir','divmod','enumerate','eval',
  'exec','filter','float','format','frozenset','getattr','globals','hasattr',
  'hash','help','hex','id','input','int','isinstance','issubclass','iter','len',
  'list','locals','map','max','memoryview','min','next','object','oct','open',
  'ord','pow','print','property','range','repr','reversed','round','set',
  'setattr','slice','sorted','staticmethod','str','sum','super','tuple','type',
  'vars','zip',
]
const STATIC_EXCEPTIONS = [
  'Exception','ValueError','TypeError','IndexError','KeyError','AttributeError',
  'ImportError','StopIteration','RuntimeError','NotImplementedError',
  'ZeroDivisionError','FileNotFoundError',
]

function staticItem(
  name: string,
  kind: monaco.languages.CompletionItemKind,
  description: string,
  range: monaco.IRange,
): monaco.languages.CompletionItem {
  return { label: { label: name, description }, kind, insertText: name, filterText: name, range }
}

// label.detail は名前の直後に常時表示される（item.detail は詳細パネルを開かないと見えない）
function originSuffix(item: RawCompletion): string | undefined {
  const origin = describeOrigin(item)
  return origin === '' ? undefined : `  ${origin}`
}

// _ で始まる内部名（__all__ や _acos 等）は一覧の後ろへ回し、使う頻度の高い名前を先に出す
function sortKey(name: string): string {
  return `${name.startsWith('_') ? '1' : '0'}${name}`
}

function labelText(item: monaco.languages.CompletionItem): string {
  return typeof item.label === 'string' ? item.label : item.label.label
}

// `random.` のようにドットの後ろでは、キーワードや組み込み関数は的外れなので出さない
function buildStaticItems(range: monaco.IRange, afterDot: boolean): monaco.languages.CompletionItem[] {
  if (afterDot) return []
  const { Keyword, Function, Class } = monaco.languages.CompletionItemKind
  return [
    ...STATIC_KEYWORDS.map((kw) => staticItem(kw, Keyword, 'キーワード', range)),
    ...STATIC_BUILTINS.map((fn) => staticItem(fn, Function, '組み込み関数', range)),
    ...STATIC_EXCEPTIONS.map((ex) => staticItem(ex, Class, '組み込みクラス', range)),
  ]
}

// コード長がこれを超えたらjedi解析をスキップ（DoS対策）
const CODE_MAX_CHARS = 200_000
// 未解決リクエストの上限（超えたら最古をフォールバック解決してリソース枯渇を防ぐ）
const PENDING_MAX = 5
// hover / 引数ヘルプの応答待ち上限
const QUERY_TIMEOUT_MS = 2000
// 日本語の識別子（obj.名前）もドット直後として扱う
const AFTER_DOT = /\.\s*[\p{L}\p{N}_]*$/u

let worker: Worker | null = null
let workerReady = false
let nextId = 0
const moduleListeners = new Set<() => void>()

// import されたパッケージを Worker が読み込み終えたら呼ぶ
export function onModulesLoaded(listener: () => void): void {
  moduleListeners.add(listener)
}
const pending = new Map<number, PendingEntry>()
const queries = new Map<number, { resolve: (value: unknown) => void; timer: ReturnType<typeof setTimeout> }>()

function settleQuery(id: number, value: unknown): void {
  const q = queries.get(id)
  if (!q) return
  queries.delete(id)
  clearTimeout(q.timer)
  q.resolve(value)
}

// 種別ごとに最新の 1 件だけ待つ。Worker は同期実行で 1 件ずつしか処理できないため、
// Monaco が捨てた古い hover が補完のタイムアウトを巻き込まないようにする
const latestQuery = new Map<string, number>()

// hover / 引数ヘルプの問い合わせ。
// 取り消し済み・Worker 未準備・長大コード・タイムアウト・失敗・後続の問い合わせに置き換えられたときは null
export function queryWorker(
  type: 'hover' | 'signature',
  model: monaco.editor.ITextModel,
  position: monaco.IPosition,
  token: monaco.CancellationToken,
): Promise<unknown> {
  if (token.isCancellationRequested || !workerReady) return Promise.resolve(null)
  const code = model.getValue()
  if (code.length > CODE_MAX_CHARS) return Promise.resolve(null)
  const id = ++nextId
  const previous = latestQuery.get(type)
  if (previous !== undefined) settleQuery(previous, null)
  latestQuery.set(type, id)
  return new Promise((resolve) => {
    const timer = setTimeout(() => settleQuery(id, null), QUERY_TIMEOUT_MS)
    queries.set(id, { resolve, timer })
    postToWorker({
      type, id, code, line: position.lineNumber, col: position.column - 1,
    })
  })
}

// 整形は補完とは別管理（id は nextId を共有するので衝突しない）。
// 初回は autopep8 の導入を含むため補完より長く待つ。上限は pycodestyle が WASM 上で
// 補完 Worker を長く塞がないよう、補完(200k)より小さくしている
const FORMAT_TIMEOUT_MS = 30_000
const FORMAT_MAX_CHARS = 50_000
const formatRequester = createFormatRequester({
  nextId: () => ++nextId,
  post: (message) => postToWorker(message),
  timeoutMs: FORMAT_TIMEOUT_MS,
  maxChars: FORMAT_MAX_CHARS,
})

// () 付け忘れの検査も補完とは別管理。ast.parse だけなので短い時間で返る
const LINT_TIMEOUT_MS = 5_000
const lintRequester = createLintRequester({
  nextId: () => ++nextId,
  post: (message) => postToWorker(message),
  timeoutMs: LINT_TIMEOUT_MS,
  maxChars: CODE_MAX_CHARS,
})

// 入力中の構文チェックも別管理。compile と ast だけなので短い時間で返る
const DIAGNOSE_TIMEOUT_MS = 5_000
const diagnoseRequester = createDiagnoseRequester({
  nextId: () => ++nextId,
  post: (message) => postToWorker(message),
  timeoutMs: DIAGNOSE_TIMEOUT_MS,
  maxChars: CODE_MAX_CHARS,
})

// 名前の下線のための解決も別管理。lint と同じく ast.parse だけなので短い時間で返る
const NAMES_TIMEOUT_MS = 5_000
const nameMarksRequester = createNameMarksRequester({
  nextId: () => ++nextId,
  post: (message) => postToWorker(message),
  timeoutMs: NAMES_TIMEOUT_MS,
  maxChars: CODE_MAX_CHARS,
})

// 型の推論は jedi を使うので、初回の解析を見込んで長めに待つ
const TYPES_TIMEOUT_MS = 10_000
const typeLabelsRequester = createTypeLabelsRequester({
  nextId: () => ++nextId,
  post: (message) => postToWorker(message),
  timeoutMs: TYPES_TIMEOUT_MS,
  maxChars: CODE_MAX_CHARS,
})

let sourceFiles: () => readonly SourceFile[] = () => []
// Worker に最後に送った内容。同じなら送り直さない
let sentFiles = '[]'

/** 別ファイルに分けた関数やクラスも推論できるように、エクスプローラーの .py を渡してもらう */
export function setSourceFilesProvider(provider: () => readonly SourceFile[]): void {
  sourceFiles = provider
}

// postMessage は順に届くので、要求の直前に送れば、その要求は新しいファイルで処理される
function postToWorker(message: object): void {
  const target = getOrCreateWorker()
  const files = sourceFiles()
  const serialized = JSON.stringify(files)
  if (serialized !== sentFiles) {
    sentFiles = serialized
    target.postMessage({ type: 'files', files })
  }
  target.postMessage(message)
}

// pending エントリをタイマーごとキャンセルして静的候補で解決する
function evictEntry(id: number): void {
  const entry = pending.get(id)
  if (!entry) return
  pending.delete(id)
  clearTimeout(entry.timer)
  entry.resolve(buildStaticItems(entry.range, entry.afterDot))
}

// Worker クラッシュ時に全 pending を解決してワーカーを再生成可能な状態にする（HIGH-2）
function handleWorkerFailure(): void {
  for (const [id] of pending) evictEntry(id)
  for (const [id] of queries) settleQuery(id, null)
  formatRequester.failAll()
  lintRequester.failAll()
  diagnoseRequester.failAll()
  nameMarksRequester.failAll()
  typeLabelsRequester.failAll()
  worker?.terminate()
  worker = null
  workerReady = false
  sentFiles = '[]'
}

function getOrCreateWorker(): Worker {
  if (worker) return worker

  worker = new Worker(
    new URL('../completion.worker.ts', import.meta.url),
    { type: 'module' },
  )

  worker.onmessage = (event: MessageEvent<WorkerOut>) => {
    const msg = event.data
    if (msg.type === 'ready') {
      workerReady = true
      return
    }
    if (msg.type === 'modules_loaded') {
      moduleListeners.forEach((listener) => listener())
      return
    }
    if (msg.type === 'query_result') {
      settleQuery(msg.id, msg.value)
      return
    }
    if (formatRequester.handle(msg)) return
    if (lintRequester.handle(msg)) return
    if (diagnoseRequester.handle(msg)) return
    if (nameMarksRequester.handle(msg)) return
    if (typeLabelsRequester.handle(msg)) return
    const entry = pending.get(msg.id)
    if (!entry) return
    clearTimeout(entry.timer)
    pending.delete(msg.id)

    if (msg.type === 'completions') {
      const jediItems = msg.items.map((item) => ({
        label: { label: item.name, detail: originSuffix(item), description: describeCompletion(item) },
        kind: toKind(item.type),
        insertText: item.name,
        filterText: item.name,
        sortText: sortKey(item.name),
        // 候補にフォーカスしたときの詳細欄。日本語辞書にあるものだけ出す
        documentation: lookupJaDoc(item.fullName)?.summary,
        range: entry.range,
      }))
      const jediNames = new Set(msg.items.map((i) => i.name))
      const extras = buildStaticItems(entry.range, entry.afterDot).filter(
        (item) => !jediNames.has(labelText(item)),
      )
      entry.resolve([...jediItems, ...extras])
    } else {
      entry.resolve(buildStaticItems(entry.range, entry.afterDot))
    }
  }

  worker.onerror = (event) => {
    console.error('completion worker error:', event.message)
    handleWorkerFailure()
  }

  worker.onmessageerror = () => {
    handleWorkerFailure()
  }

  return worker
}

export function requestFormat(code: string): Promise<FormatResult> {
  return formatRequester.request(code)
}

export function requestLint(code: string): Promise<LintResult> {
  return lintRequester.request(code)
}

export function requestDiagnose(code: string, options?: DiagnoseOptions): Promise<DiagnoseResult> {
  return diagnoseRequester.request(code, options)
}

export function requestNameMarks(code: string): Promise<NameMarksResult> {
  return nameMarksRequester.request(code)
}

export function requestTypeLabels(code: string): Promise<TypeLabelsResult> {
  return typeLabelsRequester.request(code)
}

// import が書かれたら、補完の要求を待たずにそのパッケージの読み込みを Worker に頼む
export function preloadImports(code: string, cursorLine: number): void {
  if (code.length > CODE_MAX_CHARS) return
  postToWorker({ type: 'preload', code, line: cursorLine })
}

export function registerPythonCompletion(): monaco.IDisposable {
  getOrCreateWorker()

  return monaco.languages.registerCompletionItemProvider('python', {
    triggerCharacters: ['.'],
    async provideCompletionItems(model, position) {
      const word = model.getWordUntilPosition(position)
      const range: monaco.IRange = {
        startLineNumber: position.lineNumber,
        endLineNumber: position.lineNumber,
        startColumn: word.startColumn,
        endColumn: word.endColumn,
      }

      const lineHead = model.getValueInRange({
        startLineNumber: position.lineNumber, startColumn: 1,
        endLineNumber: position.lineNumber, endColumn: position.column,
      })
      const afterDot = AFTER_DOT.test(lineHead)

      if (!workerReady) {
        return { suggestions: buildStaticItems(range, afterDot) }
      }

      const code = model.getValue()
      if (code.length > CODE_MAX_CHARS) {
        return { suggestions: buildStaticItems(range, afterDot) }
      }

      const id = ++nextId
      const line = position.lineNumber   // jedi: 1-based
      const col = position.column - 1   // jedi: 0-based

      return new Promise<monaco.languages.CompletionList>((resolve) => {
        // 上限超えは最古エントリをタイマーごと破棄してから登録（MEDIUM-1）
        if (pending.size >= PENDING_MAX) {
          const [firstId] = pending.keys()
          evictEntry(firstId)
        }

        const timer = setTimeout(() => {
          pending.delete(id)
          resolve({ suggestions: buildStaticItems(range, afterDot) })
        }, 2000)

        pending.set(id, {
          range,
          afterDot,
          timer,
          resolve: (items) => {
            resolve({ suggestions: items })
          },
        })

        postToWorker({ type: 'complete', id, code, line, col })
      })
    },
  })
}
