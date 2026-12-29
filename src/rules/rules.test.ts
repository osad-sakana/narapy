import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import { loadPyodide, type PyodideInterface } from 'pyodide'

let py: PyodideInterface

// 本番の補完 Worker と同じ順で、同じグローバルへ読み込む
const PYTHON_SOURCES = [
  '../lint/missingCall.py', '../names/nameMarks.py', '../lint/misplacedDef.py', '../lint/diagnose.py',
  './infer.py', './certain.py', './naming.py', './constants.py', './hints.py', './structure.py', './suggest.py',
  './rules.py',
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
    const result = JSON.parse(fn(source, rulesOn, path) as string) as { status: string; diagnostics: Diag[]; failed?: string[] }
    expect(result.status).toBe('ok')
    expect(result.failed ?? []).toEqual([])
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
    ['import した名前', 'from tkinter import Tk\nfrom collections import namedtuple\nPoint = namedtuple("Point", "x")\nroot = Tk()'],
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

// 正しく動くコードを止めないこと。実際に実行して例外が出ないことも確かめる
describe('正常に動くコードは確実なエラーにしない', () => {
  it.each([
    'a = []\na += "abc"',
    'a = [1]\na += (2, 3)\nprint(a[2])',
    'a = {"x": 1}\nb = a\na["y"] = 2\nprint(b["y"])',
    'a = [1]\nb = a\na += [2]\nprint(b[1])',
    'a = b = {}\na["k"] = 1\nb["k"]',
    'class M:\n    def __gt__(self, other):\n        return []\ndef make():\n    return M()\na = make()\nm = a > 1\nm.append(1)',
    'import sys\ndef stop():\n    sys.exit()\ndef main():\n    stop()\ntry:\n    main()\n    1 / 0\nexcept SystemExit:\n    pass',
    'n = 0\ndef bump(x):\n    global n\n    n = 1\n    return x\nsorted([1], key=bump)\n10 / n',
    'def f():\n    count += 1\n    yield 1\nf()',
    'def f():\n    count += 1\ndef f():\n    pass\nf()',
    'def f():\n    pass\nf()\ndef f():\n    count += 1',
    'def f():\n    count += 1\nf = lambda: 1\nf()',
    'def f():\n    count += 1\nif True:\n    def f():\n        return 1\nf()',
    'class A:\n    def __str__(self):\n        global n\n        n += 1\n        return "A"\no = A()\nn = 0\nprint(o)\n10 / n',
    'def g():\n    global n\n    n = 2\n    yield 1\nx = g()\nn = 0\nsum(x)\n10 / n',
    'from sys import exit as owari\ntry:\n    owari()\n    1 / 0\nexcept SystemExit:\n    pass',
    'import sys\ndef stop():\n    sys.exit()\ntry:\n    def f(x=stop()):\n        pass\n    1 / 0\nexcept SystemExit:\n    pass',
    'a = [1]\nb = [0]\nbig = max(a, b)\nbig += [5]\nprint(a[1])',
    'g = globals()\nn = 0\ng["n"] = 5\n10 / n',
    'def f(x):\n    global n\n    n += 1\n    return x\nm = map(f, [1, 2])\nn = 0\nprint(*m)\n10 / n',
    'm = map(lambda x: log.append(x), [1, 2])\nlog = [0]\nprint(*m)\nprint(log[1])',
    'class A:\n    def __init__(self, x):\n        log.append(x)\nm = map(A, [1, 2])\nlog = [0]\nprint(*m)\nprint(log[1])',
    'from collections import defaultdict\nclass A:\n    def __init__(self, *x):\n        log.append(1)\nd = defaultdict(A)\nlog = [0]\nd["k"]\nprint(log[1])',
    'class A:\n    def go(self, x):\n        log.append(x)\nm = map(getattr(A(), "go"), [1])\nlog = [0]\nprint(*m)\nprint(log[1])',
    'class A:\n    def __init__(self, x):\n        self.log = log\n        self.log += [x]\nm = map(A, [1, 2])\nlog = [0]\nprint(*m)\nprint(log[1])',
    'class W:\n    def write(self, s):\n        global n\n        n = 1\nw = W()\nn = 0\nprint("a", file=w)\n10 / n',
    'from collections import defaultdict\nclass A:\n    def __init__(self):\n        self.log = log\n        self.log += [1]\nlog = []\na = A()\nd = defaultdict(a.__class__)\nlog = [0]\nd["k"]\nprint(log[1])',
    'def get(self):\n    global n\n    n = 2\nclass A:\n    v = property(get)\na = A()\nn = 0\na.v\n10 / n',
  ])('%s', source => {
    expect(errors(source)).toEqual([])
    expect(() => py.runPython(source, { globals: py.toPy({}) })).not.toThrow()
  })

  it('map に安全な lambda を渡しても、検査は続く', () => {
    expect(errors('a = list(map(lambda x: x * 2, [1]))\nprint(1 / 0)')).toEqual(['zero_division'])
  })

  it.each([
    ['type_compare', 'age = input()\nif age >= 20:\n    pass'],
    ['type_compare', 'age = input()\nwhile age < 3:\n    pass'],
    ['zero_division', 'if 1 / 0:\n    pass'],
    ['not_iterable', 'for i in 10:\n    pass'],
    ['range_type', 'for i in range(input()):\n    pass'],
    ['index', 'a = []\na[0] = 1'],
    ['index', 'a = []\na[5] += 1'],
    ['index', 'a = [1]\ndel a[5]'],
    ['key', 'd = {}\nd["x"] += 1'],
    ['key', 'd = {}\ndel d["x"]'],
    ['unbound', 'count = 0\ndef f():\n    count = count + 1\nf()'],
    ['unbound', 'def f():\n    print(x)\n    x = 1\nf()'],
    ['unbound', 'count = 0\ndef f():\n    global other\n    count += 1\nf()'],
  ])('%s を見つける: %s', (code, source) => {
    expect(errors(source)).toEqual([code])
  })

  it.each([
    'd = {}\nd["x"] = 1',
    'a = [0]\na[0] += 1\ndel a[0]',
    'x = 1\ndef f():\n    print(x)\nf()',
    'def f():\n    x = 1\n    print([x for x in range(2)], (lambda: y))\n    y = 2\nf()',
    'def f(a):\n    b = a or c\n    c = 1\nf(1)',
  ])('正しいコードは出さない: %s', source => {
    expect(errors(source)).toEqual([])
    expect(() => py.runPython(source, { globals: py.toPy({}) })).not.toThrow()
  })

  it.each([
    ['snake_case', 'class A:\n    def __init__(self):\n        self.myScore = 1'],
    ['private_access', 'class E:\n    def __init__(self):\n        self._hp = 1\nclass P:\n    def attack(self, enemy):\n        enemy._hp = 0'],
    ['private_access', 'class P:\n    pass\nplayer = P()\nprint(player.__hp)'],
    ['const_mutate', 'GRID = [[0]]\nGRID[0][0] = 5'],
    ['assign_none', 'class A:\n    def __init__(self):\n        self.items = []\n    def add(self):\n        self.items = self.items.append(1)'],
  ])('%s の見逃しを直す', (code, source) => {
    expect(rules(source)).toContain(code)
  })

  it.each([
    'class N:\n    def __init__(self):\n        self.left = None\n    def insert(self, v):\n        if self.left is None:\n            self.left = N()\n        else:\n            self.left = self.left.insert(v)\n        return self',
    'class A:\n    @classmethod\n    def make(cls):\n        p = cls()\n        p._hp = 1\n        return p',
  ])('正しいクラスは違反にしない: %s', source => {
    expect(rules(source)).toEqual([])
  })

  it.each([
    'def f(a):\n    i, a[i] = 0, 5\nf([1])',
    'def f():\n    r = 1 > 2 > x\n    x = 1\nf()',
    'def f():\n    print([(y := i) for i in range(3)])\n    print(y)\n    y = 2\nf()',
  ])('読まれない・束縛済みの名前は出さない: %s', source => {
    expect(errors(source)).toEqual([])
    expect(() => py.runPython(source, { globals: py.toPy({}) })).not.toThrow()
  })

  it('直し方は、今と違う名前だけを出す', () => {
    const hint = (source: string, code: string) => check(source).find(d => d.code === code)?.params?.suggestion
    expect(hint('IS_NOT_ALIVE = True', 'negative_bool')).toBe('IS_ALIVE')
    expect(hint('not_ready = True', 'bool_name')).toBe('')
    expect(rules('class list:\n    pass')).toEqual(['pascal_case'])
    expect(rules('ValueError = 1')).toEqual(['snake_case'])
  })

  it('list への += に呼び出しがあっても、検査は続く', () => {
    expect(errors('a = []\na += list(range(3))\nprint(1 / 0)')).toEqual(['zero_division'])
  })

  it('list に数は足せない', () => {
    expect(errors('a = []\na += 1')).toEqual(['type_operation'])
  })
})

describe('レビューで見つかった規則の誤検出', () => {
  it.each([
    'Vector = list[float]\nNumber = int | float\nMyInt = int',
    'import threading\nclass W(threading.Thread):\n    def __init__(self):\n        super().__init__()\n        self.daemon = True',
    'class H(Base):\n    def log_message(self, format, *args):\n        pass',
    'class A:\n    def __exit__(self, type, value, traceback):\n        pass',
    'def f(a):\n    if a:\n        SIZE = 1\n        return SIZE\n    SIZE = 2\n    return SIZE',
    'def f(a):\n    if a == 1:\n        MODE = 1\n    if a != 1:\n        MODE = 2\n    print(MODE)',
    'class P:\n    def __init__(self):\n        self._hp = 1\nclass Q(P):\n    def f(self, other):\n        return other._hp',
    'credits = 3\nlicense = 3',
    'def f(e):\n    name = None\n    match e:\n        case {"name": name}:\n            pass\n    label: str = name\n    return label',
    'import os\ndef f():\n    os._exit(0)',
    'def f(x: int = ...):\n    pass',
    '_ = 1 in [1]',
  ])('%s', source => {
    expect(rules(source)).toEqual([])
  })

  it('直し方の提案は意味を変えない', () => {
    const suggestion = (source: string) => check(source).find(d => d.code === 'compare_literal')?.params?.suggestion
    expect(suggestion('a = b = 1\nprint((a or b) == False)')).toBe('not (a or b)')
    expect(suggestion('a = b = 1\nprint((a or b) == None)')).toBe('(a or b) is None')
    expect(rules('isAlive = True')).toEqual(['snake_case'])
    expect(check('_alive = True')[0].params?.suggestion).toBe('_is_alive')
  })
})
