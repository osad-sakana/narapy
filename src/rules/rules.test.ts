import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import { loadPyodide, type PyodideInterface } from 'pyodide'

let py: PyodideInterface

// 本番の補完 Worker と同じ順で、同じグローバルへ読み込む
const PYTHON_SOURCES = [
  '../lint/missingCall.py', '../names/nameMarks.py', '../lint/diagnose.py',
  './infer.py', './certain.py', './naming.py', './rules.py',
]

beforeAll(async () => {
  py = await loadPyodide()
  for (const path of PYTHON_SOURCES) py.runPython(readFileSync(new URL(path, import.meta.url), 'utf-8'))
}, 60_000)

interface Diag {
  kind: string
  severity: string
  line: number
  code?: string
  errorType?: string
  params?: Record<string, string>
}

function check(source: string, rulesOn = true, path = 'main.py'): Diag[] {
  const fn = py.globals.get('_narapy_check_source')
  try {
    const result = JSON.parse(fn(source, rulesOn, path) as string) as { status: string; diagnostics: Diag[] }
    expect(result.status).toBe('ok')
    return result.diagnostics
  } finally {
    fn.destroy()
  }
}

const rules = (source: string, path?: string): string[] =>
  check(source, true, path).filter(d => d.kind === 'rule').map(d => d.code!)
const errors = (source: string): string[] =>
  check(source, false).filter(d => d.kind === 'runtime_error').map(d => d.code!)

describe('Narapy 規則: 違反', () => {
  it.each([
    ['const_reassign', 'MAX_HP = 100\nMAX_HP = 200'],
    ['const_reassign', 'MAX_HP = 100\nMAX_HP += 1'],
    ['const_reassign', 'MAX_HP = 100\ndef f():\n    global MAX_HP\n    MAX_HP = 1'],
    ['const_mutate', 'COLORS = ["a"]\nCOLORS.append("red")'],
    ['const_mutate', 'SIZE = {"w": 0}\nSIZE["w"] = 1'],
    ['private_access', 'class P:\n    pass\nplayer = P()\nprint(player._hp)'],
    ['private_import', 'from player import _secret'],
    ['dunder', 'class A:\n    def __attack__(self):\n        pass'],
    ['type_hint', 'hp: int = "100"'],
    ['type_hint', 'def f() -> str:\n    return 1'],
    ['type_hint', 'hp: int = 1\nhp = "a"'],
    ['mutable_default', 'def f(items=[]):\n    pass'],
    ['assign_none', 'a = []\na = a.append(1)'],
    ['snake_case', 'myScore = 1'],
    ['pascal_case', 'class my_player:\n    pass'],
    ['shadow_builtin', 'sum = 0'],
    ['shadow_builtin', 'def f(list):\n    pass'],
    ['compare_literal', 'x = 1\nif x == True:\n    pass'],
    ['compare_literal', 'x = 1\nif x != None:\n    pass'],
    ['bare_except', 'try:\n    pass\nexcept:\n    pass'],
    ['star_import', 'from math import *'],
    ['bool_name', 'alive = True'],
    ['bool_name', 'def check():\n    return 1 > 0'],
    ['bool_name', 'class A:\n    def __init__(self):\n        self.alive = True'],
  ])('%s: %s', (code, source) => {
    expect(rules(source)).toContain(code)
  })

  it('標準モジュールと同じファイル名', () => {
    expect(rules('x = 1', 'random.py')).toEqual(['stdlib_filename'])
    expect(rules('x = 1', 'sub/turtle.py')).toEqual(['stdlib_filename'])
    expect(rules('x = 1', 'test.py')).toEqual([])
  })

  it('直し方の名前を返す', () => {
    expect(check('alive = True')[0].params).toMatchObject({ suggestion: 'is_alive' })
    expect(check('myScore = 1')[0].params).toMatchObject({ suggestion: 'my_score' })
    expect(check('myScore = 1\nmy_score = 2')[0].params).toMatchObject({ suggestion: '' })
  })

  it('オフなら規則は出さない', () => {
    expect(check('myScore = 1', false)).toEqual([])
  })
})

