import { describe, expect, it } from 'vitest'
import { parseDiagnoseResult } from './diagnoseResult'
import { buildDiagnosticMessage, toDiagnoseMarkers } from './diagnoseMarkers'
import type { Diagnostic } from './diagnoseResult'

const pos = { line: 2, col: 3, endLine: 2, endCol: 8 }

describe('parseDiagnoseResult', () => {
  it('正しい形を受け取る', () => {
    const r = parseDiagnoseResult({
      status: 'ok',
      diagnostics: [
        { kind: 'syntax', severity: 'error', ...pos, errorType: 'SyntaxError', msg: "expected ':'" },
        { kind: 'undefined_name', severity: 'error', ...pos, name: 'pritn', suggestion: 'print' },
        { kind: 'undefined_name', severity: 'error', ...pos, name: 'zzz', suggestion: null },
        { kind: 'unused_comparison', severity: 'warning', ...pos },
      ],
    })
    expect(r?.status).toBe('ok')
  })

  it('failed はそのまま', () => {
    expect(parseDiagnoseResult({ status: 'failed' })).toEqual({ status: 'failed' })
  })

  it.each([
    ['null', null],
    ['文字列', 'x'],
    ['未知の status', { status: 'ok2' }],
    ['diagnostics が配列でない', { status: 'ok', diagnostics: 1 }],
    ['未知の kind', { status: 'ok', diagnostics: [{ kind: 'x', severity: 'error', ...pos }] }],
    ['未知の severity', { status: 'ok', diagnostics: [{ kind: 'unused_comparison', severity: 'info', ...pos }] }],
    ['位置が 0', { status: 'ok', diagnostics: [{ kind: 'unused_comparison', severity: 'warning', ...pos, line: 0 }] }],
    ['syntax に msg がない', { status: 'ok', diagnostics: [{ kind: 'syntax', severity: 'error', ...pos }] }],
    ['undefined_name に name がない', { status: 'ok', diagnostics: [{ kind: 'undefined_name', severity: 'error', ...pos }] }],
  ])('不正な形は null: %s', (_label, value) => {
    expect(parseDiagnoseResult(value)).toBeNull()
  })
})

describe('buildDiagnosticMessage', () => {
  const syntax = (msg: string, errorType = 'SyntaxError'): Diagnostic => ({ kind: 'syntax', severity: 'error', ...pos, errorType, msg })

  it('構文エラーは実行時と同じ日本語にする', () => {
    expect(buildDiagnosticMessage(syntax("expected ':'"))).toBe(
      'コロン（:）が必要です。\nif・for・while・def などの行の最後にコロン（:）を付けてください。',
    )
  })

  it('= と == の取り違え', () => {
    expect(buildDiagnosticMessage(syntax("invalid syntax. Maybe you meant '==' or ':=' instead of '='?"))).toContain('「==」')
  })

  it('インデントの誤り', () => {
    expect(buildDiagnosticMessage(syntax('unexpected indent', 'IndentationError'))).toContain('インデント')
  })

  it('知らないメッセージは定型文にして英語を出さない', () => {
    const message = buildDiagnosticMessage(syntax('some brand new message'))
    expect(message).toContain('読み取れない')
    expect(message).not.toContain('brand new')
  })

  it('未定義の名前は候補を案内する', () => {
    const d: Diagnostic = { kind: 'undefined_name', severity: 'error', ...pos, name: 'pritn', suggestion: 'print' }
    expect(buildDiagnosticMessage(d)).toBe('「pritn」という名前が、まだ定義されていません。\n「print」の書き間違いかもしれません。確かめてみてください。')
  })

  it('候補がないときは定義を促す', () => {
    const d: Diagnostic = { kind: 'undefined_name', severity: 'error', ...pos, name: 'foo', suggestion: null }
    expect(buildDiagnosticMessage(d)).toContain('「foo = ...」')
  })

  it('比較しただけの式', () => {
    const d: Diagnostic = { kind: 'unused_comparison', severity: 'warning', ...pos }
    expect(buildDiagnosticMessage(d)).toContain('比較の結果が、どこにも使われていません')
  })
})

describe('toDiagnoseMarkers', () => {
  it('位置と重大度を写す', () => {
    const d: Diagnostic = { kind: 'unused_comparison', severity: 'warning', ...pos }
    const e: Diagnostic = { kind: 'syntax', severity: 'error', ...pos, errorType: 'SyntaxError', msg: 'x' }
    const markers = toDiagnoseMarkers([d, e], { error: 8, warning: 4 })
    expect(markers.map(m => m.severity)).toEqual([4, 8])
    expect(markers[0]).toMatchObject({ startLineNumber: 2, startColumn: 3, endLineNumber: 2, endColumn: 8 })
  })

  it('空配列は空', () => {
    expect(toDiagnoseMarkers([], { error: 8, warning: 4 })).toEqual([])
  })
})
