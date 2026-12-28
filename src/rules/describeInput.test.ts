// issue #130: input() の話は、文字列が関わるときだけにする
import { describe, expect, it } from 'vitest'
import { describeRuntime } from './describeRuntime'
import { translatePythonError } from '../runner/errorTranslator'
import type { Diagnostic } from '../lint/diagnoseResult'

const runtime = (code: string, params: Record<string, string>) => {
  const d = { kind: 'runtime_error', severity: 'error', line: 1, col: 1, endLine: 1, endCol: 2, code, params }
  const { reason, hint } = describeRuntime(d as Diagnostic)
  return `${reason}${hint}`
}

const translated = (message: string): string => translatePythonError(`TypeError: ${message}`)!.hint ?? ''

describe('input() の話は文字列のときだけ', () => {
  it.each([
    ['range_type', { type: 'str' }],
    ['type_compare', { op: '<', left: 'str', right: 'int' }],
    ['type_operation', { op: '+', left: 'int', right: 'str' }],
  ])('%s: 文字列なら出す', (code, params) => {
    expect(runtime(code, params)).toContain('input()')
  })

  it.each([
    ['range_type', { type: 'NoneType' }],
    ['range_type', { type: 'list' }],
    ['type_compare', { op: '<', left: 'NoneType', right: 'int' }],
    ['type_operation', { op: '+', left: 'list', right: 'int' }],
  ])('%s: 文字列でなければ出さない', (code, params) => {
    expect(runtime(code, params)).not.toContain('input()')
  })

  it('実行時エラーの比較も同じ', () => {
    expect(translated("'<' not supported between instances of 'str' and 'int'")).toContain('input()')
    expect(translated("'<' not supported between instances of 'NoneType' and 'int'")).not.toContain('input()')
    expect(translated("'<' not supported between instances of 'list' and 'int'")).not.toContain('input()')
  })

  it('整数でない値を使ったときも同じ', () => {
    expect(translated("'str' object cannot be interpreted as an integer")).toContain('int()')
    expect(translated("'NoneType' object cannot be interpreted as an integer")).not.toContain('int() で変換')
    expect(translated("'list' object cannot be interpreted as an integer")).toContain('len()')
  })
})
