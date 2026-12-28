// PR #135 のレビューで見つかった誤検出と文言
import { beforeAll, describe, expect, it } from 'vitest'
import type { PyodideInterface } from 'pyodide'
import { checkSource, loadRulesPython } from './rulesTestHarness'
import { describeRule } from './describeRule'
import { translatePythonError } from '../runner/errorTranslator'
import type { Diagnostic } from '../lint/diagnoseResult'

let py: PyodideInterface

beforeAll(async () => {
  py = await loadRulesPython()
}, 60_000)

const codes = (source: string): string[] =>
  checkSource(py, source).filter(d => d.kind === 'rule').map(d => d.code!)

describe('正しいコードは違反にしない', () => {
  it.each([
    ['type_hint', 'is_ok: bool = True\nis_ok &= 1 > 0\nis_ok |= 1 > 0\nis_ok ^= 1 > 0'],
    ['const_mutate', 'class Q:\n    DATA = {}\n    def __init__(self, q):\n        self.DATA = q\n    def put(self, k):\n        self.DATA[k] = 1'],
    ['const_reassign', 'class A:\n    class B:\n        def __init__(self):\n            self.MAX = 1\n        def f(self):\n            self.MAX = 2\n    MAX = 1\nclass C:\n    MAX = 1\ndef g():\n    class C:\n        pass\n    C.MAX = 2'],
    ['type_hint', 'def f(n: int) -> int:\n    assert False, "todo"'],
    ['type_hint', 'def fail():\n    raise ValueError("x")\ndef g() -> int:\n    fail()'],
    ['type_hint', 'import itertools\ndef g() -> int:\n    for i in itertools.count():\n        print(i)'],
    ['const_reassign', 'from mypkg import GUI\nGUI = GUI.Window()'],
    ['mutable_default', 'from mylib import Counter\ndef f(c=Counter()):\n    pass'],
    ['type_hint', 'a: list[int] = []\na.append(1)\na: list[str] = []'],
    ['bool_name', 'IS_OK = 1 > 0'],
    ['type_hint', 'def fail():\n    raise ValueError("x")\ndef g(n: int) -> int:\n    if n > 0:\n        fail()\n    else:\n        fail()'],
    ['type_hint', 'def fail():\n    raise ValueError("x")\ndef g() -> int:\n    try:\n        fail()\n    finally:\n        print(1)'],
    ['type_hint', 'def fail():\n    raise ValueError("x")\ndef g() -> int:\n    x = fail()'],
    ['type_hint', 'import itertools\nc = itertools.count()\ndef g() -> int:\n    for i in c:\n        print(i)'],
    ['const_mutate', 'class A:\n    DATA = {}\n    def __init__(self, q):\n        self.DATA, self.n = q, 1\n    def put(self, k):\n        self.DATA[k] = 1'],
  ])('%s: %s', (code, source) => {
    const found = codes(source)
    // 入れ子のクラスは、自分の定数の再代入だけを指摘する
    const expected = source.startsWith('class A:\n    class B:') ? 1 : 0
    expect(found.filter(c => c === code)).toHaveLength(expected)
  })

  it('大きいファイルでも、呼び出しの数の 2 乗の時間をかけない', () => {
    const source = 'x = 1\n' + 'print(x)\n'.repeat(1500)
    const started = performance.now()
    codes(source)
    expect(performance.now() - started).toBeLessThan(4000)
  }, 20_000)
})

describe('直し方の名前', () => {
  const suggestion = (source: string, code: string) =>
    checkSource(py, source).find(d => d.code === code)?.params?.suggestion

  it('引数の案は、同じ名前の属性とはぶつからない', () => {
    const source = 'class P:\n    def __init__(self, alive=True):\n        self.is_alive = alive'
    expect(suggestion(source, 'bool_name')).toBe('is_alive')
  })

  it('日本語の名前には、大文字の案を出さない', () => {
    expect(suggestion('合格 = 1 > 0', 'bool_name')).toBe('is_合格')
  })

  it('特別な名前の形の案も、ぶつかるなら出さない', () => {
    expect(suggestion('score = 1\n__score__ = 2', 'dunder')).toBe('')
  })
})

describe('import *', () => {
  it.each(['settings', 'config', 'constants', '.settings'])('%s は定数をまとめたファイルなので許可する', name => {
    expect(codes(`from ${name} import *`)).not.toContain('star_import')
  })

  it.each(['math', 'turtle', 'pygame.locals', 'my_settings', 'game.settings'])('%s は違反のまま', name => {
    expect(codes(`from ${name} import *`)).toContain('star_import')
  })
})

describe('定数の作り直し', () => {
  it.each(['NAME = "abc"\nNAME = NAME.upper()', 'COLORS = [1]\nCOLORS = COLORS.copy()'])('%s', source => {
    expect(codes(source)).toContain('const_reassign')
  })
})

describe('メソッドの名前の案', () => {
  it('インスタンス属性とぶつかるなら出さない', () => {
    const source = 'class A:\n    def f(self):\n        self.is_alive = 1\n    def isAlive(self):\n        pass'
    expect(checkSource(py, source).find(d => d.code === 'snake_case')?.params?.suggestion).toBe('')
  })
})

describe('文言', () => {
  it('案が無い __名前__ でも、空の「」を出さない', () => {
    const d = { kind: 'rule', code: 'dunder', params: { name: '__sum__', suggestion: '' } }
    expect(describeRule(d as unknown as Diagnostic).hint).not.toContain('「」')
  })

  const translate = (raw: string) => translatePythonError(raw)!

  it.each(['attribute', 'subscript'])('%s への = は、比較の == を案内する', target => {
    const result = translate(`SyntaxError: cannot assign to ${target} here. Maybe you meant '==' instead of '='?`)
    expect(result.description).toContain('比べる')
    expect(result.reason).toContain('==')
  })

  it.each([
    "cannot assign to set display here. Maybe you meant '==' instead of '='?",
    'cannot assign to set comprehension',
    'cannot assign to dict comprehension',
    "'tuple' is an illegal expression for augmented assignment",
    "'list' is an illegal expression for augmented assignment",
  ])('英語を残さない: %s', message => {
    expect(translate(`SyntaxError: ${message}`).description).not.toMatch(/set |dict |tuple|list/)
  })

  it('添字の型違いは、文字列のときだけ input() に触れる', () => {
    expect(translate('TypeError: list indices must be integers or slices, not str').hint).toContain('input()')
    expect(translate('TypeError: list indices must be integers or slices, not NoneType').hint).not.toContain('input()')
    expect(translate('TypeError: list indices must be integers or slices, not tuple').hint).not.toContain('input()')
  })

  it('式の結果への sort() は、変数に入れてからと案内する', () => {
    const d = { kind: 'rule', code: 'assign_none', params: { name: '[3, 1]', method: 'sort' } }
    expect(describeRule(d as unknown as Diagnostic).hint).toContain('変数に入れて')
  })
})
