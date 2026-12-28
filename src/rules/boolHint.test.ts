// bool の名前の直し方は、意味を添えて should_ と is_ の 2 つを出す
import { beforeAll, describe, expect, it } from 'vitest'
import type { PyodideInterface } from 'pyodide'
import { checkSource, loadRulesPython } from './rulesTestHarness'
import { describeRule } from './describeRule'
import type { Diagnostic } from '../lint/diagnoseResult'

let py: PyodideInterface

beforeAll(async () => {
  py = await loadRulesPython()
}, 60_000)

const found = (source: string) => checkSource(py, source).find(d => d.code === 'bool_name')!
const hint = (source: string): string => describeRule(found(source) as unknown as Diagnostic).hint!

describe('bool の名前の直し方', () => {
  it('引数は should_ を先に出す', () => {
    expect(hint('def f(reverse=False):\n    pass')).toBe(
      'する・しないを指示するなら「should_reverse」、状態を表すなら「is_reverse」に変えてください。')
  })

  it('変数は is_ を先に出す', () => {
    expect(hint('alive = True')).toBe(
      '状態を表すなら「is_alive」、する・しないを指示するなら「should_alive」に変えてください。')
  })

  it('大文字の定数の案は大文字にする', () => {
    expect(found('DEBUG = True').params).toMatchObject({ suggestion: 'IS_DEBUG', should: 'SHOULD_DEBUG' })
  })

  it('is_ 側がぶつかるときも、意味を添える', () => {
    expect(hint('is_alive = 1\nalive = True')).toBe('する・しないを指示するなら「should_alive」に変えてください。')
  })

  it('ぶつかる候補は出さない', () => {
    const source = 'should_reverse = 1\ndef f(reverse=False):\n    pass'
    expect(hint(source)).toBe('状態を表すなら「is_reverse」に変えてください。')
  })

  it('関数の名前は is_ だけ', () => {
    expect(hint('def check():\n    return 1 > 0')).toBe('「check」→「is_check」に変えてください。')
  })

  it('should_ で始めていれば違反にしない', () => {
    expect(found('def f(should_reverse=False):\n    pass')).toBeUndefined()
  })
})