describe('Narapy 規則: 出さない', () => {
  it.each([
    ['分岐ごとの定数の代入', 'x = 1\nif x:\n    MODE = 1\nelse:\n    MODE = 2'],
    ['try と except の代入', 'try:\n    LIMIT = int(input())\nexcept ValueError:\n    LIMIT = 0'],
    ['関数内の同名の定数', 'SIZE = 1\ndef f():\n    SIZE = 2\n    return SIZE'],
    ['型の分からない定数の変更', 'from m import make\nITEMS = make()\nITEMS.append(1)'],
    ['self と同じクラスの _', 'class A:\n    def __init__(self):\n        self._hp = 1\n    def f(self, other):\n        return other._hp + self._hp'],
    ['namedtuple の _replace', 'def f(p):\n    return p._replace(x=1)'],
    ['特別な名前', 'class A:\n    __slots__ = ()\n    def __post_init__(self):\n        pass\n    def __str__(self):\n        return ""'],
    ['float に int', 'x: float = 1\ny: int | None = None'],
    ['型が分からない値', 'def g(a):\n    x: int = a\n    return x'],
    ['None のデフォルト', 'def f(a: list = None):\n    pass'],
    ['自作クラスの add の戻り値', 'def f(bag):\n    result = bag.add(1)\n    return result'],
    ['日本語の名前と定数', '得点 = 1\nMAX_SIZE = 2\nX = 3'],
    ['import した名前', 'from tkinter import Tk\nfrom collections import namedtuple\nPoint = namedtuple("Point", "x")'],
    ['継承したメソッド', 'import unittest\nclass T(unittest.TestCase):\n    def setUp(self):\n        pass'],
    ['クラスの属性は組み込みを隠さない', 'class A:\n    id = 1'],
    ['bool か分からない値', 'def f(a, b):\n    result = a == b\n    return result'],
    ['bool 以外も入る変数', 'x = True\nx = 1'],
  ])('%s', (_label, source) => {
    expect(rules(source)).toEqual([])
  })
})

describe('Narapy 規則: 提案', () => {
  it.each([
    ['negative_bool', 'is_not_alive = True'],
    ['multi_statement', 'a = 1; b = 2'],
    ['multi_statement', 'x = 1\nif x: print(x)'],
  ])('%s: %s', (code, source) => {
    const found = check(source)
    expect(found.map(d => [d.code, d.severity])).toEqual([[code, 'warning']])
  })

  it('改行して書けば出さない', () => {
    expect(rules('x = 1\nif x:\n    print(x)\nelif x:\n    pass\nelse:\n    pass')).toEqual([])
  })
})

describe('確実にエラーになるコード', () => {
  it.each([
    ['zero_division', 'x = 1\nprint(x / 0)'],
    ['zero_division', 'n = 0\n10 % n'],
    ['type_operation', '"点数" + 10'],
    ['type_operation', 'input() + 1'],
    ['type_compare', '"5" < 3'],
    ['index', 'a = [1, 2]\nprint(a[5])'],
    ['key', 'd = {"a": 1}\nd["b"]'],
    ['conversion', 'int("abc")'],
    ['attribute', '"abc".append("d")'],
    ['attribute', 'x = None\nx.upper()'],
    ['not_callable', 'n = 5\nn()'],
    ['unbound', 'count = 0\ndef f():\n    count += 1\nf()'],
  ])('%s: %s', (code, source) => {
    expect(errors(source)).toEqual([code])
  })

  it.each([
    ['try の中', 'try:\n    int("abc")\nexcept ValueError:\n    pass'],
    ['if の中', 'x = 0\nif x:\n    1 / 0'],
    ['and の右辺', 'x = 0\nx and 1 / x'],
    ['if で書き換わりうる値', 'n = 0\nif input():\n    n = 1\n10 / n'],
    ['ループで増えるリスト', 'a = []\nfor i in range(9):\n    a.append(i)\na[5]'],
    ['メソッドで増えるリスト', 'a = [1]\na.append(2)\na[1]'],
    ['別名から増えるリスト', 'a = [1]\nb = a\nb.append(2)\na[1]'],
    ['関数へ渡したリスト', 'def f(x):\n    x.append(2)\na = [1]\nf(a)\na[1]'],
    ['global を書き換える関数', 'n = 0\ndef f():\n    global n\n    n = 1\nf()\n10 / n'],
    ['exit の後', 'exit()\n1 / 0'],
    ['無限ループの後', 'while True:\n    pass\n1 / 0'],
    ['キーを追加した後', 'd = {}\nd["b"] = 1\nd["b"]'],
    ['文字列の書式', '"%d" % 1'],
    ['呼ばれない関数', 'def f():\n    count += 1'],
    ['関数の中で先に代入', 'def f():\n    count = 0\n    count += 1\nf()'],
    ['自分で定義した int', 'def int(x):\n    return x\nint("abc")'],
    ['文字列の繰り返し', '"-" * 10'],
  ])('出さない: %s', (_label, source) => {
    expect(errors(source)).toEqual([])
  })
})
