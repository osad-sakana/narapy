import { describe, expect, it } from 'vitest'
import { parseNameMarksResult } from './result'

describe('parseNameMarksResult', () => {
  it('正しい結果を読む', () => {
    const mark = { line: 1, col: 1, endCol: 2, kind: 'mutable' }
    expect(parseNameMarksResult({ status: 'ok', marks: [mark] })).toEqual({ status: 'ok', marks: [mark] })
  })
  it('syntax_error を読む', () => {
    expect(parseNameMarksResult({ status: 'syntax_error' })).toEqual({ status: 'syntax_error' })
  })
  it('形が違うもの・範囲が逆のものは捨てる', () => {
    expect(parseNameMarksResult(null)).toBeNull()
    expect(parseNameMarksResult({ status: 'failed' })).toBeNull()
    expect(parseNameMarksResult({ status: 'ok', marks: [{ line: 1, col: 3, endCol: 2, kind: 'function' }] })).toBeNull()
    expect(parseNameMarksResult({ status: 'ok', marks: [{ line: 1, col: 1, endCol: 2, kind: 'other' }] })).toBeNull()
  })
})
