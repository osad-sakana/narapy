import { describe, expect, it } from 'vitest'
import { buildDiagnosticMessage, toProblemItems } from '../lint/diagnoseMarkers'
import { parseDiagnoseResult, type Diagnostic } from '../lint/diagnoseResult'
import { problemView } from '../problems/problemView'
import { runBlockedReason } from './blockedReason'

const base = { line: 1, col: 1, endLine: 1, endCol: 2 }
const rule = (code: string, severity: 'error' | 'warning', params: Record<string, string> = {}): Diagnostic =>
  ({ ...base, kind: 'rule', severity, code, params })

describe('Narapy 規則の表示', () => {
  it('違反は「するべきです」、提案は「したほうがいいです」', () => {
    const [error, warning] = toProblemItems([
      rule('bool_name', 'error', { name: 'alive', suggestion: 'is_alive', target: 'variable' }),
      rule('multi_statement', 'warning'),
    ])
    expect(error).toMatchObject({ isRule: true, severity: 'error' })
    expect(error.title).toMatch(/べきです。$/)
    expect(error.hint).toContain('「alive」→「is_alive」')
    expect(error.reason).toContain('Python では動きます')
    expect(warning).toMatchObject({ isRule: true, severity: 'warning' })
    expect(warning.title).toMatch(/ほうがいいです。$/)
  })

  it('色は、実行できない=error、提案=info、そのほかの警告=warning', () => {
    const tones = toProblemItems([
      rule('bare_except', 'error'),
      rule('multi_statement', 'warning'),
      { ...base, kind: 'unused_comparison', severity: 'warning' },
    ]).map(item => problemView(item, ['x']).tone)
    expect(tones).toEqual(['error', 'info', 'warning'])
  })

  it('マーカーの文言でも文法エラーと区別する', () => {
    expect(buildDiagnosticMessage(rule('bare_except', 'error'))).toContain('Narapy 規則')
  })

  it('確実なエラーはエラー名を出し、規則扱いにしない', () => {
    const [item] = toProblemItems([
      { ...base, kind: 'runtime_error', severity: 'error', code: 'zero_division', errorType: 'ZeroDivisionError', params: {} },
    ])
    expect(item.errorType).toBe('ZeroDivisionError')
    expect(item.beforeRun).toBe(true)
    expect(item.isRule).toBeUndefined()
  })
})

describe('Worker の結果の検証', () => {
  it('rule と runtime_error を受け付ける', () => {
    const diagnostics = [
      rule('bare_except', 'error'),
      { ...base, kind: 'runtime_error', severity: 'error', code: 'key', errorType: 'KeyError', params: { key: 'a' } },
    ]
    expect(parseDiagnoseResult({ status: 'ok', diagnostics })).toEqual({ status: 'ok', diagnostics })
  })

  it('形の違う params は拒む', () => {
    const diagnostics = [{ ...rule('bare_except', 'error'), params: { name: 1 } }]
    expect(parseDiagnoseResult({ status: 'ok', diagnostics })).toBeNull()
  })
})

describe('実行を止める理由', () => {
  const items = (severity: 'error' | 'warning') => toProblemItems([rule('bare_except', severity)])

  it('違反だけなら規則の理由、提案だけなら止めない', () => {
    expect(runBlockedReason(items('error'))).toContain('Narapy 規則')
    expect(runBlockedReason(items('warning'))).toBeNull()
  })
})
