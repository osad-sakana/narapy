export interface LatestRequesterDeps<T extends string = string> {
  readonly nextId: () => number
  readonly post: (message: { type: T; id: number; code: string }) => void
  readonly timeoutMs: number
  readonly maxChars: number
}

export interface LatestRequesterSpec<R, T extends string> {
  readonly requestType: T
  readonly doneType: string
  readonly errorType: string
  // Worker 由来の値を検証する。形が違えば null
  readonly parse: (value: unknown) => R | null
}

export type LatestFailure = { status: 'superseded' | 'too_large' | 'timeout' | 'unavailable' }

export interface LatestRequester<R> {
  request: (code: string) => Promise<R | LatestFailure>
  // 自分のメッセージを処理したら true（補完側のハンドラに回さない）
  handle: (msg: { type: string; id?: number; result?: unknown }) => boolean
  failAll: () => void
}

// 入力のたびに要求が飛ぶので、待つのは最新の 1 件だけにする（古い要求は superseded で即解決）
export function createLatestRequester<R, T extends string>(deps: LatestRequesterDeps<T>, spec: LatestRequesterSpec<R, T>): LatestRequester<R> {
  const pending = new Map<number, (result: R | LatestFailure) => void>()

  const settleAll = (status: LatestFailure['status']): void => {
    for (const done of [...pending.values()]) done({ status })
    pending.clear()
  }

  return {
    request(code) {
      settleAll('superseded')
      if (code.length > deps.maxChars) return Promise.resolve({ status: 'too_large' })
      const id = deps.nextId()
      return new Promise((resolve) => {
        const timer = setTimeout(() => {
          pending.delete(id)
          resolve({ status: 'timeout' })
        }, deps.timeoutMs)
        pending.set(id, (result) => {
          clearTimeout(timer)
          resolve(result)
        })
        deps.post({ type: spec.requestType, id, code })
      })
    },

    handle(msg) {
      if (msg.type !== spec.doneType && msg.type !== spec.errorType) return false
      const id = msg.id
      const done = typeof id === 'number' ? pending.get(id) : undefined
      if (typeof id !== 'number' || !done) return true
      pending.delete(id)
      const parsed = msg.type === spec.doneType ? spec.parse(msg.result) : null
      done(parsed ?? { status: 'unavailable' })
      return true
    },

    failAll() {
      settleAll('unavailable')
    },
  }
}
