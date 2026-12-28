import { parseDiagnoseResult, type DiagnoseResult } from './diagnoseResult'
import type { SourceFile } from '../lib/projectFiles'

export interface DiagnoseOptions {
  readonly rulesOn: boolean
  readonly path: string
  // import * の読み込み先を調べるための、プロジェクトの .py
  readonly files?: readonly SourceFile[]
}

export interface DiagnoseRequesterDeps {
  readonly nextId: () => number
  readonly post: (message: { type: 'diagnose'; id: number; code: string } & DiagnoseOptions) => void
  readonly timeoutMs: number
  readonly maxChars: number
}

export interface DiagnoseRequester {
  request: (code: string, options?: DiagnoseOptions) => Promise<DiagnoseResult>
  // 診断関連のメッセージを処理したら true（補完側のハンドラに回さない）
  handle: (msg: { type: string; id?: number; result?: unknown }) => boolean
  failAll: () => void
}

// 入力のたびに要求が飛ぶので、待つのは最新の 1 件だけにする（古い要求は superseded で即解決）
export function createDiagnoseRequester(deps: DiagnoseRequesterDeps): DiagnoseRequester {
  const pending = new Map<number, (result: DiagnoseResult) => void>()

  const supersedeAll = (): void => {
    for (const done of [...pending.values()]) done({ status: 'superseded' })
    pending.clear()
  }

  return {
    request(code, options = { rulesOn: false, path: '' }) {
      supersedeAll()
      if (code.length > deps.maxChars) return Promise.resolve({ status: 'too_large' })
      const id = deps.nextId()
      return new Promise<DiagnoseResult>((resolve) => {
        const timer = setTimeout(() => {
          pending.delete(id)
          resolve({ status: 'timeout' })
        }, deps.timeoutMs)
        pending.set(id, (result) => {
          clearTimeout(timer)
          resolve(result)
        })
        deps.post({ type: 'diagnose', id, code, ...options })
      })
    },

    handle(msg) {
      if (msg.type !== 'diagnosed' && msg.type !== 'diagnose_error') return false
      const done = typeof msg.id === 'number' ? pending.get(msg.id) : undefined
      if (!done) return true
      pending.delete(msg.id as number)
      done(
        msg.type === 'diagnosed'
          ? (parseDiagnoseResult(msg.result) ?? { status: 'unavailable' })
          : { status: 'unavailable' },
      )
      return true
    },

    failAll() {
      for (const done of [...pending.values()]) done({ status: 'unavailable' })
      pending.clear()
    },
  }
}
