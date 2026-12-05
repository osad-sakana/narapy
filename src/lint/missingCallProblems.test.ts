import { describe, expect, it } from 'vitest'
import { toMissingCallProblems } from './missingCallProblems'
import type { MissingCallWarning } from './result'

const expr: MissingCallWarning = { name: 'greet', kind: 'expr', line: 3, col: 1, endCol: 6 }

describe('toMissingCallProblems', () => {
  it('黄色の警告カードにし、位置を写す', () => {
    const [p] = toMissingCallProblems([expr])
    expect(p).toMatchObject({ severity: 'warning', code: '呼び出し', line: 3, col: 1, endLine: 3, endCol: 6, dismissable: true })
  })

  it('式だけのときは () の付け忘れを 何が・原因・直し方 で説明する', () => {
    const [p] = toMissingCallProblems([expr])
    expect(p.title).toBe('「greet」の後ろに「()」がありません。')
    expect(p.reason).toContain('関数そのもの')
    expect(p.hint).toBe('「greet()」のように「()」をつけて呼び出してください。')
  })

  it.each(['if', 'while', 'assert'] as const)('%s の条件に関数そのものを書いたとき', kind => {
    const [p] = toMissingCallProblems([{ ...expr, kind }])
    expect(p.title).toBe('条件が関数「greet」そのものです。')
    expect(p.reason).toContain('真')
    expect(p.hint).toContain('「greet()」')
  })

  it('空配列は空', () => {
    expect(toMissingCallProblems([])).toEqual([])
  })
})
