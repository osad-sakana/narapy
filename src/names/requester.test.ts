import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createNameMarksRequester } from './requester'

describe('createNameMarksRequester', () => {
  const posted: Array<{ type: 'names'; id: number; code: string }> = []
  let id = 0
  const make = () =>
    createNameMarksRequester({ nextId: () => ++id, post: (m) => posted.push(m), timeoutMs: 1000, maxChars: 10 })

  beforeEach(() => {
    vi.useFakeTimers()
    posted.length = 0
    id = 0
  })
  afterEach(() => vi.useRealTimers())

  it('応答を結果にして返す', async () => {
    const requester = make()
    const promise = requester.request('x = 1')
    expect(posted).toEqual([{ type: 'names', id: 1, code: 'x = 1' }])
    const mark = { line: 1, col: 1, endCol: 2, kind: 'mutable' }
    expect(requester.handle({ type: 'names_done', id: 1, result: { status: 'ok', marks: [mark] } })).toBe(true)
    await expect(promise).resolves.toEqual({ status: 'ok', marks: [mark] })
  })

  it('新しい要求が来たら、古い要求は superseded', async () => {
    const requester = make()
    const first = requester.request('a')
    void requester.request('b')
    await expect(first).resolves.toEqual({ status: 'superseded' })
  })

  it('大きすぎる入力は送らない', async () => {
    await expect(make().request('x'.repeat(11))).resolves.toEqual({ status: 'too_large' })
    expect(posted).toEqual([])
  })

  it('時間切れ・エラー・壊れた応答', async () => {
    const requester = make()
    const slow = requester.request('a')
    vi.advanceTimersByTime(1000)
    await expect(slow).resolves.toEqual({ status: 'timeout' })

    const failed = requester.request('a')
    requester.handle({ type: 'names_error', id })
    await expect(failed).resolves.toEqual({ status: 'unavailable' })

    const broken = requester.request('a')
    requester.handle({ type: 'names_done', id, result: 'x' })
    await expect(broken).resolves.toEqual({ status: 'unavailable' })
  })

  it('別のメッセージは処理しない', () => {
    expect(make().handle({ type: 'linted', id: 1 })).toBe(false)
  })
})
