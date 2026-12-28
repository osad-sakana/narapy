import { describe, expect, it } from 'vitest'
import { findRunHint, keepRunHints } from './runHints'
import type { ProblemItem } from '../problems/problemView'

const item = (extra: Partial<ProblemItem>): ProblemItem => ({
  severity: 'warning', code: '字下げ', title: 't', line: 1, col: 1, endLine: 1, endCol: 2, ...extra,
})
const hint = item({ runtimeMatch: "'Dog' object has no attribute 'bark'" })

describe('実行時エラーと実行前の診断の照合', () => {
  it('照合できる診断だけを残す', () => {
    expect(keepRunHints('a', [hint, item({})], ['a']).items).toEqual([hint])
  })

  it('同じコードで、メッセージが一致すれば返す', () => {
    const hints = keepRunHints('a', [hint], ['', 'a'])
    expect(findRunHint(hints, 'a', "'Dog' object has no attribute 'bark'. Did you mean: 'back'?")).toBe(hint)
  })

  it('診断した行（先頭の空行を含む）を持つ。カードの行番号はこちらが基準', () => {
    expect(keepRunHints('a', [hint], ['', 'a']).lines).toEqual(['', 'a'])
  })

  it.each([
    ['コードが違う', 'b', "'Dog' object has no attribute 'bark'"],
    ['名前が違う', 'a', "'Dog' object has no attribute 'barks'"],
  ])('返さない: %s', (_label, code, message) => {
    expect(findRunHint(keepRunHints('a', [hint], ['', 'a']), code, message)).toBeUndefined()
  })
})
