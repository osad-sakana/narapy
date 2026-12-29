import { beforeAll, describe, expect, it } from 'vitest'
import type { PyodideInterface } from 'pyodide'
import { checkSource, loadRulesPython } from './rulesTestHarness'

let py: PyodideInterface

beforeAll(async () => {
  py = await loadRulesPython()
}, 60_000)

const codes = (source: string, path?: string, files?: Record<string, string>): string[] =>
  checkSource(py, source, true, path, files).filter(d => d.kind === 'rule').map(d => d.code!)

describe('追加の提案: 指摘する', () => {
  it.each([
    ['unused_import', 'import math'],
    ['unused_import', 'from random import randint'],
    ['unused_variable', 'def f():\n    total = 1'],
    ['string_concat', 'n = 1\nprint("点" + str(n))'],
    ['isinstance_check', 'def f(x):\n    return type(x) == int'],
    ['too_many_arguments', 'def f(a, b, c, d, e):\n    pass'],
    ['too_many_arguments', 'class A:\n    def __init__(self, a, b, c, d, e):\n        pass'],
    ['repeated_code', 'print(1)\nprint(1)\nprint(1)'],
    ['repeated_code', 'f(1)\ng(2)\nf(1)\ng(2)\nf(1)\ng(2)'],
    ['vague_name', 'tmp = 1'],
    ['vague_name', 'data = input()'],
  ])('%s: %s', (code, source) => {
    const result = checkSource(py, source).filter(d => d.kind === 'rule')
    expect(result.map(d => [d.code, d.severity])).toContainEqual([code, 'warning'])
  })

  it('繰り返しは 1 つだけ指摘し、回数を返す', () => {
    const result = checkSource(py, 'f(1)\nf(1)\nf(1)\nf(1)')
    expect(result.filter(d => d.kind === 'rule').map(d => [d.code, d.line, d.params])).toEqual([['repeated_code', 1, { count: '4' }]])
  })
})

describe('追加の提案: 出さない', () => {
  it.each([
    ['使っている import', 'import math\nprint(math.pi)'],
    ['import だけで働くライブラリ', 'import japanize_matplotlib'],
    ['try の中の import', 'try:\n    import json\nexcept ImportError:\n    pass'],
    ['型ヒントの文字列', 'from decimal import Decimal\nx: "Decimal | None" = None'],
    ['モジュール直下の変数', 'score = 85'],
    ['内側の関数で使う', 'def f():\n    n = 1\n    def g():\n        return n\n    return g'],
    ['分割代入と _', 'def f():\n    a, b = 1, 2\n    _x = 3\n    return a'],
    ['型の分からない連結', 'def f(name):\n    return "a" + name'],
    ['文字列だけの連結', 'print("a" + "b")'],
    ['型どうしの比較', 'def f(a, b):\n    return type(a) == type(b)'],
    ['引数 4 個と self', 'class A:\n    def f(self, a, b, c, d):\n        pass'],
    ['引数の違う繰り返し', 'print(1)\nprint(2)\nprint(3)'],
    ['2 回だけ', 'print(1)\nprint(1)'],
    ['空行の print', 'print()\nprint()\nprint()'],
    ['入れ替えの tmp', 'a = 1\nb = 2\ntmp = a\na = b\nb = tmp'],
    ['似た名前', 'temp = 25\nuser_data = 1'],
  ])('%s', (_label, source) => {
    expect(codes(source)).toEqual([])
  })

  it('ほかのファイルが読む import は出さない', () => {
    expect(codes('import math', 'util.py', { 'main.py': 'from util import math' })).toEqual([])
  })
})
