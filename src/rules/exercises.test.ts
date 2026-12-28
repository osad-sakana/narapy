// Narapy 規則は既定で有効なので、公式の演習の開始コードと模範解答が実行不可にならないことを守る
import { beforeAll, describe, expect, it } from 'vitest'
import type { PyodideInterface } from 'pyodide'
import { checkSource, loadRulesPython } from './rulesTestHarness'

let py: PyodideInterface

beforeAll(async () => {
  py = await loadRulesPython()
}, 60_000)

describe('公式の演習', () => {
  it.each([
    ['二数の和の開始コード', 'def add(a, b):\n    # ここを実装してください\n    pass\n'],
    ['二数の和の解答', 'def add(a, b):\n    return a + b\n'],
    ['合格判定の開始コード', 'score = 85\n\n# ここに if / elif / else を書いてください\n'],
    ['合格判定の解答', 'score = 85\nif score >= 90:\n    print("優秀")\nelif score >= 70:\n    print("合格")\nelse:\n    print("不合格")\n'],
  ])('%s は違反にならない', (_label, source) => {
    expect(checkSource(py, source).filter(d => d.severity === 'error')).toEqual([])
  })
})
