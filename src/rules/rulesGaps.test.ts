// issue #130: 規則の見逃しと小さな指摘。違反は実行を止めるので、検出ごとに「出さない」例を対にする
import { beforeAll, describe, expect, it } from 'vitest'
import type { PyodideInterface } from 'pyodide'
import { checkSource, loadRulesPython, type Diag } from './rulesTestHarness'

let py: PyodideInterface

beforeAll(async () => {
  py = await loadRulesPython()
}, 60_000)

const check = (source: string): Diag[] => checkSource(py, source).filter(d => d.kind === 'rule')
const codes = (source: string): string[] => check(source).map(d => d.code!)
const only = (source: string, code: string): string[] => codes(source).filter(c => c === code)

const CLASS = 'class A:\n    MAX = 1\n    def __init__(self):\n        self.COLORS = []\n'

describe('定数の再代入', () => {
  it.each([
    '_MAX = 1\n_MAX = 2',
    'from config import MAX_HP\nMAX_HP = 2',
    `${CLASS}    def f(self):\n        self.MAX = 2`,
    `${CLASS}    def f(self):\n        self.MAX += 1`,
    `${CLASS}A.MAX = 2`,
    'class A:\n    def __init__(self):\n        self.LIMIT = 1\n    def f(self):\n        self.LIMIT = 2',
  ])('%s', source => {
    expect(only(source, 'const_reassign')).toHaveLength(1)
  })

  it.each([
    'try:\n    from config import MAX_HP\nexcept ImportError:\n    MAX_HP = 2',
    'from config import MAX_HP\nimport numpy as NP\nx = MAX_HP',
    'class A:\n    MAX = 1\n    def __init__(self, m):\n        self.MAX = m',
    'class A:\n    def setup(self):\n        self.MAX = 1',
    'class A:\n    MAX = 1\nclass B:\n    def f(self):\n        self.MAX = 2',
    'import config\nconfig.MAX = 1',
    'class A:\n    pass\nA.MAX = 1',
    'from ui import GUI\nGUI = GUI()',
    'class A:\n    MODEL = None\n    def load(self):\n        self.MODEL = 1',
  ])('出さない: %s', source => {
    expect(only(source, 'const_reassign')).toEqual([])
  })
})

describe('定数の変更', () => {
  it.each([
    `${CLASS}    def f(self):\n        self.COLORS.append(1)`,
    `${CLASS}    def f(self):\n        self.COLORS[0] = 1`,
    'class A:\n    SIZES = {}\n    def f(self):\n        A.SIZES.update({})',
    'import random\nCOLORS = ["a", "b"]\nrandom.shuffle(COLORS)',
    'from random import shuffle\nCOLORS = ["a", "b"]\nshuffle(COLORS)',
    'ZEROS = [0] * 5\nZEROS.append(1)',
    'ZEROS = [0] * 5\nZEROS[0] = 1',
  ])('%s', source => {
    expect(only(source, 'const_mutate')).toHaveLength(1)
  })

  it.each([
    `${CLASS}        self.COLORS.append(1)`,
    'class A:\n    def __init__(self, bag):\n        self.BAG = bag\n    def f(self):\n        self.BAG.add(1)',
    'class A:\n    def f(self):\n        self.COLORS.append(1)',
    'import random\ncolors = ["a"]\nrandom.shuffle(colors)',
    'from deck import shuffle\nCARDS = [1]\nshuffle(CARDS)',
    'def f(n):\n    SIZE = n * 5\n    return SIZE',
  ])('出さない: %s', source => {
    expect(only(source, 'const_mutate')).toEqual([])
  })
})

describe('型ヒント', () => {
  it.each([
    'class A:\n    def __init__(self):\n        self.hp: int = "a"',
    'class A:\n    def __init__(self):\n        self.hp: int = 1\n    def f(self):\n        self.hp = "a"',
    'def f(n: int):\n    pass\nf("a")',
    'def f(n: int):\n    pass\nf(n="a")',
    'hp: int = 0\nhp += 1.5',
    'name: str = ""\nname += 1',
    'def f() -> int:\n    print(1)',
    'def f() -> str:\n    x = 1\n    return',
    'a: list[int] = [1, "2"]',
    'a: list[str] = []\na.append(1)',
  ])('%s', source => {
    expect(only(source, 'type_hint').length).toBeGreaterThan(0)
  })

  it.each([
    'class A:\n    def __init__(self):\n        self.hp: int = 1\nclass B:\n    def f(self):\n        self.hp = "a"',
    'def f(n: int):\n    pass\ndef f(n):\n    pass\nf("a")',
    'def f(n: int):\n    pass\ndef g(f):\n    f("a")',
    '@wrap\ndef f(n: int):\n    pass\nf("a")',
    'def f(n: int, *args):\n    pass\nf(*["a"])',
    'x: float = 1.5\nx += 1',
    'a: list = [1]\na += "bc"',
    'def f() -> int:\n    pass',
    'def f() -> int:\n    ...',
    'def f() -> int:\n    raise ValueError()',
    'def f() -> int:\n    while True:\n        print(1)',
    'def f() -> None:\n    print(1)',
    'def f() -> int | None:\n    print(1)',
    'def f(x) -> int:\n    if x:\n        return 1',
    'def f() -> int:\n    yield 1',
    'import sys\ndef f() -> int:\n    sys.exit()',
    'class A(Base):\n    def f(self) -> int:\n        print(1)',
    'a: list[float] = [1, 2.0]',
    'def g(x):\n    a: list[int] = [x]\n    a.append(x)',
    'def f(n: int = None):\n    pass\nf(None)',
  ])('出さない: %s', source => {
    expect(only(source, 'type_hint')).toEqual([])
  })
})

