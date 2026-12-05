import { parseNameMarksResult, type NameMarksResult } from './result'

export interface NameMarksRequesterDeps {
  readonly nextId: () => number
  readonly post: (message: { type: 'names'; id: number; code: string }) => void
  readonly timeoutMs: number
  readonly maxChars: number
}

export interface NameMarksRequester {
  request: (code: string) => Promise<NameMarksResult>
  // 名前の解決に関するメッセージを処理したら true（補完側のハンドラに回さない）
  handle: (msg: { type: string; id?: number; result?: unknown }) => boolean
  failAll: () => void
}

// 入力のたびに要求が飛ぶので、待つのは最新の 1 件だけにする（古い要求は superseded で即解決）
export function createNameMarksRequester(deps: NameMarksRequesterDeps): NameMarksRequester {
  const pending = new Map<number, (result: NameMarksResult) => void>()

  const supersedeAll = (): void => {
    for (const done of [...pending.values()]) done({ status: 'superseded' })
    pending.clear()
  }

  return {
    request(code) {
      supersedeAll()
      if (code.length > deps.maxChars) return Promise.resolve({ status: 'too_large' })
      const id = deps.nextId()
      return new Promise<NameMarksResult>((resolve) => {
        const timer = setTimeout(() => {
          pending.delete(id)
          resolve({ status: 'timeout' })
        }, deps.timeoutMs)
        pending.set(id, (result) => {
          clearTimeout(timer)
          resolve(result)
        })
        deps.post({ type: 'names', id, code })
      })
    },

    handle(msg) {
      if (msg.type !== 'names_done' && msg.type !== 'names_error') return false
      const done = typeof msg.id === 'number' ? pending.get(msg.id) : undefined
      if (!done) return true
      pending.delete(msg.id as number)
      done(
        msg.type === 'names_done'
          ? (parseNameMarksResult(msg.result) ?? { status: 'unavailable' })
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
