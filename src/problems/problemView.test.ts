import { describe, expect, it } from 'vitest'
import { badgeLabel, problemView } from './problemView'
import type { ProblemItem } from './problemView'

const item = (over: Partial<ProblemItem> = {}): ProblemItem => ({
  severity: 'error',
  errorType: 'SyntaxError',
  title: 'コロン（:）が必要です。',
  reason: '理由です。',
  hint: '行の最後にコロンを付けてください。',
  line: 2,
  col: 4,
  endLine: 2,
  endCol: 7,
  ...over,
})

describe('problemView', () => {
  const lines = ['x = 1', 'if x', 'print(x)']

  it('エラー行を 前・範囲・後 に分ける', () => {
    const v = problemView(item(), lines)
    expect(v.line).toEqual({ no: 2, before: 'if ', range: 'x', after: '' })
  })

  it('直前の行（空でなければ）を添える', () => {
    expect(problemView(item(), lines).previous).toEqual({ no: 1, text: 'x = 1' })
  })

  it('直前の行が空なら添えない', () => {
    expect(problemView(item(), ['', 'if x']).previous).toBeUndefined()
  })

  it('1 行目のエラーには直前の行がない', () => {
    expect(problemView(item({ line: 1, endLine: 1 }), lines).previous).toBeUndefined()
  })

  it('複数行にまたがるときは行末までを範囲にする', () => {
    const v = problemView(item({ line: 2, col: 1, endLine: 3, endCol: 3 }), lines)
    expect(v.line.range).toBe('if x')
  })

  it('範囲外の行でも落ちない', () => {
    const v = problemView(item({ line: 99, endLine: 99 }), lines)
    expect(v.line).toEqual({ no: 99, before: '', range: '', after: '' })
  })

  it('場所は 行:列', () => {
    expect(problemView(item(), lines).where).toBe('2行目 4列')
  })

  it('何が・なぜ・どう直すを渡す', () => {
    const v = problemView(item(), lines)
    expect(v.title).toBe('コロン（:）が必要です。')
    expect(v.reason).toBe('理由です。')
    expect(v.hint).toBe('行の最後にコロンを付けてください。')
  })
})

describe('badgeLabel', () => {
  it('バッジは 5 種類にそろえる', () => {
    expect(badgeLabel({ severity: 'error', beforeRun: true })).toBe('実行前エラー')
    expect(badgeLabel({ severity: 'error' })).toBe('エラー')
    expect(badgeLabel({ severity: 'warning' })).toBe('警告')
    expect(badgeLabel({ severity: 'error', isRule: true })).toBe('Narapy規則違反')
    expect(badgeLabel({ severity: 'warning', isRule: true })).toBe('Narapy規則提案')
  })
})