describe('bool の名前', () => {
  it.each([
    'def f(alive: bool):\n    pass',
    'def f(alive=True):\n    pass',
    'def check(x) -> bool:\n    return x',
    'found = any([1, 2])',
    'valid = all([1, 2])',
    'alive, dead = True, False',
    'class A:\n    @property\n    def alive(self):\n        return True',
  ])('%s', source => {
    expect(only(source, 'bool_name').length).toBeGreaterThan(0)
  })

  it.each([
    'def f(is_alive: bool = True):\n    pass',
    'from numpy import any\nfound = any([1])',
    'a, b = make()',
    'alive, count = load(), 1',
    'class A(Base):\n    def f(self, flush=True):\n        pass',
    'class A:\n    @cached\n    def alive(self):\n        return True',
  ])('出さない: %s', source => {
    expect(only(source, 'bool_name')).toEqual([])
  })
})

describe('可変なデフォルト引数と None の代入', () => {
  it.each([
    'def f(a=[0] * 3):\n    pass',
    'from collections import deque\ndef f(a=deque()):\n    pass',
    'from collections import defaultdict\ndef f(a=defaultdict(list)):\n    pass',
    'import collections\ndef f(a=collections.deque()):\n    pass',
  ])('%s', source => {
    expect(only(source, 'mutable_default')).toHaveLength(1)
  })

  it.each([
    'def f(a=(0,) * 3, b="-" * 3):\n    pass',
    'def deque():\n    return 1\ndef f(a=deque()):\n    pass',
  ])('出さない: %s', source => {
    expect(only(source, 'mutable_default')).toEqual([])
  })

  it.each([
    'words = input().split()\nwords = words.sort()',
    'words = input().split().sort()',
    'a = [0] * 3\na = a.append(1)',
    'a = sorted("ba").reverse()',
  ])('%s', source => {
    expect(only(source, 'assign_none')).toHaveLength(1)
  })

  it.each([
    'def f(text):\n    words = text.split()\n    words = words.sort()',
    'x = make().sort()',
    'words = sorted(input().split())',
  ])('出さない: %s', source => {
    expect(only(source, 'assign_none')).toEqual([])
  })
})

describe('1 行に複数の文', () => {
  it.each([
    'x = 1\nif x:\n    pass\nelse: x = 2',
    'try:\n    pass\nexcept ValueError: pass',
    'try:\n    pass\nfinally: pass',
    'x = 1\nmatch x:\n    case 1: pass',
    'for i in []:\n    pass\nelse: pass',
  ])('%s', source => {
    expect(only(source, 'multi_statement')).toHaveLength(1)
  })

  it('改行していれば出さない', () => {
    const source = 'x = 1\nif x:\n    pass\nelif x:\n    pass\nelse:\n    pass\ntry:\n    pass\nexcept ValueError:\n    pass\nfinally:\n    pass'
    expect(only(source, 'multi_statement')).toEqual([])
  })
})

describe('直し方の名前', () => {
  const suggestion = (source: string, code: string) => check(source).find(d => d.code === code)?.params?.suggestion

  it('既にある属性とぶつかる案は出さない', () => {
    expect(suggestion('class A:\n    def f(self):\n        self.alive = True\n    def is_alive(self):\n        pass', 'bool_name')).toBe('')
    expect(suggestion('class A:\n    def f(self):\n        self.my_hp = 1\n        self.myHp = 2', 'snake_case')).toBe('')
  })

  it('否定形を直す案も、属性とぶつかるなら出さない', () => {
    expect(suggestion('class A:\n    def f(self):\n        self.is_not_alive = True\n        self.is_alive = 1', 'negative_bool')).toBe('')
  })

  it('isNotAlive には、まず snake_case の案だけを出す', () => {
    expect(codes('isNotAlive = True')).toEqual(['snake_case'])
    expect(codes('is_not_alive = True')).toEqual(['negative_bool'])
  })
})
